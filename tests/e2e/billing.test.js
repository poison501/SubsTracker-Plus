import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import app from '../../src/app.js';
import { getById, save } from '../../src/data/subscriptions.repo.js';
import { savePaymentMethods } from '../../src/data/payment-methods.js';
import { getConfig } from '../../src/data/config.js';
import { checkExpiringSubscriptions } from '../../src/services/scheduler.js';
import { fetchQuote, createLedger, fillMissing } from '../../src/services/billing.js';
import { createSubscription, updateSubscription, manualRenewSubscription, updatePaymentRecord } from '../../src/data/subscriptions.js';

const key = 'mock-key-not-for-use';
const config = { ADMIN_USERNAME:'admin', ADMIN_PASSWORD:'password', JWT_SECRET:'test',
  ENABLED_NOTIFIERS:[], TIMEZONE:'Asia/Shanghai', LOCAL_CURRENCY:'CNY', FIXER_API_KEY:key };
const sub = { name:'Apple Music', customType:'音乐', category:'自动', startDate:'2026-08-02', expiryDate:'2026-09-02', amount:10,
  currency:'USD', paymentMethodId:'store', fixedDay:2, periodUnit:'month', periodValue:1, autoRenew:true };
const methods = [{ id:'bank', type:'card' }, { id:'paypal', type:'paypal', fundingMethodId:'bank' },
  { id:'store', type:'appstore', region:'US', fundingMethodId:'paypal' }];
let cookie, fx;
const at = date => vi.setSystemTime(new Date('2026-' + date + 'T08:00:00+08:00'));
const request = (path, body) => app.request('/api/' + path, { method:body?'POST':'GET',
  headers:{ Cookie:cookie,'Content-Type':'application/json' },body:body?JSON.stringify(body):undefined },env);
const json = async (path,body) => (await request(path,body)).json();
const quote = (date, cny=8.1) => Response.json({ success:true, base:'EUR', date, rates:{ CNY:cny, USD:1.125 } });

beforeEach(async()=>{
  vi.useFakeTimers();
  at('08-15');
  cookie = '';
  await env.SUBSCRIPTIONS_KV.put('config',JSON.stringify(config));
  await savePaymentMethods(env,methods);
  await login();
  fx = vi.spyOn(globalThis,'fetch').mockImplementation(async url => quote(String(url).split('/').pop().split('?')[0]));
});
afterEach(()=>{vi.restoreAllMocks();vi.useRealTimers();});
async function login() {
  const response = await request('login',{username:'admin',password:'password'});
  cookie = response.headers.get('Set-Cookie').split(';')[0];
}

