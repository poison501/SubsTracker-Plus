import { categoryTokens } from '../../core/categories.js';
import { listPaymentMethods } from '../../data/payment-methods.js';

export function isFeishuWebhook(url) {
  try {
    const target = new URL(url);
    return target.origin === 'https://open.feishu.cn' &&
      target.pathname.startsWith('/open-apis/bot/v2/hook/');
  } catch {
    return false;
  }
}

// 只标记分类中的完整标签。分类是用户的标记，与系统是否自动续期相互独立。
export function feishuTag(tag) {
  if (tag === '自动') return '自动🟢';
  if (tag === '手动') return '手动🔴';
  return tag;
}

export function feishuCategory(category) {
  return categoryTokens(category).map(feishuTag).join(', ') || '未分类';
}

const regions = { CN: '国区', US: '美区', HK: '港区' };
const wallets = { paypal: 'PayPal', wechat: '微信支付', alipay: '支付宝' };

// 群消息只使用明确列出的字段，不发送账号、卡片名称、有效期及 App Store 扣款来源。
function paymentLabel(item) {
  if (item.type === 'card') return item.bank + '（尾号 ' + item.last4 + '）';
  if (item.type === 'appstore') return 'Apple App Store（' + regions[item.region] + '）';
  return wallets[item.type];
}

// 每批提醒最多读一次支付方式。即使读取失败也要发出到期提醒。
export async function feishuPaymentLine(env, config, subscriptions) {
  if (!config.ENABLED_NOTIFIERS?.includes('webhook') || !isFeishuWebhook(config.WEBHOOK_URL)) {
    return null;
  }
  const ids = new Set(subscriptions.map(s => s.paymentMethodId).filter(Boolean));
  const labels = new Map();
  if (ids.size) {
    try {
      for (const item of await listPaymentMethods(env)) {
        if (ids.has(item.id)) labels.set(item.id, paymentLabel(item));
      }
    } catch {
      console.warn('[飞书] 支付方式暂不可用，继续发送到期提醒');
    }
  }
  return sub => '\n支付方式: ' + (sub.paymentMethodId ? labels.get(sub.paymentMethodId) || '暂不可用' : '未设置');
}
