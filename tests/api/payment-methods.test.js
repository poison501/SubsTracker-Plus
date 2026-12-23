import { beforeEach, describe, expect, it } from 'vitest';
import { env } from 'cloudflare:test';
import app from '../../src/app.js';
import { getById } from '../../src/data/subscriptions.repo.js';

const methods = '/api/payment-methods';
const card = { type: 'card', bank: '测试银行', last4: '0012', expiry: '2030-04' };
const fields = {
  customType: 'AI', category: '自动', startDate: '2029-12-30',
  name: 'ChatGPT Plus', amount: 20, currency: 'USD', expiryDate: '2030-01-30',
  periodUnit: 'month', periodValue: 1, fixedDay: 30, autoRenew: false
};
let cookie;

function request(path, method = 'GET', body) {
  return app.request(path, {
    method, headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  }, env);
}

async function create(item) {
  const res = await request(methods, 'POST', item);
  expect(res.status).toBe(201);
  return res.json();
}

beforeEach(async () => {
  cookie = '';
  await env.SUBSCRIPTIONS_KV.put('config', JSON.stringify({
    ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'password', JWT_SECRET: 'test',
    TIMEZONE: 'Asia/Shanghai', ENABLED_NOTIFIERS: []
  }));
  const login = await request('/api/login', 'POST', { username: 'admin', password: 'password' });
  cookie = login.headers.get('Set-Cookie').split(';')[0];
});

