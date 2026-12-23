import { requiredFields, seedPaymentMethod } from '../subscription-fixture.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { addCalendarPeriodInTimezone, formatDateInputInTimezone, parseDateInputInTimezone } from '../../src/core/time.js';
import { createSubscription, manualRenewSubscription, updateSubscription } from '../../src/data/subscriptions.js';
import { savePaymentMethods } from '../../src/data/payment-methods.js';
import { getById } from '../../src/data/subscriptions.repo.js';
import { checkExpiringSubscriptions } from '../../src/services/scheduler.js';

const timezone = 'Asia/Shanghai';
const date = value => formatDateInputInTimezone(value, timezone);
const at = day => vi.setSystemTime(new Date(day + 'T08:00:00+08:00'));
const fields = {
  ...requiredFields, name: '月付', periodUnit: 'month', periodValue: 1, fixedDay: 30,
  startDate: '2026-12-30', expiryDate: '2027-01-30', amount: 12, autoRenew: true
};

beforeEach(async () => {
  vi.useFakeTimers();
  at('2027-01-01');
  await seedPaymentMethod(env);
  await env.SUBSCRIPTIONS_KV.put('config', JSON.stringify({
    TIMEZONE: timezone, JWT_SECRET: 'test', ENABLED_NOTIFIERS: []
  }));
});

afterEach(() => vi.useRealTimers());

it('每 31 天续费，手动与自动续订都不受二月天数影响', async () => {
  const { subscription } = await createSubscription({
    ...fields, periodUnit: 'day', periodValue: 31, fixedDay: null, subscriptionMode: 'cycle',
    startDate: '2026-12-10', expiryDate: '2027-01-10'
  }, env);
  at('2027-01-10');
  const renewed = await manualRenewSubscription(subscription.id, env, { paymentDate: '2027-01-10' });
  expect(date(renewed.subscription.expiryDate)).toBe('2027-02-10');
  at('2027-02-11');
  expect((await checkExpiringSubscriptions(env)).autoRenewedCount).toBe(1);
  const saved = await getById(env, subscription.id);
  expect(date(saved.expiryDate)).toBe('2027-03-13');
  expect(saved.paymentHistory).toHaveLength(3);
});

