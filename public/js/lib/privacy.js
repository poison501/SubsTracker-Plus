// 只保存当前标签页的显示偏好。遮罩不写入表单值、账单或支付快照。
(function (root) {
  const key = 'hidePaymentDetails';
  const mask = '****';
  const toggle = document.getElementById('privacyToggle');
  const bound = new WeakMap();
  function read(fallback) {
    try { return root.sessionStorage.getItem(key) === '1'; } catch { return fallback; }
  }
  let hidden = read(false);

  function paintButton() {
    toggle.title = hidden ? '显示敏感信息' : '隐藏敏感信息';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.setAttribute('aria-pressed', String(hidden));
    toggle.firstElementChild.className = hidden ? 'far fa-eye-slash' : 'far fa-eye';
  }

  // 账单分批插入，按当前偏好渲染。切换时只更新仍在文档中的节点。
  function bind(node, paint) {
    node.setAttribute('data-private', '');
    bound.set(node, paint);
    paint();
  }

  function update(value) {
    if (value === hidden) return;
    hidden = value;
    paintButton();
    for (const node of document.querySelectorAll('[data-private]')) bound.get(node)?.();
    root.dispatchEvent(new Event('privacychange'));
  }

  // 编辑时仅在主动聚焦某个字段后显示它，失焦后恢复遮罩。
  function shield(input) {
    if (!input.parentElement.classList.contains('private-field')) {
      const wrapper = document.createElement('span');
      wrapper.className = 'private-field';
      input.before(wrapper);
      wrapper.append(input);
      const sync = () => wrapper.classList.toggle('masked', hidden && input.value !== '');
      input.addEventListener('input', sync);
      bind(wrapper, sync);
    }
    bound.get(input.parentElement)();
  }

  root.Privacy = { get hidden() { return hidden; }, mask, text: value => hidden ? mask : value, bind, shield };
  toggle.addEventListener('click', () => {
    try { root.sessionStorage.setItem(key, hidden ? '0' : '1'); } catch { /* 本页仍可切换 */ }
    update(!hidden);
  });
  root.addEventListener('pageshow', event => {
    if (event.persisted) update(read(hidden));
  });
  paintButton();
})(window);