describe('支付方式', () => {
  it('页面和接口需要登录，未设置时只读空列表', async () => {
    expect((await request('/admin/payment-methods')).status).toBe(200);
    const res = await request(methods);
    expect(res.headers.get('Cache-Control')).toContain('no-store');
    expect(await res.json()).toEqual([]);
    expect(await env.SUBSCRIPTIONS_KV.get('payment_methods')).toBeNull();
    cookie = '';
    expect((await request('/admin/payment-methods')).status).toBe(302);
    expect((await request(methods)).status).toBe(401);
    expect((await request(methods, 'POST', card)).status).toBe(401);
  });

  it('四位尾号保留前导零，仅保存白名单字段，修改不改变编号', async () => {
    const item = await create({ ...card, cardNumber: 'forbidden', cvv: 'forbidden' });
    expect(item).toEqual({ ...card, id: expect.any(String) });
    expect((await request(methods, 'POST', card)).status).toBe(409);
    const path = methods + '/' + item.id;
    expect((await request(path, 'PUT', { ...card, expiry: '2032-05' })).status).toBe(200);
    expect(await (await request(methods)).json()).toEqual([{ ...item, expiry: '2032-05' }]);
    expect((await request(path, 'DELETE')).status).toBe(200);
    expect((await request(path, 'DELETE')).status).toBe(404);
  });

  it.each([
    { ...card, last4: '12345' }, { ...card, last4: '1x12' }, { ...card, last4: 1234 },
    { ...card, expiry: '2027-13' }, { ...card, expiry: '2027-00' },
    { ...card, bank: '  ' }, { ...card, bank: 'Test 0000 1111 2222 3333' },
    { type: 'appstore', region: 'JP' }, { type: 'other' }
  ])('拒绝不合法的记录 %j', async item => {
    expect((await request(methods, 'POST', item)).status).toBe(400);
    expect(await (await request(methods)).json()).toEqual([]);
  });

  it('钱包及三个地区互相独立，切换类型不会残留银行卡信息', async () => {
    const first = await create(card);
    const changed = await request(methods + '/' + first.id, 'PUT', { ...card, type: 'paypal' });
    expect(await changed.json()).toEqual({ type: 'paypal', id: first.id });
    await create({ type: 'alipay' });
    await create({ type: 'wechat' });
    for (const region of ['CN', 'US', 'HK']) await create({ type: 'appstore', region });
    expect(await (await request(methods)).json()).toHaveLength(6);
    expect((await request(methods, 'POST', { type: 'appstore', region: 'HK' })).status).toBe(409);
  });

  it('关联、旧客户端更新、续订、停用及解除关联均不破坏订阅数据', async () => {
    const { id } = await create(card);
    const sub = { ...fields, paymentMethodId: id };
    const res = await request('/api/subscriptions', 'POST', sub);
    const { subscription } = await res.json();
    const path = '/api/subscriptions/' + subscription.id;
    expect(subscription.paymentMethodId).toBe(id);
    expect(JSON.stringify(subscription)).not.toContain(card.bank);
    expect((await request(path, 'PUT', { ...fields, isActive: false })).status).toBe(200);
    expect((await getById(env, subscription.id)).paymentMethodId).toBe(id);
    expect((await request(methods + '/' + id, 'DELETE')).status).toBe(409);
    await request(path, 'PUT', { ...fields, isActive: true });
    const renew = await request(path + '/renew', 'POST', { paymentDate: '2030-01-15' });
    expect(renew.status).toBe(200);
    const renewed = await getById(env, subscription.id);
    expect(renewed.paymentMethodId).toBe(id);
    expect(renewed.fixedDay).toBe(30);
    expect(renewed.paymentHistory).toHaveLength(2);
    expect(renewed.paymentHistory.map(p => p.fundingCardId)).toEqual([id, id]);
    await request(path, 'PUT', { ...renewed, paymentMethodId: null });
    const cleared = await getById(env, subscription.id);
    expect(cleared.paymentMethodId).toBeUndefined();
    expect(cleared.paymentHistory).toEqual(renewed.paymentHistory);
    expect((await request(methods + '/' + id, 'DELETE')).status).toBe(200);
    expect((await request(path, 'PUT', sub)).status).toBe(400);
    expect((await request('/api/subscriptions', 'POST', sub)).status).toBe(400);
    expect(await getById(env, subscription.id)).toEqual(cleared);
  });

  it('导入先校验，拒绝悬空引用和非法卡片，恢复新旧备份时保留支付方式', async () => {
    const item = await create(card);
    await request('/api/subscriptions', 'POST', { ...fields, paymentMethodId: item.id });
    const backup = await (await request('/api/backup')).json();
    expect(backup.paymentMethods).toEqual([item]);
    const restore = (content, mode = 'replace') => request('/api/restore', 'POST', { backup: content, mode });
    for (const paymentMethods of [[], [item, item], [{ ...item, last4: '0' }], 'bad']) {
      expect((await restore({ ...backup, paymentMethods })).status).toBe(400);
    }
    expect(await (await request(methods)).json()).toEqual([item]);
    const oldBackup = { subscriptions: [{ ...fields, id: 'legacy' }] };
    expect((await restore(oldBackup)).status).toBe(200);
    expect((await getById(env, 'legacy')).paymentMethodId).toBeUndefined();
    expect(await (await request(methods)).json()).toEqual([item]);
    await request(methods + '/' + item.id, 'DELETE');
    await create({ type: 'alipay' });
    expect((await restore(backup, 'merge')).status).toBe(200);
    expect(await (await request(methods)).json()).toHaveLength(2);
    expect((await restore(backup)).status).toBe(200);
    expect(await (await request(methods)).json()).toEqual([item]);
    expect((await getById(env, backup.subscriptions[0].id)).paymentMethodId).toBe(item.id);
  });
});

