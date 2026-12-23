import { describe, expect, it } from 'vitest';
import privacy from '../../public/js/lib/privacy.js?raw';
import payments from '../../public/js/lib/payment-display.js?raw';
import { adminPage, billsPage, paymentMethodsPage } from '../../src/views/pages.js';

function page(preferences = new Map()) {
  const nodes = [];
  const button = Object.assign(new EventTarget(), {
    firstElementChild: {},
    setAttribute(key, value) { this[key] = value; }
  });
  const root = Object.assign(new EventTarget(), {
    sessionStorage: {
      getItem: key => preferences.get(key),
      setItem: (key, value) => preferences.set(key, value)
    }
  });
  new Function('window', 'document', privacy)(root, {
    getElementById: () => button,
    querySelectorAll: () => nodes
  });
  new Function('window', payments)(root);
  const render = value => {
    const node = { setAttribute() {} };
    nodes.push(node);
    root.Privacy.bind(node, () => { node.content = root.Privacy.text(value); });
    return node;
  };
  return { button, render, display: root.PaymentDisplay, toggle: () => button.dispatchEvent(new Event('click')) };
}

describe('敏感信息显示', () => {
  it('在三个页面各提供一个开关，页面在渲染明细前加载隐私偏好', () => {
    for (const html of [adminPage, billsPage, paymentMethodsPage]) {
      expect(html.match(/id="privacyToggle"/g)).toHaveLength(1);
      expect(html.indexOf('/js/lib/privacy.js')).toBeGreaterThan(0);
      expect(html.indexOf('/js/lib/privacy.js')).toBeLessThan(html.indexOf('/js/lib/payment-display.js'));
    }
  });

  it('默认显示，切换时旧行和新行均固定四个星号，跨页面保留且可还原', () => {
    const preferences = new Map();
    const { render, toggle, button } = page(preferences);
    const row = render('¥1.00');
    expect(row.content).toBe('¥1.00');
    expect(button['aria-pressed']).toBe('false');
    toggle();
    const lazy = render('¥123,456.78');
    expect([row.content, lazy.content]).toEqual(['****', '****']);
    expect(button['aria-label']).toBe('显示敏感信息');
    expect(page(preferences).render('¥20.00').content).toBe('****');
    expect(page().render('¥20.00').content).toBe('¥20.00');
    toggle();
    expect([row.content, lazy.content]).toEqual(['¥1.00', '¥123,456.78']);
  });

  it('筛选、关联卡和钱包账号一起遮挡，保留卡组织且不改变付款信息', () => {
    const { display, toggle } = page();
    const card = Object.freeze({ type: 'card', bank: '示例银行', last4: '0123', networks: ['visa'] });
    const wallet = Object.freeze({ type: 'paypal', account: 'demo@example.org', fundingMethodId: 'card' });
    const map = new Map([['card', card]]);
    toggle();
    expect(display.cardSuffix(card)).toBe('****');
    expect(display.shortLabel(card)).toBe('****');
    expect(display.optionLabel(card, map)).toBe('示例银行 **** · VISA');
    expect(display.optionLabel(wallet, map)).toBe('PayPal · **** · VISA');
    toggle();
    expect(display.label(card)).toContain('0123');
    expect(display.label(wallet)).toContain(wallet.account);
  });
});