describe('每月固定日', () => {
  it('1–31 日在平年、闰年和跨年时始终取指定日或当月最后一天', () => {
    for (const tz of [timezone, 'America/Los_Angeles']) {
      for (let fixedDay = 1; fixedDay <= 31; fixedDay++) {
        let d = parseDateInputInTimezone('2026-12-01', tz);
        for (let i = 0; i < 25; i++) {
          d = addCalendarPeriodInTimezone(d, 1, 'month', tz, { fixedDay });
          const last = new Date(Date.UTC(2027, i + 1, 0));
          last.setUTCDate(Math.min(last.getUTCDate(), fixedDay));
          expect(formatDateInputInTimezone(d, tz)).toBe(last.toISOString().slice(0, 10));
        }
      }
    }
  });

  it.each(['cycle', 'reset'])('手动续订 %s 先取二月末，再恢复 30 日，支付记录保留实际到期日', async subscriptionMode => {
    const { subscription } = await createSubscription({ ...fields, subscriptionMode }, env);
    const { id } = subscription;
    const feb = await manualRenewSubscription(id, env, { paymentDate: '2027-01-20' });
    expect(date(feb.subscription.expiryDate)).toBe('2027-02-28');
    const mar = await manualRenewSubscription(id, env, { paymentDate: '2027-03-01' });
    expect(date(mar.subscription.expiryDate)).toBe('2027-03-30');
    expect(mar.subscription.fixedDay).toBe(30);
    expect(mar.subscription.paymentHistory.map(p => date(p.periodEnd)))
      .toEqual(['2027-01-30', '2027-02-28', '2027-03-30']);
    const multi = await manualRenewSubscription(id, env, { paymentDate: '2027-03-20', periodMultiplier: 2 });
    expect(date(multi.subscription.expiryDate)).toBe('2027-05-30');
  });

  it('按月计的季度订阅补缴时沿用原来的到期月份', async () => {
    const { subscription } = await createSubscription({ ...fields, periodValue: 3 }, env);
    const renewed = await manualRenewSubscription(subscription.id, env, { paymentDate: '2027-03-01' });
    expect(date(renewed.subscription.expiryDate)).toBe('2027-04-30');
  });

  it.each(['cycle', 'reset'])('自动续订 %s 在二月后恢复原日期，重复检查不多扣一期', async subscriptionMode => {
    const paymentMethodId = crypto.randomUUID();
    const fundingCardId = crypto.randomUUID();
    await savePaymentMethods(env, [
      { id: paymentMethodId, type: 'wechat', fundingMethodId: fundingCardId },
      { id: fundingCardId, type: 'card' }
    ]);
    const { subscription } = await createSubscription({ ...fields, subscriptionMode, paymentMethodId }, env);
    for (const [today, due] of [['2027-01-31', '2027-02-28'], ['2027-03-01', '2027-03-30']]) {
      at(today);
      expect((await checkExpiringSubscriptions(env)).autoRenewedCount).toBe(1);
      expect((await checkExpiringSubscriptions(env)).autoRenewedCount).toBe(0);
      const saved = await getById(env, subscription.id);
      expect(date(saved.expiryDate)).toBe(due);
      expect(saved.fixedDay).toBe(30);
      expect(saved.paymentMethodId).toBe(paymentMethodId);
      expect(saved.paymentHistory.at(-1).fundingCardId).toBe(fundingCardId);
      expect(date(saved.paymentHistory.at(-1).periodEnd)).toBe(due);
    }
  });

  it('新建、编辑和补齐过期周期时保留指定日，允许关闭', async () => {
    at('2027-03-02');
    const { subscription } = await createSubscription(fields, env);
    expect(date(subscription.expiryDate)).toBe('2027-03-30');
    const update = async patch => (await updateSubscription(subscription.id, {
      name: '更名', expiryDate: '2027-01-30', periodUnit: 'month', periodValue: 1, ...patch
    }, env)).subscription;
    expect(date((await update({})).expiryDate)).toBe('2027-03-30');
    const changed = await update({ fixedDay: 31, expiryDate: '2027-04-12' });
    expect(date(changed.expiryDate)).toBe('2027-04-30');
    expect(changed.fixedDay).toBe(31);
    const cleared = await update({ fixedDay: null, expiryDate: '2027-04-12' });
    expect(date(cleared.expiryDate)).toBe('2027-04-12');
    expect((await getById(env, subscription.id)).fixedDay).toBeUndefined();
  });

  it('非法日期和互斥选项不得写入', async () => {
    const { subscription } = await createSubscription(fields, env);
    const original = await getById(env, subscription.id);
    for (const patch of [{ fixedDay: 0 }, { fixedDay: 32 }, { fixedDay: 1.5 }, { fixedDay: true },
      { fixedDay: 'bad' }, { endOfMonth: true }, { periodUnit: 'day' }]) {
      expect((await createSubscription({ ...fields, ...patch }, env)).success).toBe(false);
      expect((await updateSubscription(subscription.id, { ...fields, ...patch }, env)).success).toBe(false);
    }
    expect(await getById(env, subscription.id)).toEqual(original);
  });

  it('旧订阅不增加字段，不改变普通月周期和月末的原有规则', async () => {
    for (const [endOfMonth, expected] of [[false, '2027-03-02'], [true, '2027-02-28']]) {
      const { subscription } = await createSubscription({ ...fields, endOfMonth, fixedDay: undefined }, env);
      const key = 'sub:' + subscription.id;
      const before = await env.SUBSCRIPTIONS_KV.get(key);
      await checkExpiringSubscriptions(env);
      expect(await env.SUBSCRIPTIONS_KV.get(key)).toBe(before);
      expect(JSON.parse(before)).not.toHaveProperty('fixedDay');
      const renewed = await manualRenewSubscription(subscription.id, env, { paymentDate: '2027-01-30' });
      expect(date(renewed.subscription.expiryDate)).toBe(expected);
    }
  });
});
