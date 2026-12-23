// 支付类型决定前面的图标。卡组织只从实际扣款的银行卡读取，避免换绑后留下旧标识。
(function (root) {
  const names = {
    card: '银行卡', paypal: 'PayPal', alipay: '支付宝', wechat: '微信支付', appstore: 'Apple App Store'
  };
  const icons = {
    card: 'fas fa-credit-card', paypal: 'fab fa-paypal', alipay: 'fab fa-alipay',
    wechat: 'fab fa-weixin', appstore: 'fab fa-apple'
  };
  const regions = { CN: '国区', US: '美区', HK: '港区' };
  const networks = { visa: 'VISA', unionpay: '银联', mastercard: 'Mastercard', amex: 'AMEX' };

  function isWallet(type) {
    return ['paypal', 'alipay', 'wechat'].includes(type);
  }

  function fundingCard(item, methods) {
    let card = item;
    if (card?.type === 'appstore') card = methods?.get(card.fundingMethodId);
    if (isWallet(card?.type)) card = methods?.get(card.fundingMethodId);
    return card?.type === 'card' ? card : null;
  }

  function matchesPayment(sub, selectedId, methods, includeFundingCard = false) {
    if (!selectedId || (sub.paymentMethodId || 'none') === selectedId) return true;
    return includeFundingCard && methods.get(selectedId)?.type === 'card' &&
      fundingCard(methods.get(sub.paymentMethodId), methods)?.id === selectedId;
  }

  // 基于全量支付记录统计，独立于列表筛选。仅旧记录缺少快照，按当前绑定推算。
  function cardTotals(subscriptions, methods, cardId, start, end, formatDate) {
    const totals = new Map();
    for (const sub of subscriptions) {
      if (!Array.isArray(sub.paymentHistory)) continue;
      const fallback = fundingCard(methods.get(sub.paymentMethodId), methods)?.id;
      for (const payment of sub.paymentHistory) {
        if (!payment?.date || payment.amount == null) continue;
        const id = payment.fundingCardId === undefined ? fallback : payment.fundingCardId;
        if (id !== cardId) continue;
        const date = /^\d{4}-\d{2}-\d{2}$/.test(payment.date) ? payment.date : formatDate(payment.date);
        if (!date || date < start || date > end) continue;
        const cents = Math.round(Number(payment.amount) * 100);
        if (!Number.isSafeInteger(cents)) continue;
        const currency = String(payment.currency || sub.currency || 'CNY').toUpperCase();
        totals.set(currency, (totals.get(currency) || 0) + cents);
      }
    }
    return Array.from(totals, ([currency, cents]) => currency + ' ' + (cents / 100).toFixed(2)).sort();
  }

  function cardNetworks(item, methods) {
    const card = fundingCard(item, methods);
    if (!card) return [];
    const values = Array.isArray(card.networks) ? card.networks : [card.network];
    return [...new Set(values)].filter(key => typeof key === 'string' && Object.hasOwn(networks, key));
  }

  const privateText = value => root.Privacy?.hidden ? root.Privacy.mask : value;
  function cardSuffix(item) {
    return root.Privacy?.hidden ? root.Privacy.mask : '•• ' + item.last4;
  }

  function label(item, compact = false) {
    if (item.type === 'card') {
      return [item.bank, item.cardName].filter(Boolean).join(' · ') + ' ' + cardSuffix(item);
    }
    const store = item.type === 'appstore';
    const name = store && compact ? 'App Store' : names[item.type];
    return [name, store ? regions[item.region] : item.region, !compact && item.account && privateText(item.account)].filter(Boolean).join(' · ');
  }

  function shortLabel(item) {
    if (item.type === 'card') return cardSuffix(item);
    if (item.type === 'appstore') return regions[item.region];
    return item.region || (item.account && privateText(item.account)) || names[item.type];
  }

  function optionLabel(item, methods) {
    const suffix = cardNetworks(item, methods).map(key => networks[key]).join(' / ');
    return [label(item), suffix].filter(Boolean).join(' · ');
  }

  // HTML 片段只包含固定枚举。账号、银行等输入由调用方作为文本插入。
  function typeIcon(type) {
    if (typeof type !== 'string' || !Object.hasOwn(icons, type)) return '';
    return '<span class="payment-type-icon payment-' + type + '" role="img" aria-label="' +
      names[type] + '"><i aria-hidden="true" class="' + icons[type] + '"></i></span>';
  }

  // 卡组织仅使用图形或单行字标，列表和多选项复用同一套标识。
  function badge(key) {
    if (typeof key !== 'string' || !Object.hasOwn(networks, key)) return '';
    const name = key === 'amex' ? '美国运通 AMEX' : networks[key];
    const mark = key === 'amex' ? 'AMEX' : '<img alt="" src="/logos/cards/' + key + '.svg">';
    return '<span class="network-badge network-' + key + '" role="img" aria-label="' + name +
      '" title="' + name + '">' + mark + '</span>';
  }

  function badges(item, methods) {
    const keys = cardNetworks(item, methods);
    return keys.length ? '<span class="payment-networks">' + keys.map(badge).join('') + '</span>' : '';
  }

  root.PaymentDisplay = { names, isWallet, cardNetworks, cardSuffix, label, shortLabel, optionLabel, typeIcon, badge, badges,
    matchesPayment, cardTotals };
})(window);
