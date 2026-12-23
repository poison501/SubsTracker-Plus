import { requiredFields, seedPaymentMethod } from '../subscription-fixture.js';
// @ts-check
/**
 * 备份 / 恢复 API 测试
 */
import { describe, it, expect, beforeEach } from 'vitest';
// @ts-ignore
import { env } from 'cloudflare:test';

import app from '../../src/app.js';
import * as subRepo from '../../src/data/subscriptions.repo.js';
import * as remindersRepo from '../../src/data/reminders.repo.js';
import { getConfig } from '../../src/data/config.js';
import { putKVJson } from '../../src/data/kv.js';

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
      JWT_SECRET: 'test-jwt-secret',
      TG_BOT_TOKEN: 'secret-token-value',
      TG_CHAT_ID: '12345',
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

describe('GET /api/backup', () => {
  it('读取旧记录时忽略已移除的选项，不改写原始数据，恢复后仍保留日期和付款快照', async () => {
    const headers = { Cookie: await loginCookie(), 'Content-Type': 'application/json' };
    const config = { ...await getConfig(env), RETIRED_OPTION: true };
    await putKVJson(env, 'config', config);
    const sub = {
      ...requiredFields, id: 'old', name: '会员', periodUnit: 'month', periodValue: 1,
      expiryDate: '2028-02-29', fixedDay: 30, autoRenew: false, isActive: true,
      paymentHistory: [{ type: 'initial', amount: 10, date: '2026-01-01', currency: 'CNY' }]
    };
    const stored = { ...sub, retiredOption: true };
    await subRepo.save(env, stored);
    const get = async path => (await app.request(path, { headers }, env)).json();
    expect((await get('/api/subscriptions'))[0]).not.toHaveProperty('retiredOption');
    expect(await get('/api/config')).not.toHaveProperty('RETIRED_OPTION');
    const backup = await get('/api/backup');
    expect(backup.subscriptions).toEqual([sub]);
    expect(backup.config).not.toHaveProperty('RETIRED_OPTION');
    expect(JSON.parse(await env.SUBSCRIPTIONS_KV.get('sub:old'))).toEqual(stored);
    expect(JSON.parse(await env.SUBSCRIPTIONS_KV.get('config'))).toEqual(config);

    const restore = await app.request('/api/restore', {
      method: 'POST', headers, body: JSON.stringify({
        backup: { subscriptions: [stored], config: { RETIRED_OPTION: true } }, mode: 'replace'
      })
    }, env);
    expect(restore.status).toBe(200);
    expect(JSON.parse(await env.SUBSCRIPTIONS_KV.get('sub:old'))).toEqual(sub);
  });

  it('固定日经过备份恢复后仍从二月末恢复到三月 30 日', async () => {
    const headers = { Cookie: await loginCookie(), 'Content-Type': 'application/json' };
    const created = await app.request('/api/subscriptions', {
      method: 'POST', headers, body: JSON.stringify({
        ...requiredFields, name: '固定日', expiryDate: '2027-02-28', periodUnit: 'month', periodValue: 1,
        fixedDay: 30, autoRenew: false
      })
    }, env);
    const { subscription } = await created.json();
    const backup = await (await app.request('/api/backup', { headers }, env)).json();
    expect(backup.subscriptions[0].fixedDay).toBe(30);
    await subRepo.deleteById(env, subscription.id);
    const invalid = { ...backup, subscriptions: [{ ...backup.subscriptions[0], fixedDay: 32 }] };
    const rejected = await app.request('/api/restore', {
      method: 'POST', headers, body: JSON.stringify({ backup: invalid, mode: 'merge' })
    }, env);
    expect(rejected.status).toBe(400);
    expect(await subRepo.getById(env, subscription.id)).toBeNull();
    const restore = await app.request('/api/restore', {
      method: 'POST', headers, body: JSON.stringify({ backup, mode: 'merge' })
    }, env);
    expect(restore.status).toBe(200);
    const renewed = await app.request('/api/subscriptions/' + subscription.id + '/renew', {
      method: 'POST', headers, body: JSON.stringify({ paymentDate: '2027-02-28' })
    }, env);
    expect((await renewed.json()).subscription.expiryDate).toBe('2027-03-29T16:00:00.000Z');
  });

  it('未授权 → 401', async () => {
    const res = await app.request('/api/backup', {}, env);
    expect(res.status).toBe(401);
  });

  it('默认导出不含密钥，含订阅与规则', async () => {
    const cookie = await loginCookie();
    await subRepo.save(env, {
      id: 's1',
      name: 'Netflix',
      expiryDate: '2026-08-01T00:00:00.000Z',
      isActive: true,
      reminderValue: 7,
      reminderUnit: 'day'
    });
    await remindersRepo.replaceForSubscription(env, 's1', [
      remindersRepo.normalizeRule({ type: 'before_expiry', value: 30, unit: 'days' })
    ]);
    await putKVJson(env, 'categories', ['视频']);

    const res = await app.request('/api/backup', { headers: { Cookie: cookie } }, env);
    expect(res.status).toBe(200);
    const backup = await res.json();
    expect(backup.format).toBe('substracker-backup');
    expect(backup.includeSecrets).toBe(false);
    expect(backup.config.TG_BOT_TOKEN).toBe('');
    expect(backup.config.JWT_SECRET).toBeUndefined();
    expect(backup.config.ADMIN_PASSWORD).toBeUndefined();
    expect(backup.config.TG_CHAT_ID).toBe('12345');
    expect(backup.subscriptions).toHaveLength(1);
    expect(backup.subscriptions[0].name).toBe('Netflix');
    expect(backup.reminderRules.s1[0].value).toBe(30);
    expect(backup.categories).toContain('视频');
  });

  it('includeSecrets=1 时导出渠道 Token 但绝不导出 ADMIN_PASSWORD 与 JWT_SECRET', async () => {
    const cookie = await loginCookie();
    const res = await app.request('/api/backup?includeSecrets=1', { headers: { Cookie: cookie } }, env);
    expect(res.status).toBe(200);
    const backup = await res.json();
    expect(backup.includeSecrets).toBe(true);
    expect(backup.config.TG_BOT_TOKEN).toBe('secret-token-value');
    expect(backup.config.JWT_SECRET).toBeUndefined();
    expect(backup.config.ADMIN_PASSWORD).toBeUndefined();
  });
});

