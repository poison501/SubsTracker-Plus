import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import app from '../../src/app.js';
import { checkExpiringSubscriptions } from '../../src/services/scheduler.js';
import { query } from '../../src/data/notification-logs.repo.js';
import { savePaymentMethods } from '../../src/data/payment-methods.js';
import { getById, save } from '../../src/data/subscriptions.repo.js';
import { feishuPaymentLine } from '../../src/services/notify/feishu.js';

const config = {
  TIMEZONE: 'UTC', NOTIFICATION_HOURS: [], ENABLED_NOTIFIERS: ['webhook', 'ntfy'],
  WEBHOOK_URL: 'https://open.feishu.cn/open-apis/bot/v2/hook/fixture',
  WEBHOOK_METHOD: 'POST', NTFY_SERVER: 'https://example.org', NTFY_TOPIC: 'test',
  ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'password', JWT_SECRET: 'testing-only'
};
const card = { type: 'card', id: crypto.randomUUID(), bank: '测试银行', cardName: '不应发送的名字',
  network: 'visa', last4: '0012', expiry: '2035-04' };
const store = { type: 'appstore', id: crypto.randomUUID(), region: 'US',
  account: 'private@example.com', fundingMethodId: card.id };
const paypal = { type: 'paypal', id: crypto.randomUUID(), region: '美国', account: 'other@example.com' };
let cookie, sent;
async function post(path, data) {
  return app.request('/api/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(data)
  }, env);
}
async function subscribe(name, paymentMethodId) {
  const res = await post('subscriptions', {
    startDate: '2027-05-08', customType: '流媒体', category: '自动',
    name, paymentMethodId, amount: 10, periodValue: 1, periodUnit: 'month',
    expiryDate: '2027-06-08', reminderRules: [{ type: 'before_expiry', value: 7, unit: 'days', isEnabled: true }]
  });
  expect(res.status).toBe(201);
  return (await res.json()).subscription.id;
}

beforeEach(async () => {
  sent = [];
  cookie = '';
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2027-06-01T08:00:00Z'));
  vi.stubGlobal('fetch', async (url, init) => {
    sent.push({ url, body: init.body });
    return new Response(JSON.stringify({ code: 0 }), { status: 200 });
  });
  await env.SUBSCRIPTIONS_KV.put('config', JSON.stringify(config));
  const res = await post('login', { username: 'admin', password: 'password' });
  cookie = res.headers.get('Set-Cookie').split(';')[0];
  await savePaymentMethods(env, [card, store, paypal]);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('飞书订阅支付方式', () => {
  it('定时任务使用 Workers 支持的请求参数，拒绝重定向后可重试，成功后同日去重', async () => {
    await env.SUBSCRIPTIONS_KV.put('config', JSON.stringify({ ...config, ENABLED_NOTIFIERS:['webhook'] }));
    await subscribe('测试订阅',card.id);
    const requests = [];
    vi.stubGlobal('fetch', async (url, init) => {
      // 在 workerd 中实际构造请求，避免模拟 fetch 掩盖不支持的 RequestInit 参数。
      requests.push(new Request(url, init));
      return requests.length === 1 ? Response.redirect('https://example.org/blocked', 307) : Response.json({ code:0 });
    });
    const failed = await checkExpiringSubscriptions(env);
    expect(failed).toMatchObject({ status:'error', sentCount:0 });
    expect(requests).toHaveLength(1);
    expect(requests[0].redirect).toBe('manual');
    expect(failed.reason).toContain('307');
    expect(failed.reason).not.toContain(config.WEBHOOK_URL);
    vi.setSystemTime(new Date('2027-06-01T09:00:00Z'));
    expect(await checkExpiringSubscriptions(env)).toMatchObject({ status:'ok',sentCount:1 });
    vi.setSystemTime(new Date('2027-06-01T10:00:00Z'));
    expect(await checkExpiringSubscriptions(env)).toMatchObject({ status:'skipped',sentCount:0,dedupedCount:1 });
    expect(requests.map(r=>r.url)).toEqual([config.WEBHOOK_URL,config.WEBHOOK_URL]);
  });

  it('聚合提醒逐条匹配，其他渠道不发送支付信息，日志与实际渠道保持一致', async () => {
    await subscribe('第一条', card.id);
    await subscribe('第二条', store.id);
    await subscribe('第三条', paypal.id);
    // 兼容历史上没有绑定支付方式的订阅。
    const legacy = await getById(env, await subscribe('没有绑定', card.id));
    delete legacy.paymentMethodId;
    await save(env, legacy);
    const result = await checkExpiringSubscriptions(env);
    expect(result.sentCount).toBe(2);
    const feishu = JSON.parse(sent.find(x => x.url === config.WEBHOOK_URL).body).content.text;
    const blocks = feishu.split('\n\n');
    for (const [name, expected] of [
      ['第一条', '测试银行（尾号 0012）'], ['第二条', 'Apple App Store（美区）'],
      ['第三条', 'PayPal'], ['没有绑定', '未设置']
    ]) {
      const block = blocks.find(b => b.includes('**' + name + '**'));
      expect(block).toContain('支付方式: ' + expected);
      expect(block.match(/支付方式:/g)).toHaveLength(1);
    }
    const other = sent.find(x => x.url.startsWith('https://example.org/')).body;
    expect(other).not.toMatch(/支付方式|测试银行|0012|美区/);
    const logs = await query(env);
    expect(logs.find(l => l.channel === 'webhook').content).toContain('测试银行（尾号 0012）');
    expect(logs.find(l => l.channel === 'ntfy').content).not.toContain('支付方式');
    expect(JSON.stringify({ sent, logs })).not.toMatch(/不应发送的名字|@example.com|2035-04/);
  });

  it('手动测试支持自定义飞书模板，App Store 不泄露绑定来源', async () => {
    await env.SUBSCRIPTIONS_KV.put('config', JSON.stringify({ ...config,
      WEBHOOK_TEMPLATE: JSON.stringify({ msg_type: 'text', content: { text: '{{content}}' } })
    }));
    const id = await subscribe('商店订阅', store.id);
    const res = await post('subscriptions/' + id + '/test-notify', {});
    expect(res.status).toBe(200);
    const message = JSON.parse(sent.find(x => x.url === config.WEBHOOK_URL).body).content.text;
    expect(message).toContain('支付方式: Apple App Store（美区）');
    expect(JSON.stringify(sent)).not.toMatch(/0012|测试银行|@example.com/);
  });

  it('普通 Webhook 不附加支付信息，读取失败仍提供可用的提醒', async () => {
    const subscriptions = [{ paymentMethodId: card.id }];
    const other = { ...config, WEBHOOK_URL: 'https://example.org/open-apis/bot/v2/hook/test' };
    expect(await feishuPaymentLine(env, other, subscriptions)).toBeNull();
    await env.SUBSCRIPTIONS_KV.put('payment_methods', 'bad json');
    const line = await feishuPaymentLine(env, config, subscriptions);
    expect(line(subscriptions[0])).toContain('暂不可用');
  });

  it.each([['appstore', 'CN', '国区'], ['appstore', 'HK', '港区'], ['wechat', 'CN', '微信支付'], ['alipay', 'CN', '支付宝']])(
    '只输出对应支付方式 %s %s', async (type, region, expected) => {
      const method = { type, region, account: 'secret', id: crypto.randomUUID() };
      await savePaymentMethods(env, [method]);
      const sub = { paymentMethodId: method.id };
      const line = await feishuPaymentLine(env, config, [sub]);
      expect(line(sub)).toContain(expected);
      expect(line(sub)).not.toContain('secret');
    }
  );
});
