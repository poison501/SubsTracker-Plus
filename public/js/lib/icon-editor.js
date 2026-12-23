// 图标只在浏览器中读取并重绘。仅保存缩略图，不向 Worker 提交外链或原文件。
(function (root) {
  const $ = id => document.getElementById(id);
  const toggle = $('iconToggle'), panel = $('iconPanel'), file = $('iconFile');
  const link = $('iconUrl'), apply = $('iconImport'), reset = $('iconReset'), status = $('iconStatus');
  const limit = 2 * 1024 * 1024;
  const tooLarge = '图片不能超过 2 MB';
  const failed = '无法读取链接，请下载图片后上传';
  let current = null;
  let operation;

  function message(text = '', busy = false) {
    status.hidden = !text;
    status.classList.toggle('text-red-500', !busy);
    status.classList.toggle('text-indigo-600', busy);
    status.textContent = text;
  }

  function preview() {
    const name = $('name').value;
    $('nameLogo').innerHTML = current || name.trim() ? Platforms.logo(name, current)
      : '<span class="platform-logo" aria-hidden="true"><i class="far fa-image text-gray-400"></i></span>';
    reset.hidden = !current;
    apply.disabled = !!operation || !link.value.trim();
  }

  function expand(open) {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }

  function load(value = null) {
    operation?.abort();
    operation = null;
    current = value;
    link.value = '';
    file.value = '';
    link.disabled = false;
    message();
    preview();
    expand(false);
  }

  async function download(input, signal) {
    let url;
    try { url = new URL(input); } catch { /* 下方统一校验 */ }
    if (url?.protocol !== 'https:' || url.username || url.password) throw Error('请输入 HTTPS 图片链接');
    // Adobe 的原始资源可能不支持跨域读取，直接使用内置副本。
    const source = url.href === 'https://mcs.odin.adobe.com/content/dam/mcs/en/icons/raw/svg/cc_appicon.svg'
      ? '/logos/adobe-cc.svg' : url.href;
    const response = await fetch(source, { credentials:'omit', referrerPolicy:'no-referrer', signal });
    if (!response.ok || !response.body) throw Error(failed);
    if (Number(response.headers.get('content-length')) > limit) {
      await response.body.cancel();
      throw Error(tooLarge);
    }
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw Error(tooLarge);
      }
      chunks.push(value);
    }
    return new Blob(chunks, { type:response.headers.get('content-type')?.split(';')[0] || '' });
  }

  async function thumbnail(blob) {
    if (blob.size > limit) throw Error(tooLarge);
    if (!/^image\/(png|jpeg|webp|svg\+xml|x-icon|vnd\.microsoft\.icon)$/i.test(blob.type)) {
      throw Error('请选择 PNG、JPG、WebP、SVG 或 ICO 图片');
    }
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = document.createElement('canvas');
      const side = 96;
      canvas.width = canvas.height = side;
      const ctx = canvas.getContext('2d');
      const scale = side / Math.max(img.naturalWidth, img.naturalHeight);
      const width = img.naturalWidth * scale, height = img.naturalHeight * scale;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, (side - width) / 2, (side - height) / 2, width, height);
      return canvas.toDataURL('image/png');
    } catch {
      throw Error('图片无法解析，请选择其他图片');
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function choose(image) {
    operation?.abort();
    const job = operation = new AbortController();
    const timer = setTimeout(() => job.abort(), 10000);
    link.disabled = apply.disabled = true;
    message('正在处理图标…', true);
    try {
      const blob = image || await download(link.value.trim(), job.signal);
      const result = await thumbnail(blob);
      if (operation !== job) return;
      current = result;
      link.value = '';
      message();
    } catch (err) {
      if (operation === job) message(err instanceof TypeError || job.signal.aborted ? failed : err.message);
    } finally {
      clearTimeout(timer);
      if (operation === job) {
        operation = null;
        link.disabled = false;
        preview();
      }
    }
  }

  toggle.onclick = () => {
    if (panel.hidden) expand(true);
    else load(current);
  };
  $('name').addEventListener('input', preview);
  $('iconUpload').onclick = () => file.click();
  file.onchange = () => {
    if (file.files[0]) choose(file.files[0]);
    file.value = '';
  };
  reset.onclick = () => { load(); toggle.focus(); };
  link.oninput = () => { message(); apply.disabled = !link.value.trim(); };
  link.onkeydown = event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!apply.disabled) choose();
    }
  };
  apply.onclick = () => choose();

  root.IconEditor = {
    load,
    get value() { return current; },
    ready() {
      if (operation) return false;
      if (!link.value.trim()) return true;
      message('请先导入图片，或清空链接');
      link.focus();
      return false;
    }
  };
  load();
})(window);
