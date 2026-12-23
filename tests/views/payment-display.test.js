import { describe, expect, it } from 'vitest';
import source from '../../public/js/lib/payment-display.js?raw';
import { adminPage, paymentMethodsPage } from '../../src/views/pages.js';
import { formatDateInputInTimezone } from '../../src/core/time.js';

const browser = {};
new Function('window', source)(browser);
const { typeIcon, cardNetworks, badges, optionLabel, shortLabel } = browser.PaymentDisplay;
const card = { type: 'card', id: 'bank', bank: '测试银行', last4: '0029', networks: ['visa', 'unionpay'] };
const wallet = { type: 'alipay', id: 'wallet', fundingMethodId: 'bank' };
const store = { type: 'appstore', region: 'US', id: 'store', fundingMethodId: 'wallet' };
const methods = new Map([card, wallet, store].map(m => [m.id, m]));

describe('银行卡筛选与分币种支出', () => {
  const { matchesPayment, cardTotals } = browser.PaymentDisplay;
  const map = new Map(methods)
    .set('second', { ...card, id: 'second' })
    .set('other', { id: 'other', type: 'wechat', fundingMethodId: 'second' })
    .set('unbound', { id: 'unbound', type: 'paypal' });
  const day = timestamp => formatDateInputInTimezone(timestamp, 'Asia/Shanghai');

  it('银行卡默认仅直付，其他支付方式始终按直接关联筛选', () => {
    const ids = ['bank', 'second', 'other', 'wallet', 'store', 'unbound', undefined];
    const filter = (id, include) => ids.filter(paymentMethodId => matchesPayment({ paymentMethodId }, id, map, include));
    expect(filter('bank')).toEqual(['bank']);
    expect(filter('bank', true)).toEqual(['bank', 'wallet', 'store']);
    expect(filter('second', true)).toEqual(['second', 'other']);
    expect(filter('wallet', true)).toEqual(['wallet']);
    expect(filter('none', true)).toEqual([undefined]);
    expect(filter('', true)).toEqual(ids);
  });

  it.each(['alipay', 'wechat', 'paypal'])('%s 及 App Store 逐级解析到卡，未设置卡组织也可匹配', type => {
    const routes = new Map(map).set('wallet', { ...wallet, type }).set('bank', { ...card, networks: [] })
      .set('directStore', { ...store, id: 'directStore', fundingMethodId: 'bank' });
    const subs = ['bank', 'wallet', 'store', 'directStore', 'other', 'unbound'].map(paymentMethodId => ({
      paymentMethodId, paymentHistory: [{ date: '2026-12-01', amount: 0.1, currency: 'USD' }]
    }));
    expect(subs.filter(sub => matchesPayment(sub, 'bank', routes, true))).toHaveLength(4);
    expect(cardTotals(subs, routes, 'bank', '2026-12-01', '2026-12-01', day)).toEqual(['USD 0.40']);
  });

  it('按系统时区覆盖首尾两天，每笔只算一次，旧记录使用当前绑定，换绑与解绑不改写快照', () => {
    const subs = [
      { paymentMethodId: 'bank', paymentHistory: [
        { date: '2026-11-29T15:59:59Z', amount: 120 },
        { date: '2026-11-29T16:00:00Z', amount: 10 },
        { date: '2026-12-01T15:59:59Z', amount: 2.2, currency: 'USD' },
        { date: '2026-12-01T16:00:00Z', amount: 400 },
        { date: '2026-12-01', amount: 30, fundingCardId: null }
      ] },
      { paymentMethodId: 'store', currency: 'USD', paymentHistory: [
        { date: '2026-12-01', amount: 3.1 },
        { date: '2026-12-01', amount: 40, fundingCardId: 'second' }
      ] },
      { paymentMethodId: 'other', paymentHistory: [{ date: '2026-11-30', amount: 0.05, fundingCardId: 'bank' }] },
      { paymentHistory: [{ date: '2026-12-01', amount: 2, fundingCardId: 'bank' }] },
      { paymentMethodId: 'bank', amount: 45 }
    ];
    const totals = id => cardTotals(subs, map, id, '2026-11-30', '2026-12-01', day);
    expect(totals('bank')).toEqual(['CNY 12.05', 'USD 5.30']);
    expect(totals('second')).toEqual(['USD 40.00']);
  });

  it('订阅类型包含新增的四个选项，落地卡默认不勾选', () => {
    const options = adminPage.match(/const TYPE_OPTIONS = \[([^\]]+)\]/)[1];
    for (const type of ['社媒平台', 'AI', '地址服务', '通信套餐', '流媒体']) expect(options).toContain('"' + type + '"');
    expect(adminPage.match(/<input[^>]*id="includeFundingCard"[^>]*>/)[0]).not.toContain(' checked');
  });
});

