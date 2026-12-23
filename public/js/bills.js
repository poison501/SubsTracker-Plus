(() => {
  const $ = id => document.getElementById(id);
  const element = (tag, css = '', text = '') => {
    const el = document.createElement(tag);
    el.className = css;
    el.textContent = text;
    return el;
  };
  const pad = n => String(n).padStart(2, '0');
  const symbols = { CNY:'¥', USD:'$', HKD:'HK$', TWD:'NT$', JPY:'JP¥', GBP:'£', EUR:'€', KRW:'₩', TRY:'₺' };
  const format = n => Number(n).toLocaleString('en-US', { minimumFractionDigits:2, maximumFractionDigits:2 });
  const money = (n, code) => (symbols[code] || code + ' ') + format(n);
  const methods = new Map();
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let mode = 'all', today, year, month, requestId = 0, lastTotal, lastCurrency, query = { all:1 };
  const observers = new Set();

  // 按小数点对齐。仅变动的位数依次滚动，旧数字淡出，新数字由模糊转清晰。
  function animateTotal(value, currency) {
    const total = $('total');
    const old = format(lastCurrency === currency ? lastTotal : 0);
    const next = format(value);
    const direction = lastTotal > value ? -1 : 1;
    const symbol = element('span', 'symbol', symbols[currency] || currency);
    total.replaceChildren(symbol);
    total.setAttribute('aria-label', currency + ' ' + next);
    symbol.setAttribute('aria-hidden', 'true');
    const length = Math.max(old.length, next.length);
    for (let position = length; position > 0; position--) {
      const a = old.at(-position) || '';
      const b = next.at(-position) || '';
      const cell = element('span', 'digit', b);
      cell.setAttribute('aria-hidden', 'true');
      total.append(cell);
      if (a === b || reduceMotion.matches || !cell.animate) continue;
      const delay = Math.min(120, (position - 1) * 18);
      const previous = element('span', '', a);
      const current = element('span', '', b);
      cell.replaceChildren(previous, current);
      const width = char => !char ? '0em' : /[.,]/.test(char) ? '.27em' : '.62em';
      const timing = { duration:530, delay, easing:'cubic-bezier(.2,.76,.24,1)', fill:'both' };
      cell.animate([{ width:width(a) }, { width:width(b) }], timing);
      previous.animate([
        { transform:'translateY(0)', opacity:1, filter:'blur(0)' },
        { transform:'translateY(' + (-110 * direction) + '%)', opacity:0, filter:'blur(5px)' }
      ], timing);
      current.animate([
        { transform:'translateY(' + (105 * direction) + '%)', opacity:0, filter:'blur(6px)' },
        { transform:'translateY(0)', opacity:1, filter:'blur(0)' }
      ], timing).onfinish = () => {
        cell.getAnimations().forEach(anim => anim.cancel());
        cell.textContent = b;
      };
    }
    lastTotal = value;
    lastCurrency = currency;
    total.style.fontSize = next.length > 10 ? 'clamp(18px, 5vw, 30px)' : '';
  }

  function drawChart(data) {
    const chart = $('chart');
    chart.replaceChildren();
    const daily = data.daily;
    const values = new Map(data.points);
    const dates = [];
    const first = new Date((daily ? data.from : data.from.slice(0,7) + '-01') + 'T00:00:00Z');
    const end = new Date(data.to + 'T00:00:00Z');
    const byYear = !daily && (end.getUTCFullYear() - first.getUTCFullYear()) * 12 + end.getUTCMonth() - first.getUTCMonth() > 35;
    if (byYear) {
      for (let y = first.getUTCFullYear(); y <= end.getUTCFullYear(); y++) dates.push(String(y));
      for (const [key, amount] of data.points) {
        const y = key.slice(0,4);
        values.set(y, (values.get(y) || 0) + amount);
      }
    } else {
      for (let d = first; d <= end; ) {
        dates.push(d.toISOString().slice(0, daily ? 10 : 7));
        if (daily) d.setUTCDate(d.getUTCDate() + 1);
        else d.setUTCMonth(d.getUTCMonth() + 1);
      }
    }
    const max = Math.max(0.01, ...values.values());
    const tip = element('div','barTip');
    tip.hidden = true;
    const step = Math.ceil(dates.length / (chart.clientWidth < 400 ? 7 : 12));
    dates.forEach((date, index) => {
      const amount = values.get(date) || 0;
      const bar = element('div','bar');
      const label = date + ' · ' + Privacy.text(money(amount, data.currency));
      bar.setAttribute('aria-label', label);
      bar.setAttribute('role','img');
      bar.tabIndex = amount ? 0 : -1;
      const line = element('i', amount ? '' : 'zero');
      line.style.height = 'max(' + (amount ? 4 : 2) + 'px, calc((100% - 36px) * ' + amount/max + '))';
      bar.append(line);
      if (!(index % step)) {
        const crossYear = data.from.slice(0,4) !== data.to.slice(0,4);
        const label = byYear ? date : crossYear ? date.slice(2).replace('-','/') : Number(date.slice(-2)) + (daily ? '日' : '月');
        bar.append(element('span','',label));
      }
      const show = () => {
        tip.hidden = false;
        tip.textContent = label;
        const x = bar.offsetLeft + (bar.clientWidth - tip.offsetWidth) / 2;
        tip.style.left = Math.max(0, Math.min(chart.clientWidth - tip.offsetWidth, x)) + 'px';
      };
      bar.onmouseenter = bar.onfocus = bar.onclick = show;
      bar.onmouseleave = bar.onblur = () => { tip.hidden = true; };
      chart.append(bar);
    });
    chart.append(tip);
  }

  function row(p, currency, customIcon) {
    const item = element('div','bill');
    const meta = element('div','bill-meta');
    const date = element('time','',Number(p.date.slice(5,7)) + '月' + Number(p.date.slice(-2)) + '日');
    date.dateTime = p.date;
    meta.append(date,element('span','caption',
      ({ initial:'首次付款', auto:'自动续订', manual:'手动续订' })[p.type] || '付款'));
    item.innerHTML = Platforms.logo(p.name, customIcon);
    const name = element('strong','bill-name',p.name);
    const info = element('div','payway');
    const method = methods.get(p.method);
    const channelName = Object.hasOwn(PaymentDisplay.names,p.paymentChannel) ? PaymentDisplay.names[p.paymentChannel] : '';
    const channel = element('span','bill-channel');
    channel.innerHTML = PaymentDisplay.typeIcon(p.paymentChannel);
    info.append(channel);
    const card = methods.get(p.card);
    const funding = element('span','bill-card');
    if (p.card && p.card !== p.method) info.append(funding);
    const sum = element('div','money');
    const methodName = element('span');
    channel.append(methodName);
    Privacy.bind(item, () => {
      methodName.textContent = method?.type === p.paymentChannel ? PaymentDisplay.label(method,true) :
        channelName || (p.method ? '已删除的支付方式' : '未设置');
      if (funding.parentNode) {
        funding.textContent = '→ ' + (card ? card.bank + ' ' + PaymentDisplay.cardSuffix(card) : '已删除的银行卡');
      }
      if (Privacy.hidden) {
        sum.replaceChildren(element('strong','masked-money',Privacy.mask));
        return;
      }
      sum.replaceChildren(element('strong','',p.local ? money(p.local.amount,currency) : '待折算'));
      if (!p.local || p.currency !== currency) {
        const rate = p.local ? ' × ' + Number(p.local.rate.toPrecision(7)) : '';
        const original = element('div','caption',p.currency + ' ' + format(p.amount) + rate);
        if (p.local) original.title = '1 ' + p.currency + ' = ' + p.local.rate + ' ' + currency;
        sum.append(original);
      }
    });
    item.append(meta,name,info,sum);
    return item;
  }

  function monthList(m, firstPage, data, token) {
    const block = element('details','panel');
    const title = element('summary');
    const subtotal = element('b','subtotal');
    const amount = element('span');
    subtotal.append(amount);
    Privacy.bind(amount, () => {
      amount.classList.toggle('masked-money', Privacy.hidden);
      amount.textContent = Privacy.text(m.pending === m.count ? '—' : money(m.total,data.currency));
    });
    title.append(element('i','fas fa-chevron-right'),element('b','',m.month.slice(0,4) + ' 年 ' + Number(m.month.slice(5)) + ' 月'),
      element('span','caption',m.count + ' 笔'),subtotal);
    if (m.pending) subtotal.append(element('div','caption',m.pending + ' 笔待折算'));
    const rows = element('div');
    const button = element('button','more','加载更多');
    block.append(title,rows,button);
    let offset = 0, loading = false;
    const observer = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
      if (block.open && entries.some(e => e.isIntersecting)) load();
    }, {rootMargin:'150px'}) : null;
    if (observer) observers.add(observer);
    function append(page) {
      rows.append(...page.rows.map(p=>row(p, data.currency, page.icons?.[p.iconId])));
      offset = page.next;
      button.hidden = offset === null;
      if (offset !== null) observer?.observe(button);
    }
    async function load() {
      if (loading || offset === null || token !== requestId) return;
      loading = true;
      observer?.unobserve(button);
      button.disabled = true;
      button.textContent = '加载中…';
      try {
        const result = await ApiClient.get('/api/bills',{ ...query, month:m.month, offset });
        if (token === requestId) append(result);
        button.textContent = '加载更多';
      } catch {
        button.textContent = '加载失败，点击重试';
      } finally {
        loading = false;
        button.disabled = false;
      }
    }
    button.onclick = load;
    block.ontoggle = () => { if (block.open && offset === 0) load(); };
    if (firstPage) {
      append(firstPage);
      block.open = true;
    }
    return block;
  }

  function error(message) {
    $('error').textContent = message;
    $('error').hidden = !message;
  }
  function datesForPeriod() {
    if (mode === 'custom') return;
    const m = mode === 'year' ? 12 : month;
    $('from').value = year + '-' + pad(mode === 'year' ? 1 : month) + '-01';
    $('to').value = new Date(Date.UTC(year,m,0)).toISOString().slice(0,10);
  }
  function controls() {
    $('period').hidden = mode === 'custom' || mode === 'all';
    $('allDates').hidden = mode !== 'all';
    $('dates').hidden = mode !== 'custom';
    $('month').hidden = mode !== 'month';
    $('now').textContent = mode === 'year' ? '今年' : '本月';
    document.querySelectorAll('[data-mode]').forEach(el=>el.setAttribute('aria-pressed',String(mode === el.dataset.mode)));
    if (![...$('year').options].some(o => Number(o.value) === year)) $('year').add(new Option(year + ' 年',year));
    $('year').value = year;
    $('month').value = month;
    datesForPeriod();
  }
  function render(data, token) {
    if (!today) {
      today = data.today;
      year = Number(today.slice(0,4));
      month = Number(today.slice(5,7));
      for (let y=year; y>=Math.min(year-10,Number(data.earliest.slice(0,4))); y--) $('year').add(new Option(y + ' 年',y));
      for (let m=1;m<=12;m++) $('month').add(new Option(m + ' 月',m));
      controls();
    }
    if (mode === 'all') $('allDates').textContent = data.from + ' 至 ' + data.to;
    $('totalLabel').textContent = '订阅总金额 · ' + data.currency;
    const total = $('total');
    Privacy.bind(total, () => {
      total.classList.toggle('masked-money', Privacy.hidden);
      if (Privacy.hidden || (data.pending && data.pending === data.count)) {
        total.style.fontSize = '';
        total.textContent = Privacy.hidden ? Privacy.mask : '—';
        total.setAttribute('aria-label', Privacy.hidden ? '金额已隐藏' : '全部待折算');
        lastTotal = 0;
      } else animateTotal(data.total,data.currency);
    });
    $('subs').textContent = data.subscriptions;
    $('count').textContent = data.count;
    $('notice').hidden = !data.pending;
    $('pending').textContent = data.pending + ' 笔待折算，暂未计入总金额';
    $('sync').hidden = !data.configured;
    Privacy.bind($('chart'), () => drawChart(data));
    $('months').replaceChildren(...data.months.map((m,i)=>monthList(m, i===0 ? data.page : null,data,token)));
    if (!data.count) $('months').append(element('div','panel state','所选范围内暂无付款记录'));
  }

  async function refresh() {
    error('');
    if (today) {
      controls();
      if (!$('from').value || !$('to').value || $('from').value > $('to').value) {
        error('请选择有效的日期范围');
        return;
      }
      query = {from:$('from').value,to:$('to').value,channel:$('channel').value,
        all:mode === 'all' ? 1 : 0, method:$('method').value,includeCard:$('includeCard').checked ? 1 : 0};
    }
    const token = ++requestId;
    observers.forEach(o => o.disconnect());
    observers.clear();
    $('months').setAttribute('aria-busy','true');
    try {
      const data = await ApiClient.get('/api/bills',query);
      if (token === requestId) render(data,token);
    } catch (err) {
      if (token === requestId) error('账单加载失败，请刷新重试。' + err.message);
    } finally {
      if (token === requestId) $('months').removeAttribute('aria-busy');
    }
  }

  // 另一标签页保存订阅，或从浏览器的前进/后退缓存返回时，沿用当前筛选重新加载。
  window.addEventListener('storage', event => {
    if (event.key === 'billsUpdated' && requestId) refresh();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted && requestId) refresh();
  });

  function paymentOptions() {
    $('method').options.length = 1;
    for (const m of methods.values()) {
      if (!$('channel').value || m.type === $('channel').value) $('method').add(new Option(PaymentDisplay.label(m),m.id));
    }
    $('method').disabled = $('channel').value === 'none';
    cardOption();
  }
  function cardOption() {
    $('cardChoice').hidden = methods.get($('method').value)?.type !== 'card';
    $('includeCard').checked = !$('cardChoice').hidden;
  }
  window.addEventListener('privacychange', () => {
    for (const option of $('method').options) {
      const method = methods.get(option.value);
      if (method) option.textContent = PaymentDisplay.label(method);
    }
  });
  $('channel').onchange = () => { paymentOptions(); refresh(); };
  $('method').onchange = () => { cardOption(); refresh(); };
  for (const id of ['includeCard','from','to']) $(id).onchange = refresh;
  $('year').onchange = () => { year = Number($('year').value); refresh(); };
  $('month').onchange = () => { month = Number($('month').value); refresh(); };
  document.querySelectorAll('[data-mode]').forEach(btn => btn.onclick = () => {
    mode = btn.dataset.mode;
    refresh();
  });
  function shift(delta) {
    if (mode === 'year') year += delta;
    else {
      const d = new Date(Date.UTC(year,month-1+delta,1));
      year = d.getUTCFullYear();
      month = d.getUTCMonth()+1;
    }
    refresh();
  }
  $('prev').onclick = () => shift(-1);
  $('next').onclick = () => shift(1);
  $('now').onclick = () => {
    year = Number(today.slice(0,4));
    month = Number(today.slice(5,7));
    refresh();
  };
  $('sync').onclick = async () => {
    const btn = $('sync');
    btn.disabled = true;
    btn.textContent = '折算中…';
    try {
      const result = await ApiClient.post('/api/bills/sync',{});
      await refresh();
      if (result.error) error(result.error);
    } catch (err) { error(err.message); }
    finally { btn.disabled = false; btn.textContent = '补齐汇率'; }
  };
  $('mobile-menu-btn').onclick = () => $('mobile-menu-btn').setAttribute('aria-expanded', String(!$('mobile-menu').classList.toggle('hidden')));
  const clock = () => {
    const text = new Date().toLocaleString('zh-CN',{timeZoneName:'short'});
    for (const id of ['mobileTimeDisplay','systemTimeDisplay']) $(id).textContent = text;
  };
  clock();
  setInterval(clock,1000);
  ApiClient.get('/api/payment-methods').then(items=>{
    for (const item of items) methods.set(item.id,item);
    paymentOptions();
    refresh();
  }).catch(()=>error('支付方式加载失败，请刷新重试'));
})();
