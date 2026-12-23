import { formatDateInputInTimezone } from '../core/time.js';
import { CURRENCY_SYMBOLS } from '../core/currency-format.js';
import * as repo from '../data/subscriptions.repo.js';

export const validCurrency = code => typeof code === 'string' && Object.hasOwn(CURRENCY_SYMBOLS, code);
export const localCurrency = config => validCurrency(config.LOCAL_CURRENCY) ? config.LOCAL_CURRENCY : 'CNY';

export function paymentDay(payment, timezone) {
  const date = payment.billingDate || payment.date;
  if (!date) return '';
  return /^\d{4}-\d\d-\d\d$/.test(date) ? date : formatDateInputInTimezone(date, timezone);
}

const positive = n => Number.isFinite(n) && n > 0;
export const roundMoney = amount => Math.round(Number((amount * 100).toPrecision(15))) / 100;
class FixerError extends Error {}

// Fixer 默认以 EUR 为基准。只请求汇率表，绝不发送订阅、金额或支付资料。
export async function fetchQuote(key, date) {
  const url = new URL('https://data.fixer.io/api/' + date);
  url.searchParams.set('access_key', key);
  try {
    // 当前 Workers 兼容日期不接受 redirect: 'error'。手动拒绝 3xx，避免密钥随重定向发送。
    const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(4500) });
    if (response.status >= 300 && response.status < 400) {
      throw new FixerError('Fixer 返回了重定向，已停止请求');
    }
    if (response.status === 429) throw new FixerError('Fixer 请求额度已用完或请求过于频繁');
    const data = await response.json().catch(() => null);
    if (!data) throw new FixerError('Fixer 响应格式异常（HTTP ' + response.status + '）');
    if (!response.ok || !data?.success) {
      const code = Number(data?.error?.code);
      if (code === 101 || code === 102) throw new FixerError('Fixer 密钥无效或账户未启用');
      if (code === 104) throw new FixerError('Fixer 请求额度已用完');
      if (code === 105 || response.status === 403) throw new FixerError('Fixer 套餐不支持此请求');
      throw new FixerError('Fixer 暂无所选日期的汇率');
    }
    if (!/^\d{4}-\d\d-\d\d$/.test(data.date) || (date !== 'latest' && data.date !== date) ||
        !/^[A-Z]{3}$/.test(data.base) || !data.rates || !Object.keys(data.rates).length) {
      throw new FixerError('Fixer 尚未发布当天汇率');
    }
    const rates = { [data.base]: 1 };
    for (const [code, rate] of Object.entries(data.rates)) {
      if (/^[A-Z]{3}$/.test(code) && positive(rate)) rates[code] = rate;
    }
    return { date: data.date, rates };
  } catch (err) {
    // 原始网络错误可能包含完整请求 URL。
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') throw new FixerError('连接 Fixer 超时，请稍后重试');
    throw err instanceof FixerError ? err : new FixerError('无法连接 Fixer，请稍后重试');
  }
}

export function conversion(payment, code, fallbackCurrency) {
  const currency = payment.currency || fallbackCurrency || 'CNY';
  if (currency === code) return { amount: roundMoney(Number(payment.amount)), rate: 1 };
  const stored = payment.localAmounts?.[code];
  if (stored && positive(stored.rate) && Number.isFinite(stored.amount)) return stored;
  return null;
}