describe('支付类型图标和卡组织尾标', () => {
  it.each([
    ['card', 'fa-credit-card'], ['alipay', 'fa-alipay'], ['wechat', 'fa-weixin'],
    ['paypal', 'fa-paypal'], ['appstore', 'fa-apple']
  ])('%s 的左侧图标只由支付类型决定', (type, icon) => {
    expect(typeIcon(type)).toContain(icon);
    expect(typeIcon(type)).not.toContain('<img');
  });

  it('四种卡组织可独立勾选，管理页及订阅列表均保留类型图标并后置尾标', () => {
    for (const html of [adminPage, paymentMethodsPage]) {
      expect(html.match(/type="checkbox" name="network"/g)).toHaveLength(4);
      expect(html).not.toContain('type="radio" name="network"');
      expect(html).toContain('src="/js/lib/payment-display.js?v=2"');
      expect(html).toContain('PaymentMethods.badges(');
      expect(html).toContain('PaymentMethods.typeIcon(');
    }
    expect(adminPage).toMatch(/PaymentMethods\.typeIcon\(method\.type\)[\s\S]+?PaymentMethods\.label\(method, true\)[\s\S]+?PaymentMethods\.badges\(method, paymentMethods\)/);
  });

  it('状态胶囊保持单行，支付名称和卡组织可分行，不按尾标强制撑宽金额列', () => {
    expect(adminPage).toMatch(/td\[data-label="状态"\] \.rounded-full\s*\{[^}]*display:\s*inline-flex;[^}]*white-space:\s*nowrap/);
    expect(adminPage).not.toContain('td[data-label="金额"]:has(.payment-networks)');
    expect(adminPage).toMatch(/class="payment-details"[^;]*PaymentMethods\.label\(method, true\)[^;]*PaymentMethods\.badges/);
    expect(adminPage).toMatch(/\.payment-details\s*\{[^}]*flex-wrap:\s*wrap/);
    for (const html of [adminPage, paymentMethodsPage]) {
      expect(html).toMatch(/\.payment-networks\s*\{[^}]*flex:\s*none/);
    }
  });

  it('银行卡、钱包、直接或间接绑定的 Apple 均显示全部卡组织', () => {
    for (const item of [card, wallet, { ...wallet, type: 'wechat' }, store, { ...store, fundingMethodId: 'bank' }]) {
      expect(cardNetworks(item, methods)).toEqual(['visa', 'unionpay']);
      expect(badges(item, methods)).toContain('/logos/cards/visa.svg');
      expect(badges(item, methods)).toContain('/logos/cards/unionpay.svg');
    }
    expect(shortLabel(store)).toBe('美区');
    expect(shortLabel(card)).toContain('0029');
    expect(optionLabel(store, methods)).toContain('VISA / 银联');
  });

  it('PayPal 和经 PayPal 支付的 App Store 继承绑卡尾标，解绑后同步清除', () => {
    const paypal = { ...wallet, type: 'paypal' };
    const map = new Map(methods).set('wallet', paypal);
    expect(optionLabel(paypal, map)).toBe('PayPal · VISA / 银联');
    expect(badges(paypal, map)).toBe(badges(card, map));
    expect(cardNetworks(store, map)).toEqual(['visa', 'unionpay']);
    map.set('wallet', { type: 'paypal', id: 'wallet' });
    expect(badges(store, map)).toBe('');
  });

  it('换绑旧卡、解除绑定、空卡组织和无效引用都会实时更新，无循环', () => {
    const map = new Map(methods);
    map.set('bank', { type: 'card', network: 'amex' });
    expect(cardNetworks(store, map)).toEqual(['amex']);
    map.set('bank', { type: 'card', networks: [], network: 'amex' });
    expect(badges(store, map)).toBe('');
    map.set('wallet', { ...wallet, fundingMethodId: 'store' });
    expect(badges(store, map)).toBe('');
    map.delete('wallet');
    expect(badges(store, map)).toBe('');
    expect(badges({ type: 'paypal' }, map)).toBe('');
  });

  it('卡组织尾标使用三个独立图形与单行 AMEX 字标，均带无障碍名称', () => {
    const marks = badges({ ...card, networks: ['visa', 'unionpay', 'mastercard', 'amex'] });
    expect(marks.match(/class="network-badge /g)).toHaveLength(4);
    expect(marks.match(/role="img" aria-label=/g)).toHaveLength(4);
    expect(marks.match(/<img /g)).toHaveLength(3);
    expect(marks).toContain('/logos/cards/mastercard.svg');
    expect(marks).toContain('>AMEX</span>');
    expect(marks).not.toContain('amex.svg');
    expect(marks).not.toContain('>Mastercard<');
  });

  it('仅渲染已知的卡组织图片，银行卡、地区与账号不注入图标 HTML', () => {
    const malicious = { ...card, networks: ['visa', 'visa', 'toString', '../bad', 'x" onerror="1'] };
    expect(cardNetworks(malicious)).toEqual(['visa']);
    expect(badges(malicious)).not.toContain('onerror');
    expect(typeIcon('toString')).toBe('');
  });
});