describe('账号与扣款来源', () => {
  it.each(['visa', 'unionpay', 'mastercard', 'amex'])('卡组织 %s 与卡片名称持久化', async network => {
    const item = await create({ ...card, network, cardName: '  旅行白金卡  ', account: 'irrelevant' });
    expect(item).toEqual({ ...card, id: item.id, network, cardName: '旅行白金卡' });
    expect(await (await request(methods)).json()).toEqual([item]);
  });

  it.each(['paypal', 'alipay', 'wechat', 'appstore'])('%s 支持同地区多账号及不同地区', async type => {
    const item = { type, region: type === 'appstore' ? 'CN' : '中国大陆', account: 'one@example.com' };
    expect(await create(item)).toMatchObject(item);
    await create({ ...item, account: 'other@example.com' });
    await create({ ...item, region: type === 'appstore' ? 'US' : '美国' });
    expect((await request(methods, 'POST', { ...item, account: ' ONE@example.com ' })).status).toBe(409);
    expect(await (await request(methods)).json()).toHaveLength(3);
  });

  it.each([
    { ...card, cardName: '0000 1111 2222 3333' }, { ...card, network: 'other' },
    { ...card, bank: '银行\n换行' }, { type: 'wechat', account: ['x'] },
    { type: 'paypal', region: 'a'.repeat(49) }, { type: 'alipay', account: 'u\nname' },
    { type: 'appstore', region: 'US', fundingMethodId: 'missing' }
  ])('拒绝非法字段 %j', async body => {
    expect((await request(methods, 'POST', body)).status).toBe(400);
    expect(await (await request(methods)).json()).toEqual([]);
  });

  it('App Store 通过 PayPal 换卡和解绑后，每次续订保留当期银行卡', async () => {
    const first = await create(card);
    const second = await create({ ...card, last4: '5555' });
    const wallet = await create({ type: 'paypal', fundingMethodId: first.id });
    const store = await create({ type: 'appstore', region: 'US', fundingMethodId: wallet.id });
    const res = await request('/api/subscriptions', 'POST', { ...fields, paymentMethodId: store.id });
    const { subscription } = await res.json();
    for (const fundingMethodId of [second.id, '']) {
      expect((await request(methods + '/' + wallet.id, 'PUT', { ...wallet, fundingMethodId })).status).toBe(200);
      const renew = await request('/api/subscriptions/' + subscription.id + '/renew', 'POST', { paymentDate: '2030-01-15' });
      expect(renew.status).toBe(200);
    }
    const saved = await getById(env, subscription.id);
    expect(saved.paymentHistory.map(p => p.fundingCardId)).toEqual([first.id, second.id, null]);
  });

  it('App Store 只可绑定已保存的卡或钱包，换绑、解绑和删除受关联检查保护', async () => {
    const source = await create(card);
    const wallet = await create({ type: 'paypal', account: 'one@example.com', region: '美国' });
    const store = await create({ type: 'appstore', region: 'US', account: 'store@example.com', fundingMethodId: source.id });
    expect(store.fundingMethodId).toBe(source.id);
    const path = methods + '/' + store.id;
    const sourcePath = methods + '/' + source.id;
    expect((await request(sourcePath, 'DELETE')).status).toBe(409);
    expect((await request(sourcePath, 'PUT', { type: 'appstore', region: 'HK' })).status).toBe(400);
    expect((await request(path, 'PUT', { ...store, fundingMethodId: store.id })).status).toBe(400);
    expect((await request(methods, 'POST', { type: 'appstore', region: 'CN', fundingMethodId: store.id })).status).toBe(400);
    const changed = await request(path, 'PUT', { ...store, fundingMethodId: wallet.id });
    expect(await changed.json()).toEqual({ ...store, fundingMethodId: wallet.id });
    expect((await request(sourcePath, 'DELETE')).status).toBe(200);
    expect((await request(methods + '/' + wallet.id, 'DELETE')).status).toBe(409);
    expect((await request(path, 'PUT', { ...store, fundingMethodId: '' })).status).toBe(200);
    expect((await request(methods + '/' + wallet.id, 'DELETE')).status).toBe(200);
  });

  it('恢复按最终关联校验，不依赖记录顺序，错误时不覆盖原数据', async () => {
    const source = await create({ ...card, cardName: '测试卡', network: 'amex' });
    const store = await create({ type: 'appstore', region: 'HK', account: 'a@example.com', fundingMethodId: source.id });
    await request('/api/subscriptions', 'POST', { ...fields, paymentMethodId: store.id });
    const backup = await (await request('/api/backup')).json();
    expect(backup.paymentMethods).toEqual([source, store]);
    const restore = (paymentMethods, mode = 'replace') => request('/api/restore', 'POST', {
      mode, backup: { ...backup, paymentMethods }
    });
    expect((await restore([store])).status).toBe(400);
    expect((await restore([{ id: source.id, type: 'appstore', region: 'CN' }], 'merge')).status).toBe(400);
    expect(await (await request(methods)).json()).toEqual([source, store]);
    expect((await restore([store, source])).status).toBe(200);
    expect(await (await request(methods)).json()).toEqual([store, source]);
  });
});