// 一个批次内同一日期只取一份汇率。历史日期精确匹配，缺失或限流时保留原币待重试。
export function createLedger(env, config, limit = 4, scheduled = false) {
  const code = localCurrency(config);
  const timezone = config.TIMEZONE || 'Asia/Shanghai';
  const today = formatDateInputInTimezone(new Date(), timezone);
  const quotes = new Map();
  const stats = { filled: 0, pending: 0, error: '' };
  let reads = 0;
  async function load(date, currency) {
    if (reads >= 12) return null;
    reads++;
    const cacheKey = 'fixer:rates:' + date;
    const cached = await env.SUBSCRIPTIONS_KV.get(cacheKey, { type: 'json' }).catch(() => null);
    if (cached?.date === date && positive(cached.rates?.[code]) && positive(cached.rates?.[currency])) return cached;
    if (!config.FIXER_API_KEY || limit <= 0) return null;
    const retryKey = 'fixer:retry:' + date;
    if (scheduled && await env.SUBSCRIPTIONS_KV.get(retryKey).catch(() => null)) return null;
    limit--;
    try {
      const quote = await fetchQuote(config.FIXER_API_KEY, date);
      await env.SUBSCRIPTIONS_KV.put(cacheKey, JSON.stringify(quote), { expirationTtl: 86400 * 32 }).catch(() => {});
      if (!positive(quote.rates[currency]) || !positive(quote.rates[code])) {
        await env.SUBSCRIPTIONS_KV.put(retryKey, '1', { expirationTtl: 21600 }).catch(() => {});
      }
      return quote;
    } catch (err) {
      stats.error = err.message;
      if (!err.message.includes('汇率')) limit = 0;
      await env.SUBSCRIPTIONS_KV.put(retryKey, '1', { expirationTtl: 21600 }).catch(() => {});
      return null;
    }
  }

  async function stamp(payment, fallbackCurrency) {
    const amount = Number(payment?.amount);
    if (!payment || payment.amount == null || !Number.isFinite(amount) || amount <= 0) return false;
    const date = paymentDay(payment, timezone);
    const currency = payment.currency || fallbackCurrency || 'CNY';
    if (!date || date > today || payment.localAmounts?.[code]) return false;
    let rate = 1;
    if (currency !== code) {
      if (date < '1999-01-01') {
        stats.pending++;
        stats.error = 'Fixer 不提供 1999 年之前的汇率';
        return false;
      }
      if (!quotes.has(date)) quotes.set(date, load(date, currency));
      const quote = await quotes.get(date);
      const rates = quote?.rates;
      if (!positive(rates?.[currency]) || !positive(rates?.[code])) {
        if (quote) stats.error = 'Fixer 暂无 ' + currency + ' 兑换 ' + code + ' 的汇率';
        stats.pending++;
        return false;
      }
      rate = rates[code] / rates[currency];
    }
    payment.billingDate = date;
    payment.currency = currency;
    payment.localAmounts = { ...payment.localAmounts,
      [code]: { rate, amount: roundMoney(amount * rate), source: currency === code ? 'native' : 'fixer' } };
    stats.filled++;
    return true;
  }
  return { stamp, stats, today, timezone };
}

export async function recordPayment(env, config, payment, methodId, ledger = createLedger(env, config)) {
  payment.paymentMethodId = methodId || null;
  payment.billingDate = paymentDay(payment, ledger.timezone);
  await ledger.stamp(payment);
}

// 只补缺失的快照。每轮限制外部请求，并在写回前检查这笔订阅是否已被另一操作更新。
export async function fillMissing(env, config, subscriptions, ledger = createLedger(env, config)) {
  const code = localCurrency(config);
  const queue = [];
  for (const sub of subscriptions) {
    for (const payment of sub.paymentHistory || []) {
      if (!payment || !(payment.amount > 0) || payment.localAmounts?.[code]) continue;
      const date = paymentDay(payment, ledger.timezone);
      if (!date || date > ledger.today) continue;
      queue.push({ sub, payment, date });
    }
  }
  queue.sort((a,b) => b.date.localeCompare(a.date));
  const changed = new Map();
  for (const { sub, payment } of queue) {
    const next = { ...payment };
    if (!await ledger.stamp(next, sub.currency)) continue;
    if (!changed.has(sub)) changed.set(sub, new Map());
    changed.get(sub).set(payment, next);
  }
  for (const [sub, replacements] of changed) {
    const current = await repo.getById(env, sub.id);
    if (JSON.stringify(current) !== JSON.stringify(sub)) {
      ledger.stats.filled -= replacements.size;
      ledger.stats.pending += replacements.size;
      continue;
    }
    await repo.save(env, { ...sub, paymentHistory: sub.paymentHistory.map(p => replacements.get(p) || p) });
  }
  return ledger.stats;
}
