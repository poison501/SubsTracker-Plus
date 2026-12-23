import { conversion, localCurrency, fetchQuote, paymentDay, fillMissing } from '../../services/billing.js';
import { listAll } from '../../data/subscriptions.repo.js';
import { listPaymentMethods } from '../../data/payment-methods.js';
import { formatDateInputInTimezone } from '../../core/time.js';
import { parseJsonObject } from '../utils.js';

const pageSize = 20;
const validDate = value => /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
const fail = message => Response.json({ message }, { status: 400 });

export async function handleFixerTest(request, config) {
  const parsed = await parseJsonObject(request);
  if (!parsed.ok) return fail('请求无效');
  const key = String(parsed.data.key || '').trim() || config.FIXER_API_KEY;
  if (!key) return fail('请先输入 Fixer API Key');
  try {
    // 用已结束的日期验证历史行情权限，避免当前时区比 UTC 快一天。
    const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const quote = await fetchQuote(key, day);
    const code = localCurrency({ LOCAL_CURRENCY: parsed.data.currency || config.LOCAL_CURRENCY });
    if (!quote.rates[code]) return fail('Fixer 未提供所选本币汇率');
    return Response.json({ success: true, date: day });
  } catch (error) {
    return fail(error.message);
  }
}

export async function handleBackfill(env, config) {
  if (!config.FIXER_API_KEY) return fail('请在系统配置中保存 Fixer API Key');
  return Response.json(await fillMissing(env, config, await listAll(env)));
}

function fundingId(method, methods) {
  if (method?.type === 'appstore') method = methods.get(method.fundingMethodId);
  if (['alipay', 'paypal', 'wechat'].includes(method?.type)) method = methods.get(method.fundingMethodId);
  return method?.type === 'card' ? method.id : null;
}

export async function handleBills(url, env, config) {
  const params = url.searchParams;
  const tz = config.TIMEZONE || 'Asia/Shanghai';
  const today = formatDateInputInTimezone(new Date(), tz);
  const year = today.slice(0, 4);
  const all = params.get('all') === '1';
  const from = all ? '0001-01-01' : params.get('from') || year + '-01-01';
  const to = all ? today : params.get('to') || year + '-12-31';
  const month = params.get('month');
  const offset = Number(params.get('offset') || 0);
  const channel = params.get('channel');
  const selected = params.get('method');
  const include = params.get('includeCard') === '1';
  if (!validDate(from) || !validDate(to) || from > to || !Number.isSafeInteger(offset) || offset < 0 ||
      (month && !validDate(month + '-01'))) return fail('请选择有效的日期范围');

  const [subscriptions, saved] = await Promise.all([listAll(env), listPaymentMethods(env)]);
  const methods = new Map(saved.map(m => [m.id, m]));
  const currency = localCurrency(config);
  const subs = new Set();
  const groups = new Map();
  const points = new Map();
  const daily = from.slice(0, 7) === to.slice(0, 7);
  let cents = 0, count = 0, pending = 0, earliest = today;
  for (const sub of subscriptions) {
    for (const p of sub.paymentHistory || []) {
      if (!p || !(Number(p.amount) > 0) || !Number.isFinite(Number(p.amount))) continue;
      const date = paymentDay(p, tz);
      if (!date || date > today) continue;
      if (date < earliest) earliest = date;
      const key = date.slice(0, 7);
      if (date < from || date > to || (month && month !== key)) continue;
      const id = p.paymentMethodId === undefined ? sub.paymentMethodId : p.paymentMethodId;
      const method = methods.get(id);
      const paymentChannel = p.paymentChannel || method?.type || 'none';
      const card = p.fundingCardId === undefined ? fundingId(method, methods) : p.fundingCardId;
      const viaCard = include && methods.get(selected)?.type === 'card' && card === selected;
      if (channel && channel !== paymentChannel && !(channel === 'card' && viaCard)) continue;
      if (selected) {
        const match = methods.get(selected)?.type === 'card'
          ? card === selected && (include || id === selected) : id === selected;
        if (!match) continue;
      }
      const local = conversion(p, currency, sub.currency);
      const money = local ? Math.round(local.amount * 100) : 0;
      cents += money;
      count++;
      if (!local) pending++;
      subs.add(sub.id);
      if (!groups.has(key)) groups.set(key, { month:key, cents:0, pending:0, rows:[] });
      const group = groups.get(key);
      group.cents += money;
      if (!local) group.pending++;
      const period = daily ? date : key;
      points.set(period, (points.get(period) || 0) + money);
      group.rows.push({
        date, id:p.id, name:sub.name, ...(sub.customIcon ? { iconId:sub.id } : {}), type:p.type, method:id || null, card, paymentChannel,
        amount:Number(p.amount), currency:p.currency || sub.currency || 'CNY', local
      });
    }
  }
  const months = [...groups.keys()].sort().reverse();
  const group = groups.get(month || months[0]);
  const rows = (group?.rows || []).sort((a,b) => b.date.localeCompare(a.date) ||
    String(b.id).localeCompare(String(a.id))).slice(offset, offset + pageSize);
  const next = offset + rows.length < group?.rows.length ? offset + rows.length : null;
  // 同一订阅在一页有多笔付款时只返回一次图标。
  const iconIds = new Set(rows.map(row => row.iconId).filter(Boolean));
  const page = { rows, next };
  if (iconIds.size) {
    page.icons = Object.fromEntries(subscriptions.filter(s => iconIds.has(s.id)).map(s => [s.id, s.customIcon]));
  }
  if (month) return Response.json(page);
  return Response.json({
    today, from: all ? earliest : from, to, earliest, currency, daily, configured: !!config.FIXER_API_KEY, count, pending,
    total: cents / 100, subscriptions: subs.size, points: [...points].map(([date,n]) => [date,n / 100]),
    months: months.map(key => {
      const m = groups.get(key);
      return { month:key, total:m.cents/100, count:m.rows.length, pending:m.pending };
    }), page
  });
}