describe('多卡组织及钱包关联', () => {
  it('多选卡组织支持去重、更新、清空，读取旧卡及恢复备份不改写旧字段', async () => {
    const legacy = await create({ ...card, network: 'amex' });
    const multi = await create({ ...card, last4: '0098', networks: ['VISA', 'unionpay', 'visa'] });
    expect(multi.networks).toEqual(['visa', 'unionpay']);
    expect(multi.network).toBeUndefined();
    const backup = await (await request('/api/backup')).json();
    expect(backup.paymentMethods).toEqual([legacy, multi]);
    expect((await request('/api/restore', 'POST', { backup, mode: 'merge' })).status).toBe(200);
    expect(await (await request(methods)).json()).toEqual([legacy, multi]);
    const path = methods + '/' + legacy.id;
    const changed = await request(path, 'PUT', { ...legacy, networks: ['mastercard', 'amex'] });
    expect(await changed.json()).toEqual({ ...card, id: legacy.id, networks: ['mastercard', 'amex'] });
    const cleared = await request(path, 'PUT', { ...legacy, networks: [] });
    expect(await cleared.json()).toEqual({ ...card, id: legacy.id, networks: [] });
  });

  it.each([['visa'], [null], [false], [['visa', 'unknown']], [['']], [[1]], [['visa', 'amex', 'visa', 'visa', 'visa']]])(
    '拒绝非预期卡组织输入 %j', async networks => {
      expect((await request(methods, 'POST', { ...card, networks })).status).toBe(400);
      expect(await (await request(methods)).json()).toEqual([]);
    }
  );

  it.each(['paypal', 'alipay', 'wechat'])('%s 可以绑定、换绑和解绑卡，App Store 可经该钱包扣款', async type => {
    const source = await create({ ...card, networks: ['visa', 'unionpay'] });
    const second = await create({ ...card, last4: '9870', network: 'amex' });
    const wallet = await create({ type, account: 'demo', fundingMethodId: source.id });
    const store = await create({ type: 'appstore', region: 'HK', fundingMethodId: wallet.id });
    expect(wallet.fundingMethodId).toBe(source.id);
    expect((await request(methods + '/' + source.id, 'DELETE')).status).toBe(409);
    expect((await request(methods + '/' + wallet.id, 'DELETE')).status).toBe(409);
    const invalidChange = await request(methods + '/' + source.id, 'PUT', { type: 'paypal' });
    expect(invalidChange.status).toBe(400);
    for (const invalidId of [wallet.id, store.id, 'missing']) {
      const res = await request(methods + '/' + wallet.id, 'PUT', { ...wallet, fundingMethodId: invalidId });
      expect(res.status).toBe(400);
    }
    expect(await (await request(methods)).json()).toEqual([source, second, wallet, store]);
    await request('/api/subscriptions', 'POST', { ...fields, paymentMethodId: store.id });
    const backup = await (await request('/api/backup')).json();
    const restore = paymentMethods => request('/api/restore', 'POST', {
      mode: 'replace', backup: { ...backup, paymentMethods }
    });
    expect((await restore([store, wallet, second])).status).toBe(400);
    expect((await restore([store, wallet, second, source])).status).toBe(200);
    expect(await (await request(methods)).json()).toEqual([store, wallet, second, source]);
    const change = fundingMethodId => request(methods + '/' + wallet.id, 'PUT', { ...wallet, fundingMethodId });
    expect((await (await change(second.id)).json()).fundingMethodId).toBe(second.id);
    expect((await request(methods + '/' + source.id, 'DELETE')).status).toBe(200);
    expect((await (await change('')).json()).fundingMethodId).toBeUndefined();
    expect((await request(methods + '/' + second.id, 'DELETE')).status).toBe(200);
  });
});
