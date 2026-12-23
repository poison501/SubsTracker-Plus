// @ts-check
/**
 * Webhook 通知渠道
 *
 * 支持自定义请求方法、Header、消息模板（{{title}} / {{content}} / {{tags}} 等）。
 */
import { ok, fail, errorMessage, fetchWithTimeout, redactSecrets } from './channel.js';
import { categoryTokens } from '../../core/categories.js';
import { feishuTag, isFeishuWebhook } from './feishu.js';
import { formatLocalDate } from '../../core/time.js';

/**
 * 把 value 转成可嵌入 JSON 字符串的安全片段。
 *
 * @param {any} value
 */
function escapeForJsonString(value) {
  if (value === null || value === undefined) return '';
  return JSON.stringify(String(value)).slice(1, -1);
}

/**
 * @param {any} template
 * @param {Record<string,any>} data
 */
function applyTemplate(template, data) {
  const templateString = JSON.stringify(template);
  const replaced = templateString.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      return escapeForJsonString(data[key]);
    }
    return '';
  });
  return JSON.parse(replaced);
}

/**
 * 构造可供模板替换的变量集合。
 *
 * @param {import('./channel.js').ChannelPayload} payload
 * @param {any} config
 * @param {boolean} isFeishu
 */
function buildTemplateData(payload, config, isFeishu) {
  let tagsArray = Array.isArray(payload.metadata?.tags)
    ? payload.metadata.tags
        .filter((t) => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim())
    : [];
  // 单条测试的模板标签混合了分类和类型，定时汇总的标签则是订阅名。
  if (isFeishu && payload.metadata?.category) {
    const categories = new Set(categoryTokens(payload.metadata.category));
    tagsArray = tagsArray.map(tag => categories.has(tag) ? feishuTag(tag) : tag);
  }
  const tagsBlock = tagsArray.length ? tagsArray.map((t) => `- ${t}`).join('\n') : '';
  const tagsLine = tagsArray.length ? '标签：' + tagsArray.join('、') : '';
  const timestamp = formatLocalDate(new Date(), config?.TIMEZONE || 'UTC', 'datetime');
  const formattedMessage = [
    payload.title,
    payload.content,
    tagsLine,
    `发送时间：${timestamp}`
  ]
    .filter((s) => s && s.trim().length > 0)
    .join('\n\n');

  return {
    title: payload.title,
    content: payload.content,
    tags: tagsBlock,
    tagsLine,
    rawTags: tagsArray,
    timestamp,
    formattedMessage,
    message: formattedMessage,
    // 扩展字段，便于规则化模板
    daysRemaining: payload.metadata?.daysRemaining ?? '',
    ruleType: payload.metadata?.ruleType ?? '',
    ruleValue: payload.metadata?.ruleValue ?? ''
  };
}

/** @type {import('./channel.js').Channel} */
export const webhookChannel = {
  name: 'webhook',

  validateConfig(config) {
    const url = config && config.WEBHOOK_URL ? String(config.WEBHOOK_URL).trim() : '';
    if (!url) return { ok: false, error: '缺少 WEBHOOK_URL' };
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: 'WEBHOOK_URL 必须以 http:// 或 https:// 开头' };
      }
    } catch {
      return { ok: false, error: 'WEBHOOK_URL 不是合法 URL' };
    }
    return { ok: true };
  },

  async send(payload, config) {
    const v = webhookChannel.validateConfig(config);
    if (!v.ok) return fail('webhook', v.error || '配置无效');

    const targetUrl = String(config.WEBHOOK_URL).trim();
    const isFeishu = isFeishuWebhook(targetUrl);
    const method = String(config.WEBHOOK_METHOD || 'POST').trim().toUpperCase() || 'POST';
    if (isFeishu && method !== 'POST') {
      return fail('webhook', '飞书群机器人需要使用 POST 请求');
    }
    const isBodylessMethod = method === 'GET' || method === 'HEAD';

    /** @type {Record<string, string>} */
    const headers = isBodylessMethod ? {} : { 'Content-Type': 'application/json' };
    if (config.WEBHOOK_HEADERS) {
      try {
        const customHeaders = JSON.parse(config.WEBHOOK_HEADERS);
        if (customHeaders && typeof customHeaders === 'object' && !Array.isArray(customHeaders)) {
          for (const [k, val] of Object.entries(customHeaders)) {
            // 大小写不敏感覆盖 Content-Type，避免重复头
            if (k.toLowerCase() === 'content-type') {
              delete headers['Content-Type'];
            }
            headers[k] = String(val);
          }
        }
      } catch {
        console.warn('[Webhook] 自定义请求头格式错误，使用默认请求头');
      }
    }

    const data = buildTemplateData(payload, config, isFeishu);
    let requestBody;
    if (config.WEBHOOK_TEMPLATE) {
      try {
        const template = JSON.parse(config.WEBHOOK_TEMPLATE);
        requestBody = applyTemplate(template, data);
      } catch {
        if (isFeishu) return fail('webhook', '飞书消息模板不是有效的 JSON');
        console.warn('[Webhook] 消息模板格式错误，使用默认格式');
        requestBody = { ...data };
      }
    } else if (isFeishu) {
      requestBody = { msg_type: 'text', content: { text: data.formattedMessage } };
    } else {
      requestBody = { ...data };
    }

    /** @type {RequestInit} */
    const init = { method, headers };
    // 当前 Workers 兼容日期仅支持 manual 和 follow。禁止把机器人消息转发到重定向地址。
    if (isFeishu) init.redirect = 'manual';
    if (!isBodylessMethod) {
      init.body = JSON.stringify(requestBody);
    }

    try {
      const r = await fetchWithTimeout(targetUrl, init);
      if (isFeishu && r.status >= 300 && r.status < 400) {
        return fail('webhook', `飞书机器人返回重定向（HTTP ${r.status}），已停止发送`);
      }
      const text = await r.text().catch(() => '');
      if (!r.ok) return fail('webhook', `HTTP ${r.status}`, text);
      if (isFeishu) {
        // 飞书在 HTTP 200 中也会返回业务错误，旧版响应使用 StatusCode。
        let result;
        try {
          result = JSON.parse(text);
        } catch {
          return fail('webhook', '无法解析飞书机器人响应');
        }
        const code = result?.code ?? result?.StatusCode;
        if (code !== 0 && code !== '0') {
          const reason = redactSecrets(String(result?.msg || result?.StatusMessage || '未确认接收'), config);
          return fail('webhook', `飞书机器人返回错误（${Number.isInteger(code) ? code : '未知状态'}）${reason}`);
        }
      }
      return ok('webhook', text);
    } catch (err) {
      return fail('webhook', redactSecrets(errorMessage(err), config));
    }
  },

  async test(config) {
    return webhookChannel.send(
      { title: '订阅管理 - 测试通知', content: '这是一条 Webhook 测试通知。' },
      config
    );
  }
};

/** @deprecated 旧版兼容函数 */
export async function sendWebhookNotification(title, content, config, metadata = {}) {
  const r = await webhookChannel.send({ title, content, metadata }, config);
  if (!r.success) console.error('[Webhook]', r.error);
  return r.success;
}
