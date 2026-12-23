(function (root) {
  const { names, isWallet, label, shortLabel, cardNetworks, optionLabel, typeIcon, badges } = root.PaymentDisplay;
  const endpoint = '/api/payment-methods';
  const byId = id => document.getElementById(id);
  const dialog = byId('methodDialog');
  const form = byId('methodForm');
  const type = byId('methodType');
  const error = byId('methodError');
  const save = byId('saveMethod');
  const funding = byId('fundingMethodId');
  const choices = Array.from(form.querySelectorAll('input[name="network"]'));
  for (const choice of choices) {
    choice.nextElementSibling.innerHTML = root.PaymentDisplay.badge(choice.value);
  }
  let editing, methods, onSaved;

  // 保留原生下拉框的键盘和触摸交互，选定后用图标和尾标显示当前项。
  function decorateSelect(select, getItem, getMethods) {
    const wrapper = document.createElement('div');
    wrapper.className = 'payment-choice';
    if (select.classList.contains('mt-1')) wrapper.classList.add('mt-1');
    const preview = document.createElement('span');
    preview.className = 'payment-preview';
    preview.setAttribute('aria-hidden', 'true');
    select.before(wrapper);
    wrapper.append(select, preview);
    function refresh() {
      const item = getItem(select.value);
      wrapper.classList.toggle('has-preview', !!item);
      preview.replaceChildren();
      if (!item) {
        select.removeAttribute('title');
        return;
      }
      const map = getMethods?.();
      const typeOnly = select === type;
      select.title = typeOnly ? names[item.type] : optionLabel(item, map);
      preview.innerHTML = typeIcon(item.type) +
        '<span class="truncate payment-full"></span><span class="truncate payment-short"></span>' +
        (typeOnly ? '' : badges(item, map)) + '<i class="fas fa-chevron-down"></i>';
      preview.querySelector('.payment-full').textContent = typeOnly ? names[item.type] : label(item);
      preview.querySelector('.payment-short').textContent = typeOnly ? names[item.type] : shortLabel(item);
    }
    if (select !== type) select.addEventListener('change', refresh);
    return refresh;
  }

  const refreshType = decorateSelect(type, value => ({ type: value }));
  const refreshFunding = decorateSelect(funding, id => methods?.get(id), () => methods);

  function showFields() {
    const card = type.value === 'card';
    const store = type.value === 'appstore';
    const walletWithCard = isWallet(type.value);
    byId('cardFields').hidden = byId('cardFields').disabled = !card;
    byId('storeFields').hidden = byId('storeFields').disabled = !store;
    byId('accountFields').hidden = byId('methodAccount').disabled = card;
    byId('accountLabel').textContent = card ? '' : names[type.value] + ' 账号';
    byId('walletFields').hidden = byId('walletRegion').disabled = card || store;
    byId('fundingFields').hidden = funding.disabled = !(walletWithCard || store);
    byId('fundingLabel').textContent = store ? '绑定支付方式' : '绑定银行卡';
    funding.options.length = 1;
    if (!funding.disabled) {
      for (const source of methods.values()) {
        if (source.id === editing?.id || source.type === 'appstore') continue;
        if (walletWithCard && source.type !== 'card') continue;
        funding.add(new Option(optionLabel(source, methods), source.id));
      }
    }
    const id = type.value === editing?.type && editing.fundingMethodId;
    if (id && !methods.has(id)) funding.add(new Option('原支付方式暂不可用', id));
    funding.value = id || '';
    refreshType();
    refreshFunding();
    error.hidden = true;
  }

  function refreshClear() {
    byId('clearNetwork').hidden = !choices.some(choice => choice.checked);
  }

  function open(item, allMethods, callback) {
    editing = item;
    methods = allMethods;
    onSaved = callback;
    form.reset();
    byId('methodTitle').textContent = item ? '编辑支付方式' : '添加支付方式';
    type.value = item?.type || 'card';
    byId('methodBank').value = item?.bank || '';
    byId('methodCardName').value = item?.cardName || '';
    const selected = cardNetworks(item);
    for (const choice of choices) choice.checked = selected.includes(choice.value);
    refreshClear();
    byId('methodLast4').value = item?.last4 || '';
    byId('methodExpiry').value = item?.expiry || '';
    byId('methodAccount').value = item?.account || '';
    byId('methodRegion').value = item?.type === 'appstore' ? item.region : 'CN';
    byId('walletRegion').value = item?.type === 'appstore' ? '' : item?.region || '';
    showFields();
    for (const id of ['methodLast4', 'methodAccount', 'methodExpiry']) root.Privacy.shield(byId(id));
    dialog.showModal();
    dialog.scrollTop = 0;
  }

  byId('networkOptions').addEventListener('change', refreshClear);
  byId('clearNetwork').onclick = () => {
    for (const choice of choices) choice.checked = false;
    refreshClear();
  };
  type.addEventListener('change', () => {
    const original = editing?.type === type.value ? editing : null;
    byId('methodAccount').value = original?.account || '';
    byId('walletRegion').value = original?.type === 'appstore' ? '' : original?.region || '';
    showFields();
    root.Privacy.shield(byId('methodAccount'));
  });
  byId('cancelMethod').onclick = byId('closeMethod').onclick = () => {
    if (!save.disabled) dialog.close();
  };
  dialog.addEventListener('cancel', e => { if (save.disabled) e.preventDefault(); });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (save.disabled) return;
    const body = { type: type.value };
    if (body.type === 'card') {
      body.bank = byId('methodBank').value.trim();
      body.cardName = byId('methodCardName').value.trim();
      body.networks = choices.filter(choice => choice.checked).map(choice => choice.value);
      body.last4 = byId('methodLast4').value;
      body.expiry = byId('methodExpiry').value;
    } else {
      body.account = byId('methodAccount').value.trim();
      body.region = body.type === 'appstore' ? byId('methodRegion').value : byId('walletRegion').value.trim();
      if (!funding.disabled) body.fundingMethodId = funding.value;
    }
    save.disabled = true;
    error.hidden = true;
    try {
      const item = editing
        ? await ApiClient.put(endpoint + '/' + editing.id, body)
        : await ApiClient.post(endpoint, body);
      dialog.close();
      onSaved(item);
    } catch (err) {
      error.textContent = err.message || '保存失败';
      error.hidden = false;
    } finally {
      save.disabled = false;
    }
  });

  root.PaymentMethods = {
    ...root.PaymentDisplay, open,
    decorate: (select, map) => decorateSelect(select, id => map.get(id), () => map),
    list: () => ApiClient.get(endpoint),
    remove: id => ApiClient.delete(endpoint + '/' + id)
  };
})(window);
