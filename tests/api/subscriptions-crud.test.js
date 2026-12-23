import { requiredFields, seedPaymentMethod } from '../subscription-fixture.js';
// @ts-check
/**
 * 订阅 CRUD 生命周期
 * 覆盖：创建/读取/更新/删除、缺字段、删除清理 reminder_rules、toggle、续订
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
// @ts-ignore
import { env } from 'cloudflare:test';
import app from '../../src/app.js';
import * as subRepo from '../../src/data/subscriptions.repo.js';
import * as remindersRepo from '../../src/data/reminders.repo.js';

async function clearKv() {
  const list = await env.SUBSCRIPTIONS_KV.list();
  await Promise.all(list.keys.map((k) => env.SUBSCRIPTIONS_KV.delete(k.name)));
}

async function loginCookie() {
  await env.SUBSCRIPTIONS_KV.put(
    'config',
    JSON.stringify({
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD: 'password',
      JWT_SECRET: 'k',
      TIMEZONE: 'Asia/Shanghai'
    })
  );
  const res = await app.request(
    '/api/login',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'password' })
    },
    env
  );
  return res.headers.get('Set-Cookie')?.split(';')[0] || '';
}

beforeEach(async () => {
  await clearKv();
  await seedPaymentMethod(env);
});

describe('订阅网址和自定义图标', () => {
  const fields = { ...requiredFields, name: 'Termius', expiryDate: '2030-01-20', autoRenew: false };
  function write(cookie, id, changes) {
    return app.request('/api/subscriptions' + (id ? '/' + id : ''), {
      method: id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ ...fields, ...changes })
    }, env);
  }

  const customIcon = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  it('图标随订阅保存，省略时保留，显式清空后恢复自动匹配，付款历史不变', async () => {
    const cookie = await loginCookie();
    const { subscription } = await (await write(cookie, '', { customIcon })).json();
    expect(subscription.customIcon).toBe(customIcon);
    const { id, paymentHistory } = subscription;
    expect((await write(cookie, id, { name: '改名' })).status).toBe(200);
    expect(await subRepo.getById(env, id)).toMatchObject({ name: '改名', customIcon, paymentHistory });
    expect((await write(cookie, id, { customIcon: null })).status).toBe(200);
    const cleared = await subRepo.getById(env, id);
    expect(cleared).not.toHaveProperty('customIcon');
    expect(cleared.paymentHistory).toEqual(paymentHistory);
    expect((await write(cookie, id, { customIcon })).status).toBe(200);
    expect((await subRepo.getById(env, id)).customIcon).toBe(customIcon);
  });

  it('拒绝未转换的外部链接、SVG、损坏或过大的缩略图，保留原值', async () => {
    const cookie = await loginCookie();
    const { subscription } = await (await write(cookie, '', { customIcon })).json();
    const [prefix, png] = customIcon.split(',');
    const wide = atob(png).split('');
    wide[19] = String.fromCharCode(97);
    for (const invalid of ['https://example.com/file', 'data:image/svg+xml,<svg/>', {}, prefix + ',AAAA',
      customIcon.slice(0, -4), prefix + ',' + btoa(wide.join('')), customIcon + 'A'.repeat(65536)]) {
      for (const id of ['', subscription.id]) {
        const result = await write(cookie, id, { customIcon: invalid });
        expect(result.status).toBe(400);
        expect(await result.json()).toMatchObject({ field: 'customIcon' });
      }
    }
    expect((await subRepo.getById(env, subscription.id)).customIcon).toBe(customIcon);
    expect(await subRepo.listIds(env)).toEqual([subscription.id]);
  });

  it('账单页按订阅独立取图，备份恢复保留图标并拒绝无效图标', async () => {
    const cookie = await loginCookie();
    const headers = { Cookie: cookie, 'Content-Type': 'application/json' };
    const get = async path => (await app.request(path, { headers }, env)).json();
    const restore = backup => app.request('/api/restore', {
      method:'POST', headers, body: JSON.stringify({ backup, mode:'replace' })
    }, env);
    const { subscription: a } = await (await write(cookie, '', { customIcon, startDate:'2020-02-01' })).json();
    await write(cookie, '', { startDate:'2020-02-01' });
    const page = await get('/api/bills?from=2020-02-01&to=2020-02-29&month=2020-02');
    expect(page.icons).toEqual({ [a.id]: customIcon });
    expect(page.rows.filter(row => row.iconId === a.id)).toHaveLength(1);
    expect(page.rows).toHaveLength(2);
    const backup = await get('/api/backup');
    await subRepo.deleteById(env, a.id);
    expect((await restore({ subscriptions: [{ ...a, customIcon: 'invalid' }] })).status).toBe(400);
    expect(await subRepo.getById(env, a.id)).toBeNull();
    expect((await restore(backup)).status).toBe(200);
    expect((await subRepo.getById(env, a.id)).customIcon).toBe(customIcon);
  });

  it('域名补全 HTTPS，编辑保留具体路径，旧客户端省略字段不覆盖，清空时移除', async () => {
    const cookie = await loginCookie();
    const created = await write(cookie, '', { websiteUrl: '  Example.com/account?a=1&b=2#billing  ' });
    expect(created.status).toBe(201);
    const { subscription } = await created.json();
    const id = subscription.id;
    expect(subscription.websiteUrl).toBe('https://example.com/account?a=1&b=2#billing');
    const websiteUrl = 'http://localhost:8080/plan';
    expect((await write(cookie, id, { websiteUrl })).status).toBe(200);
    expect((await write(cookie, id, {})).status).toBe(200);
    expect((await subRepo.getById(env, id)).websiteUrl).toBe(websiteUrl);
    expect((await write(cookie, id, { websiteUrl: '   ' })).status).toBe(200);
    expect(await subRepo.getById(env, id)).not.toHaveProperty('websiteUrl');
  });

  it('非法网址在新增和修改时均拒绝，原记录保持原样', async () => {
    const cookie = await loginCookie();
    const { subscription } = await (await write(cookie, '', { websiteUrl:'https://example.com/' })).json();
    const saved = await subRepo.getById(env, subscription.id);
    for (const websiteUrl of ['javascript:alert(1)', 'data:text/plain,no', 'ftp://example.org', '/relative',
      'https://', 'https://user:pass@example.com/', 'not a domain', 'https://test.\ncom', 123]) {
      for (const id of ['', subscription.id]) {
        const res = await write(cookie, id, { websiteUrl });
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ success:false, field:'websiteUrl' });
      }
    }
    expect(await subRepo.getById(env, subscription.id)).toEqual(saved);
    expect(await subRepo.listIds(env)).toEqual([subscription.id]);
  });
});

describe('保存过期订阅时的自动续订设置', () => {
  const expiredDate = '2026-04-01';
  const expiredIso = '2026-03-31T16:00:00.000Z';

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-24T00:00:00.000Z'));
  });

  afterEach(() => vi.useRealTimers());

  it('新建时关闭自动续订应保留过去的到期日', async () => {
    const cookie = await loginCookie();
    const res = await app.request('/api/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        ...requiredFields, name: 'Expired', expiryDate: expiredDate, periodValue: 1,
        periodUnit: 'month', autoRenew: false
      })
    }, env);
    expect(res.status).toBe(201);
    const { subscription } = await res.json();
    const saved = await subRepo.getById(env, subscription.id);
    expect(saved.autoRenew).toBe(false);
    expect(saved.expiryDate).toBe(expiredIso);
    expect(saved.paymentHistory[0].periodEnd).toBe(expiredIso);
  });

  it.each([false, undefined])('编辑时关闭或沿用已关闭的自动续订应保留到期日（%s）', async (autoRenew) => {
    const cookie = await loginCookie();
    await subRepo.save(env, {
      id: 'expired', name: 'Expired', expiryDate: expiredIso,
      autoRenew: autoRenew !== undefined, isActive: true, paymentHistory: []
    });
    const res = await app.request('/api/subscriptions/expired', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: 'Edited', expiryDate: expiredDate, periodValue: 1,
        periodUnit: 'month', autoRenew
      })
    }, env);
    expect(res.status).toBe(200);
    const saved = await subRepo.getById(env, 'expired');
    expect(saved.autoRenew).toBe(false);
    expect(saved.expiryDate).toBe(expiredIso);
    expect(saved.paymentHistory).toEqual([]);
  });

  it('开启自动续订时新建和编辑仍推进过期日期', async () => {
    const cookie = await loginCookie();
    const fields = {
      ...requiredFields, name: 'Renewing', expiryDate: expiredDate, periodValue: 1,
      periodUnit: 'month', autoRenew: true
    };
    const create = await app.request('/api/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(fields)
    }, env);
    expect(create.status).toBe(201);
    const { subscription } = await create.json();
    expect(new Date(subscription.expiryDate).getTime()).toBeGreaterThan(Date.now());
    const update = await app.request('/api/subscriptions/' + subscription.id, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(fields)
    }, env);
    expect(update.status).toBe(200);
    const saved = await subRepo.getById(env, subscription.id);
    expect(saved.autoRenew).toBe(true);
    expect(new Date(saved.expiryDate).getTime()).toBeGreaterThan(Date.now());
  });
});

describe('订阅 CRUD', () => {
  it.each([
    ['amount', [undefined, null, '', '  ', -1, 'abc', true, []]],
    ['paymentMethodId', [undefined, null, '', '  ', 'missing']],
    ['startDate', [undefined, null, '', '  ', 'invalid', '2026-02-29']],
    ['expiryDate', [undefined, null, '', '  ', 'invalid', '2026-04-31']],
    ['customType', [undefined, null, '', '  ', []]],
    ['category', [undefined, null, '', '  ', ' ，, / ', []]]
  ])('新增订阅拒绝空或无效的 %s，不产生订阅或账单', async (field, values) => {
    const cookie = await loginCookie();
    for (const value of values) {
      const res = await app.request('/api/subscriptions', {
        method:'POST', headers:{ Cookie:cookie, 'Content-Type':'application/json' },
        body:JSON.stringify({ ...requiredFields, name:'Netflix', expiryDate:'2027-01-31', fixedDay:31, [field]:value })
      },env);
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ success:false, field });
    }
    expect(await subRepo.listAll(env)).toEqual([]);
  });

  it('明确填写零金额有效，保留免费订阅', async () => {
    const res = await app.request('/api/subscriptions', {
      method:'POST', headers:{ Cookie:await loginCookie(), 'Content-Type':'application/json' },
      body:JSON.stringify({ ...requiredFields, name:'Free', expiryDate:'2027-01-31', amount:0 })
    },env);
    expect(res.status).toBe(201);
    expect((await res.json()).subscription.amount).toBe(0);
  });

  it('创建订阅成功并写入默认提醒规则', async () => {
    const cookie = await loginCookie();
    const res = await app.request(
      '/api/subscriptions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          ...requiredFields, name: 'Netflix',
          expiryDate: '2026-08-01',
          periodValue: 1,
          periodUnit: 'month',
          isActive: true
        })
      },
      env
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.subscription.id).toBeTruthy();
    const rules = await remindersRepo.listForSubscription(env, body.subscription.id);
    expect(rules.length).toBeGreaterThanOrEqual(1);
  });

  it('缺 name/expiryDate → 失败', async () => {
    const cookie = await loginCookie();
    const res = await app.request(
      '/api/subscriptions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: '' })
      },
      env
    );
    const body = await res.json();
    expect(body.success).toBe(false);
  });

  it('列表返回 reminderRules 摘要字段', async () => {
    const cookie = await loginCookie();
    await app.request(
      '/api/subscriptions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          ...requiredFields, name: 'A',
          expiryDate: '2026-09-01',
          reminderRules: [
            { type: 'before_expiry', value: 30, unit: 'days', isEnabled: true }
          ]
        })
      },
      env
    );
    const listRes = await app.request('/api/subscriptions', { headers: { Cookie: cookie } }, env);
    const list = await listRes.json();
    expect(Array.isArray(list)).toBe(true);
    expect(list[0].reminderRules).toBeTruthy();
    expect(list[0].reminderRulesSummary).toMatch(/30|提前/);
  });

  it('更新订阅名称', async () => {
    const cookie = await loginCookie();
    const create = await app.request(
      '/api/subscriptions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ ...requiredFields, name: 'Old', expiryDate: '2026-10-01' })
      },
      env
    );
    const { subscription } = await create.json();
    const res = await app.request(
      '/api/subscriptions/' + subscription.id,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          name: 'New',
          expiryDate: '2026-10-01',
          periodValue: 1,
          periodUnit: 'month'
        })
      },
      env
    );
    const body = await res.json();
    expect(body.success).toBe(true);
    const got = await subRepo.getById(env, subscription.id);
    expect(got.name).toBe('New');
  });

  it('删除订阅同时清理 reminder_rules', async () => {
    const cookie = await loginCookie();
    const create = await app.request(
      '/api/subscriptions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ ...requiredFields, name: 'Del', expiryDate: '2026-11-01' })
      },
      env
    );
    const { subscription } = await create.json();
    const id = subscription.id;
    expect((await remindersRepo.listForSubscription(env, id)).length).toBeGreaterThan(0);

    const del = await app.request(
      '/api/subscriptions/' + id,
      { method: 'DELETE', headers: { Cookie: cookie } },
      env
    );
    expect((await del.json()).success).toBe(true);
    expect(await subRepo.getById(env, id)).toBeNull();
    expect(await remindersRepo.listForSubscription(env, id)).toEqual([]);
  });

  it('toggle-status 停用/启用', async () => {
    const cookie = await loginCookie();
    const create = await app.request(
      '/api/subscriptions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ ...requiredFields, name: 'T', expiryDate: '2026-12-01' })
      },
      env
    );
    const { subscription } = await create.json();
    const off = await app.request(
      '/api/subscriptions/' + subscription.id + '/toggle-status',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ isActive: false })
      },
      env
    );
    expect((await off.json()).success).toBe(true);
    expect((await subRepo.getById(env, subscription.id)).isActive).toBe(false);
  });

  it('未识别子路径（如 DELETE /subscriptions/:id/payments 缺 paymentId）返回 404 且不误删订阅', async () => {
    const cookie = await loginCookie();
    const create = await app.request('/api/subscriptions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ ...requiredFields, name: 'KeepMe', expiryDate: '2026-12-01' })
    }, env);
    const { subscription } = await create.json();

    const badDel = await app.request(`/api/subscriptions/${subscription.id}/payments`, {
      method: 'DELETE',
      headers: { Cookie: cookie }
    }, env);
    expect(badDel.status).toBe(404);
    expect(await subRepo.getById(env, subscription.id)).not.toBeNull();
  });
});