describe('按付款日期固定汇率',()=>{
  it('测试连接使用当前 Workers 支持的请求参数，拒绝跟随重定向', async () => {
    // 仅模拟服务端响应，保留 workerd 对 RequestInit 的实际校验。
    let runtimeRequest;
    fx.mockImplementationOnce(async (url, init) => {
      runtimeRequest = new Request(url, init);
      return quote('2026-08-14');
    });
    const result = await json('fixer/test', { key:'', currency:'CNY' });
    expect(result).toMatchObject({ success:true, date:'2026-08-14' });
    expect(runtimeRequest.redirect).toBe('manual');
  });

  it('上游重定向不会泄漏密钥或被误报成无效密钥', async () => {
    fx.mockResolvedValueOnce(Response.redirect('https://example.org/elsewhere', 302));
    const response = await request('fixer/test', {});
    expect(response.status).toBe(400);
    expect((await response.json()).message).toContain('重定向');
    expect(fx).toHaveBeenCalledTimes(1);
  });

  it('仅有首次付款时调价沿用锁定汇率，手动续订按实付日锁定新汇率',async()=>{
    const {subscription:s} = await createSubscription(sub,env);
    const first = s.paymentHistory[0];
    expect(first.billingDate).toBe('2026-08-02');
    expect(first.localAmounts.CNY.amount).toBe(72);
    expect(first.localAmounts.CNY.rate).toBeCloseTo(7.2);
    expect(first.paymentMethodId).toBe('store');
    const sent = new URL(fx.mock.calls[0][0]);
    expect(sent.origin+sent.pathname).toBe('https://data.fixer.io/api/2026-08-02');
    expect([...sent.searchParams.keys()]).toEqual(['access_key']);
    expect(sent.searchParams.get('access_key')).toBe(key);
    const updated = await updateSubscription(s.id,{...sub,amount:20},env);
    expect(updated.subscription.paymentHistory[0]).toEqual({ ...first, amount:20,
      localAmounts:{ CNY:{ ...first.localAmounts.CNY, amount:144 } } });
    expect(fx).toHaveBeenCalledTimes(1);
    at('09-04');
    await login();
    fx.mockResolvedValueOnce(quote('2026-09-04',9));
    const result = await manualRenewSubscription(s.id,env,{paymentDate:'2026-09-04'});
    expect(result.subscription.paymentHistory[1].localAmounts.CNY.amount).toBe(160);
    expect((await json('bills')).total).toBe(304);
    const dashboard = await json('dashboard/stats');
    expect(dashboard.data.yearlyExpense.amount).toBe(304);
    expect(dashboard.data.monthlyExpense.amount).toBe(160);
    expect(fx).toHaveBeenCalledTimes(2);
  });

  it('同时改开始日期、金额、币种和支付方式时，按新日期和渠道更新同一笔账单', async () => {
    const { subscription:s } = await createSubscription({ ...sub, name:'Netflix' },env);
    const first = s.paymentHistory[0];
    fx.mockResolvedValueOnce(Response.json({ success:true, base:'EUR', date:'2026-07-31', rates:{ HKD:10, CNY:9 } }));
    const response = await app.request('/api/subscriptions/' + s.id, {
      method:'PUT', headers:{ Cookie:cookie,'Content-Type':'application/json' },
      body:JSON.stringify({ ...sub, name:'Netflix', startDate:'2026-07-31', expiryDate:'2026-09-30',
        fixedDay:30, amount:20, currency:'HKD', paymentMethodId:'bank', reminderRules:[] })
    },env);
    expect(response.status).toBe(200);
    const saved = await getById(env,s.id);
    const date = '2026-07-30T16:00:00.000Z';
    expect(saved).toMatchObject({ startDate:date, lastPaymentDate:date, expiryDate:'2026-09-29T16:00:00.000Z',
      amount:20, currency:'HKD', paymentMethodId:'bank' });
    expect(saved.paymentHistory).toEqual([{ ...first, date, billingDate:'2026-07-31',
      amount:20, currency:'HKD', paymentMethodId:'bank', paymentChannel:'card',
      periodStart:date, periodEnd:saved.expiryDate, localAmounts:{ CNY:{ rate:0.9, amount:18, source:'fixer' } } }]);
    expect(await json('bills?from=2026-08-01&to=2026-08-31')).toMatchObject({ count:0, total:0 });
    expect(await json('bills?all=1')).toMatchObject({ count:1, total:18, pending:0,
      page:{ rows:[{ id:first.id, date:'2026-07-31', method:'bank', card:'bank' }] } });
    expect((await json('dashboard/stats')).data.monthlyExpense.amount).toBe(0);
    expect(fx).toHaveBeenCalledTimes(2);
  });

  it.each([null, undefined])('订阅已绑定但唯一首次付款的支付方式为 %s 时，原值保存也能补齐支付渠道和落地卡', async missing => {
    const { subscription:s } = await createSubscription({ ...sub,name:'Fixer',startDate:'2026-03-25' },env);
    const first = s.paymentHistory[0];
    await save(env,{ ...s,paymentHistory:[{ ...first, paymentMethodId:missing, paymentChannel:undefined, fundingCardId:null }] });
    const body = { name:s.name,expiryDate:s.expiryDate,paymentMethodId:s.paymentMethodId };
    for (let i=0; i<2; i++) {
      const response = await app.request('/api/subscriptions/' + s.id, {
        method:'PUT', headers:{ Cookie:cookie,'Content-Type':'application/json' },body:JSON.stringify(body)
      },env);
      expect(response.status).toBe(200);
      const saved = await getById(env,s.id);
      expect(saved).toEqual({ ...s,updatedAt:expect.any(String) });
      expect((await json('bills?all=1&month=2026-03&method=bank&includeCard=1')).rows).toMatchObject([
        { id:first.id,date:'2026-03-25',method:'store',card:'bank',paymentChannel:'appstore' }
      ]);
    }
    expect(fx).toHaveBeenCalledTimes(1);
  });

  it('保存相同支付方式时，已有的落地卡快照和续订后的未绑定记录均不改写', async () => {
    const { subscription:s } = await createSubscription(sub,env);
    const first = { ...s.paymentHistory[0],fundingCardId:'original-card' };
    const manual = { ...first,id:'renewed',type:'manual',paymentMethodId:null,fundingCardId:null };
    for (const history of [[first],[{ ...first,paymentMethodId:null,fundingCardId:null },manual]]) {
      await save(env,{ ...s,paymentHistory:history });
      const {subscription:saved} = await updateSubscription(s.id,sub,env);
      expect(saved.paymentHistory).toEqual(history);
    }
  });

  it('仅更改支付方式时更新支付渠道和落地卡，保留单独修正的金额和日期', async () => {
    await savePaymentMethods(env,[...methods,{ id:'second', type:'card' }]);
    const { subscription:s } = await createSubscription({ ...sub, paymentMethodId:'second' },env);
    const id = s.paymentHistory[0].id;
    await updatePaymentRecord(s.id,id,{ amount:12,date:'2026-08-04' },env);
    await updateSubscription(s.id,sub,env);
    expect(await json('bills?method=second')).toMatchObject({ count:0 });
    expect(await json('bills?method=bank&includeCard=1')).toMatchObject({ count:1, total:86.4,
      page:{ rows:[{ id, amount:12, date:'2026-08-04', method:'store', paymentChannel:'appstore', card:'bank' }] } });
    await updateSubscription(s.id,{ ...sub,paymentMethodId:null },env);
    expect(await json('bills?channel=none')).toMatchObject({ count:1,page:{ rows:[{ id, method:null, card:null }] } });
    expect(fx).toHaveBeenCalledTimes(2);
  });

  it('单独切换币种时按付款日重新折算，缺失时不沿用旧币种汇率', async () => {
    const { subscription:s } = await createSubscription(sub,env);
    await updateSubscription(s.id,{ ...sub,currency:'CNY' },env);
    expect(await json('bills')).toMatchObject({ total:10, pending:0 });
    await updateSubscription(s.id,{ ...sub,currency:'HKD' },env);
    expect(await json('bills')).toMatchObject({ total:0, pending:1, page:{rows:[{ currency:'HKD',local:null }]} });
    expect(new URL(fx.mock.calls.at(-1)[0]).pathname).toBe('/api/2026-08-02');
  });

  it('开始日改动后缺少新汇率时标记待折算，不沿用原日期的汇率', async () => {
    const { subscription:s } = await createSubscription(sub,env);
    fx.mockResolvedValueOnce(quote('2026-08-02'));
    await updateSubscription(s.id,{ ...sub, startDate:'2026-08-03' },env);
    expect(await json('bills?all=1')).toMatchObject({ count:1, total:0, pending:1,
      page:{ rows:[{ date:'2026-08-03', local:null }] } });
    expect((await json('bills/sync',{})).filled).toBe(1);
    expect(await json('bills')).toMatchObject({ count:1, total:72, pending:0 });
  });

  it('首次补填价格和开始日时，按本次提交的日期生成唯一的首次付款', async () => {
    const s = { ...sub, id:'legacy', amount:null, paymentHistory:[] };
    await save(env,s);
    await updateSubscription(s.id,{ ...sub, startDate:'2026-08-05' },env);
    const saved = await getById(env,s.id);
    expect(saved.lastPaymentDate).toBe(saved.startDate);
    expect(saved.paymentHistory).toMatchObject([{ type:'initial', billingDate:'2026-08-05',
      date:saved.startDate, periodStart:saved.startDate, periodEnd:saved.expiryDate }]);
    expect(fx).toHaveBeenCalledTimes(1);
  });

  it('原开始日不变、未填写或清空时保留单独校正过的付款日', async () => {
    const { subscription:s } = await createSubscription(sub,env);
    const { subscription:paid } = await updatePaymentRecord(s.id,s.paymentHistory[0].id,{ date:'2026-08-04' },env);
    for (const startDate of [sub.startDate, undefined, '']) {
      const { subscription:saved } = await updateSubscription(s.id,{ ...sub, startDate },env);
      expect(saved.paymentHistory).toEqual(paid.paymentHistory);
      expect(saved.lastPaymentDate).toBe(paid.lastPaymentDate);
    }
    expect(fx).toHaveBeenCalledTimes(2);
  });

  it.each(['auto','manual'])('有 %s 续订记录后修改日期、金额、币种和渠道，不重写付款历史', async type => {
    const { subscription:s } = await createSubscription(sub,env);
    at('09-03');
    if (type === 'auto') await checkExpiringSubscriptions(env);
    else await manualRenewSubscription(s.id,env,{ paymentDate:'2026-09-03' });
    const renewed = await getById(env,s.id);
    expect(renewed.paymentHistory).toHaveLength(2);
    const { subscription:saved } = await updateSubscription(s.id,{ ...sub,
      startDate:'2026-09-01',expiryDate:'2026-10-02',amount:25,currency:'HKD',paymentMethodId:'bank' },env);
    expect(saved).toMatchObject({ amount:25,currency:'HKD',paymentMethodId:'bank' });
    expect(saved.paymentHistory).toEqual(renewed.paymentHistory);
    expect(saved.lastPaymentDate).toBe(renewed.lastPaymentDate);
    expect(fx).toHaveBeenCalledTimes(2);
  });

  it('旧账单缺少币种或支付方式时，续订后换币换卡不会改变历史账单和落地卡统计', async () => {
    const { subscription:s } = await createSubscription(sub,env);
    await manualRenewSubscription(s.id,env,{ paymentDate:'2026-08-10' });
    const saved = await getById(env,s.id);
    const first = saved.paymentHistory[0];
    for (const key of ['currency','fundingCardId','paymentMethodId','paymentChannel']) delete first[key];
    await save(env,saved);
    await savePaymentMethods(env,[...methods,{ id:'second',type:'card' }]);
    const path = 'bills?all=1&method=bank&includeCard=1';
    const before = await json(path);
    expect(before).toMatchObject({count:2,total:144});
    const result = await updateSubscription(s.id,{ ...sub, amount:90,currency:'CNY',paymentMethodId:'second' },env);
    expect(result.success).toBe(true);
    expect(await json(path)).toEqual(before);
    expect((await json('bills?all=1&method=second')).count).toBe(0);
  });

  it('只有一条续订记录且无首次付款时，修改订阅也不重写它', async () => {
    const { subscription:s } = await createSubscription(sub,env);
    const payment = { ...s.paymentHistory[0],type:'manual' };
    await save(env,{ ...s,paymentHistory:[payment] });
    const result = await updateSubscription(s.id,{ ...sub,amount:33,currency:'CNY',paymentMethodId:'bank' },env);
    expect(result.subscription.paymentHistory).toEqual([payment]);
  });

  it('把唯一的首次付款更正到当前开始日，同步计费周期和汇率，不补旧账、不推进续订', async () => {
    const { subscription:s } = await createSubscription(sub,env);
    const initial = s.paymentHistory[0];
    // 早期版本只保存日期和金额，渠道与落地卡由订阅推算。
    delete initial.paymentMethodId;
    delete initial.paymentChannel;
    delete initial.fundingCardId;
    Object.assign(initial, {
      date:'2023-08-01T16:00:00.000Z', billingDate:'2023-08-02',
      periodStart:'2023-08-01T16:00:00.000Z', periodEnd:'2023-09-01T16:00:00.000Z',
      localAmounts:{ CNY:{ rate:6, amount:60, source:'fixer' } }
    });
    s.lastPaymentDate = initial.date;
    await save(env,s);
    const response = await app.request('/api/subscriptions/' + s.id + '/payments/' + initial.id, {
      method:'PUT', headers:{ Cookie:cookie,'Content-Type':'application/json' },
      body:JSON.stringify({ date:sub.startDate })
    },env);
    expect(response.status).toBe(200);
    const updated = await getById(env,s.id);
    expect(updated).toEqual({ ...s, lastPaymentDate:s.startDate, paymentHistory:[{
      ...initial, date:s.startDate, billingDate:sub.startDate, periodStart:s.startDate, periodEnd:s.expiryDate,
      paymentMethodId:'store', paymentChannel:'appstore', fundingCardId:'bank',
      localAmounts:{ CNY:{ rate:expect.closeTo(7.2), amount:72, source:'fixer' } }
    }] });
    expect(await json('bills?all=1')).toMatchObject({ count:1,total:72,from:sub.startDate,pending:0 });
    at('09-03');
    await checkExpiringSubscriptions(env);
    expect((await getById(env,s.id)).paymentHistory.map(p=>p.billingDate)).toEqual(['2026-08-02','2026-09-02']);
  });

  it('已有续订时，更正付款日不会将首次付款的周期和支付方式覆盖为本期', async () => {
    const { subscription:s } = await createSubscription(sub,env);
    const initial = s.paymentHistory[0];
    at('09-03');
    await checkExpiringSubscriptions(env);
    const renewed = await getById(env,s.id);
    await save(env,{ ...renewed,paymentMethodId:'bank' });
    await updatePaymentRecord(s.id,initial.id,{ date:'2026-09-02' },env);
    const saved = await getById(env,s.id);
    expect(saved.paymentHistory[0]).toMatchObject({
      periodStart:initial.periodStart,periodEnd:initial.periodEnd,paymentMethodId:'store'
    });
    expect(saved.paymentHistory[1]).toEqual(renewed.paymentHistory[1]);
  });

  it('定时任务错过多期时逐笔记在续订日，当日重复执行不重记',async()=>{
    const {subscription:s} = await createSubscription(sub,env);
    at('11-03');
    await checkExpiringSubscriptions(env);
    await checkExpiringSubscriptions(env);
    const history=(await getById(env,s.id)).paymentHistory;
    expect(history.map(p=>p.billingDate)).toEqual(['2026-08-02','2026-09-02','2026-10-02','2026-11-02']);
    expect(history.map(p=>p.localAmounts.CNY.amount)).toEqual([72,72,72,72]);
    expect(history.every(p=>p.paymentMethodId==='store' && p.fundingCardId==='bank')).toBe(true);
    expect(fx).toHaveBeenCalledTimes(4);
  });

  it('同日共用行情，原币与本币相同无需网络，修改金额沿用锁定汇率，修正日期重新取值',async()=>{
    const {subscription:s} = await createSubscription(sub,env);
    await createSubscription({...sub,name:'Second'},env);
    await createSubscription({...sub,currency:'CNY',startDate:'2026-08-01'},env);
    const id = s.paymentHistory[0].id;
    await updatePaymentRecord(s.id,id,{ amount:20 },env);
    expect((await getById(env,s.id)).paymentHistory[0].localAmounts.CNY.amount).toBe(144);
    expect(fx).toHaveBeenCalledTimes(1);
    fx.mockResolvedValueOnce(quote('2026-08-04',9));
    await updatePaymentRecord(s.id,id,{ date:'2026-08-04' },env);
    expect((await getById(env,s.id)).paymentHistory[0].localAmounts.CNY.amount).toBe(160);
    expect(fx).toHaveBeenCalledTimes(2);
  });

  it('拒绝日期错配、缺币及错误数据，补齐后即使改本币也保留原快照',async()=>{
    fx.mockResolvedValueOnce(quote('2026-08-01'));
    const {subscription:s} = await createSubscription(sub,env);
    expect(s.paymentHistory[0].localAmounts).toBeUndefined();
    expect(await json('bills')).toMatchObject({total:0,pending:1,count:1});
    fx.mockResolvedValueOnce(Response.json({success:true,date:'2026-08-02',base:'EUR',rates:{CNY:7}}));
    expect((await json('bills/sync',{})).pending).toBe(1);
    expect((await json('bills/sync',{})).filled).toBe(1);
    expect(await json('bills')).toMatchObject({total:72,pending:0});
    await json('config',{LOCAL_CURRENCY:'EUR', FIXER_API_KEY:''});
    expect((await getConfig(env)).FIXER_API_KEY).toBe(key);
    await json('bills/sync',{});
    const p=(await getById(env,s.id)).paymentHistory[0];
    expect(p.localAmounts.EUR.amount).toBe(8.89);
    expect(p.localAmounts.CNY.amount).toBe(72);
    expect(await json('bills')).toMatchObject({total:8.89,currency:'EUR'});
  });

  it('未设置密钥仍可存原币；失败不替换成当前汇率，定时补齐并限制每批请求',async()=>{
    const noKey = {...config,FIXER_API_KEY:''};
    await env.SUBSCRIPTIONS_KV.put('config',JSON.stringify(noKey));
    const {subscription:s} = await createSubscription(sub,env);
    expect(fx).not.toHaveBeenCalled();
    expect((await json('bills')).pending).toBe(1);
    await env.SUBSCRIPTIONS_KV.put('config',JSON.stringify(config));
    await checkExpiringSubscriptions(env);
    expect((await getById(env,s.id)).paymentHistory[0].localAmounts.CNY.amount).toBe(72);
    const ledger=createLedger(env,config,1);
    const other={ id:'other',name:'Other',currency:'USD',paymentHistory:[{date:'2026-08-04',amount:20},{date:'2026-08-06',amount:10}] };
    await save(env,other);
    expect(await fillMissing(env,config,[other],ledger)).toMatchObject({filled:1,pending:1});
  });

  it('配置与普通备份不回显密钥，测试连接不保存输入，网络异常不回传 URL',async()=>{
    expect(await json('config')).toMatchObject({FIXER_API_KEY:'',FIXER_API_KEY_CONFIGURED:true});
    expect(JSON.stringify(await json('backup?includeSecrets=0'))).not.toContain(key);
    expect((await json('fixer/test',{key:'example'})).success).toBe(true);
    expect((await getConfig(env)).FIXER_API_KEY).toBe(key);
    fx.mockRejectedValueOnce(new Error('Fixer '+key));
    await expect(fetchQuote(key,'2026-08-04')).rejects.toThrow('无法连接 Fixer，请稍后重试');
    expect((await request('config',{LOCAL_CURRENCY:'bad'})).status).toBe(400);
    await json('config',{CLEAR_SECRET_FIELDS:['FIXER_API_KEY']});
    expect((await getConfig(env)).FIXER_API_KEY).toBe('');
    cookie='';
    for(const [path,body] of [['bills'],['bills/sync',{}],['fixer/test',{}]]) expect((await request(path,body)).status).toBe(401);
  });

  it('全部账单可直接看到往年付款，按年仍可缩小范围',async()=>{
    await save(env,{ ...sub,id:'old',paymentHistory:[{date:'2023-01-02',currency:'CNY',amount:30}] });
    expect(await json('bills?all=1')).toMatchObject({ count:1,total:30,from:'2023-01-02',to:'2026-08-15' });
    expect(await json('bills?from=2026-01-01&to=2026-12-31')).toMatchObject({ count:0,total:0 });
  });

  it('渠道、落地卡、自然月分页、首尾日期、去重和跨月总额',async()=>{
    const paymentHistory=Array.from({length:25},(_,i)=>({date:'2026-08-01',id:'p'+i,amount:1,currency:'CNY',paymentMethodId:'store',fundingCardId:'bank'}));
    paymentHistory.push({date:'2026-07-31',id:'prior',amount:3,currency:'CNY',paymentMethodId:'bank',fundingCardId:'bank'});
    await save(env,{...sub,id:'x',paymentHistory});
    const all=await json('bills?from=2026-07-31&to=2026-08-01');
    expect(all).toMatchObject({total:28,subscriptions:1,count:26,pending:0});
    expect(all.months.map(m=>m.count)).toEqual([25,1]);
    expect(all.page.rows).toHaveLength(20);
    const rest=await json('bills?month=2026-08&offset=20');
    expect(rest.rows).toHaveLength(5);
    expect(new Set([...all.page.rows,...rest.rows].map(p=>p.id)).size).toBe(25);
    expect((await json('bills?method=bank')).total).toBe(3);
    expect((await json('bills?channel=card&method=bank&includeCard=1')).total).toBe(28);
    expect((await json('bills?channel=appstore')).total).toBe(25);
    expect((await json('bills?channel=paypal')).total).toBe(0);
    expect((await request('bills?from=2026-02-30')).status).toBe(400);
    expect((await request('bills?from=2026-08-01&to=2026-01-01')).status).toBe(400);
  });
});
