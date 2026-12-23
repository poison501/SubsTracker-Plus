import { putKVJson } from './kv.js';

const KEY = 'payment_methods';

export async function listPaymentMethods(env) {
  // 读取失败时中止写入，避免误用空列表覆盖已有支付方式。
  const raw = await env.SUBSCRIPTIONS_KV.get(KEY);
  return raw === null ? [] : JSON.parse(raw);
}

export function savePaymentMethods(env, methods) {
  return putKVJson(env, KEY, methods);
}

function optionalText(value, max, label) {
  if (value == null) return '';
  if (typeof value !== 'string' || value.trim().length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error(label + '格式无效');
  }
  return value.trim();
}

const networks = ['visa', 'unionpay', 'mastercard', 'amex'];
const wallets = ['paypal', 'alipay', 'wechat'];

// 每次请求或定时任务共用一次索引。只记录扣款卡 ID，避免换绑改变历史金额。
// null 表示支付方式不存在，{ fundingCardId: null } 表示当时没有绑定银行卡。
export async function getPaymentSource(env, id, cache = {}) {
  if (id == null) return { fundingCardId: null };
  cache.index ??= listPaymentMethods(env).then(items => new Map(items.map(item => [item.id, item])));
  const methods = await cache.index;
  let method = methods.get(id);
  if (!method) return null;
  const paymentChannel = method.type;
  if (method.type === 'appstore') method = methods.get(method.fundingMethodId);
  if (wallets.includes(method?.type)) method = methods.get(method.fundingMethodId);
  return { paymentChannel, fundingCardId: method?.type === 'card' ? method.id : null };
}

// 旧备份中的单值 network 原样往返。新表单使用 networks，空数组表示清除。
function normalizeNetworks(input) {
  if (input.networks === undefined) {
    const network = optionalText(input.network, 20, '卡组织').toLowerCase();
    if (network && !networks.includes(network)) throw new Error('请选择有效的卡组织');
    return network ? { network } : {};
  }
  if (!Array.isArray(input.networks) || input.networks.length > networks.length) {
    throw new Error('卡组织列表无效');
  }
  const selected = input.networks.map(value => optionalText(value, 20, '卡组织').toLowerCase());
  if (selected.some(name => !networks.includes(name))) throw new Error('请选择有效的卡组织');
  return { networks: [...new Set(selected)] };
}

// API 与备份恢复共用白名单。新字段可选，旧数据保持原样。
export function normalizePaymentMethod(input, id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) {
    throw new Error('支付方式编号无效');
  }
  const type = input?.type;
  const fundingMethodId = optionalText(input.fundingMethodId, 36, '绑定的支付方式');
  if (fundingMethodId && type !== 'appstore' && !wallets.includes(type)) {
    throw new Error('此支付类型不支持绑定付款来源');
  }
  if (type === 'card') {
    const bank = optionalText(input.bank, 50, '所属银行');
    if (!bank || bank.length > 50 || !/[\p{L}]/u.test(bank) ||
        bank.normalize('NFKC').replace(/\D/g, '').length > 4) {
      throw new Error('请输入所属银行名称，请勿填写卡号');
    }
    if (typeof input.last4 !== 'string' || !/^[0-9]{4}$/.test(input.last4)) {
      throw new Error('卡号尾号须为 4 位数字');
    }
    if (typeof input.expiry !== 'string' || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(input.expiry)) {
      throw new Error('请选择有效的到期年月');
    }
    const cardName = optionalText(input.cardName, 50, '卡片名称');
    if (/\d{12}/.test(cardName.normalize('NFKC').replace(/\D/g, ''))) {
      throw new Error('卡片名称不能包含完整卡号');
    }
    return { id, type, bank, last4: input.last4, expiry: input.expiry,
      ...(cardName && { cardName }), ...normalizeNetworks(input) };
  }
  const account = optionalText(input.account, 160, '账号');
  const item = { id, type, ...(account && { account }), ...(fundingMethodId && { fundingMethodId }) };
  if (type === 'appstore') {
    if (!['CN', 'US', 'HK'].includes(input.region)) throw new Error('请选择 App Store 地区');
    return { ...item, region: input.region };
  }
  if (wallets.includes(type)) {
    const region = optionalText(input.region, 48, '地区');
    return { ...item, ...(region && { region }) };
  }
  throw new Error('不支持的支付方式');
}

// 引用方向固定为 App Store → 钱包 → 卡，App Store 也可以直接绑卡。
export function validateFundingLinks(methods) {
  const types = new Map(methods.map(m => [m.id, m.type]));
  for (const method of methods) {
    if (!method.fundingMethodId) continue;
    const source = types.get(method.fundingMethodId);
    if (method.type === 'appstore' && (source === 'card' || wallets.includes(source))) continue;
    if (wallets.includes(method.type) && source === 'card') continue;
    throw new Error('绑定关系无效。PayPal、支付宝和微信支付只能绑定银行卡，App Store 可绑定银行卡或钱包');
  }
}

export function isDuplicate(methods, item) {
  return methods.some(other => other.id !== item.id && other.type === item.type &&
    other.region?.toLowerCase() === item.region?.toLowerCase() && other.last4 === item.last4 &&
    other.account?.toLowerCase() === item.account?.toLowerCase() &&
    other.bank?.toLowerCase() === item.bank?.toLowerCase());
}

export function restorePaymentMethods(current, incoming, replace) {
  if (!Array.isArray(incoming)) throw new Error('支付方式列表无效');
  const methods = new Map(replace ? [] : current.map(m => [m.id, m]));
  const seen = new Set();
  for (const raw of incoming) {
    const item = normalizePaymentMethod(raw, raw?.id);
    if (seen.has(item.id)) throw new Error('支付方式编号重复');
    seen.add(item.id);
    methods.set(item.id, item);
  }
  const result = [...methods.values()];
  if (result.some(item => isDuplicate(result, item))) throw new Error('存在重复的支付方式');
  validateFundingLinks(result);
  return result;
}