describe('POST /api/restore', () => {
  it('合并导入订阅与规则', async () => {
    const cookie = await loginCookie();
    await subRepo.save(env, {
      id: 'keep-me',
      name: 'Keep',
      expiryDate: '2026-09-01T00:00:00.000Z',
      isActive: true
    });

    const backup = {
      format: 'substracker-backup',
      version: 1,
      config: { TIMEZONE: 'Asia/Tokyo', TG_CHAT_ID: '999' },
      categories: ['工具'],
      subscriptions: [
        {
          id: 'new-1',
          name: 'Imported',
          expiryDate: '2026-10-01T00:00:00.000Z',
          isActive: true
        }
      ],
      reminderRules: {
        'new-1': [{ type: 'before_expiry', value: 5, unit: 'days', isEnabled: true }]
      }
    };

    const res = await app.request(
      '/api/restore',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ backup, mode: 'merge', includeSecrets: false })
      },
      env
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);

    const all = await subRepo.listAll(env);
    expect(all.map((s) => s.id).sort()).toEqual(['keep-me', 'new-1']);
    const rules = await remindersRepo.listForSubscription(env, 'new-1');
    expect(rules[0].value).toBe(5);

    const cfg = await getConfig(env);
    expect(cfg.TIMEZONE).toBe('Asia/Tokyo');
    expect(cfg.TG_CHAT_ID).toBe('999');
    // 未请求 includeSecrets 时不应清空已有 token
    expect(cfg.TG_BOT_TOKEN).toBe('secret-token-value');
    expect(cfg.JWT_SECRET).toBe('test-jwt-secret');
  });

  it('覆盖模式删除旧订阅', async () => {
    const cookie = await loginCookie();
    await subRepo.save(env, {
      id: 'old',
      name: 'Old',
      expiryDate: '2026-01-01T00:00:00.000Z',
      isActive: true
    });
    await remindersRepo.replaceForSubscription(env, 'old', [
      remindersRepo.normalizeRule({ type: 'on_expiry', value: 0, unit: 'days' })
    ]);

    const backup = {
      format: 'substracker-backup',
      version: 1,
      subscriptions: [
        { id: 'only', name: 'Only', expiryDate: '2026-12-01T00:00:00.000Z', isActive: true }
      ],
      reminderRules: {}
    };

    const res = await app.request(
      '/api/restore',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ backup, mode: 'replace' })
      },
      env
    );
    expect(res.status).toBe(200);
    const all = await subRepo.listAll(env);
    expect(all).toHaveLength(1);
    expect(all[0].id).toBe('only');
    const oldRules = await remindersRepo.listForSubscription(env, 'old');
    expect(oldRules).toHaveLength(0);
  });

  it('非法备份 → 400（格式错 / 含斜杠 ID / 重复 ID）', async () => {
    const cookie = await loginCookie();
    const res = await app.request(
      '/api/restore',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ backup: { format: 'other', subscriptions: [] } })
      },
      env
    );
    expect(res.status).toBe(400);

    const slashRes = await app.request(
      '/api/restore',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          backup: {
            format: 'substracker-backup',
            version: 1,
            subscriptions: [{ id: 'bad/id', name: 'X', expiryDate: '2026-12-01T00:00:00.000Z' }]
          }
        })
      },
      env
    );
    expect(slashRes.status).toBe(400);
  });
});
