// 只匹配订阅名，不上传名称，也不使用名称拼接资源路径。具体产品优先于母品牌。
(function (root) {
  const rules = [
    ['adobe-cc', /adobe *(?:photography|creative *cloud|cc|摄影|攝影)|^adobe$|^creative *cloud/],
    ['bilibili-charge.png', /(?:bili *bili|哔哩哔哩|哔站|b *站).*充[电電]|充[电電].*(?:bili *bili|哔哩哔哩|哔站|b *站)|上海[宽寬][娱娛]/],
    ['githubcopilot', /github *copilot/],
    ['copilot', /(?:microsoft *)?copilot/],
    ['codex', /codex/],
    ['sora', /sora/],
    ['openai', /chat *gpt|open *ai|gpt(?= *\d|[^a-z]|$)/],
    ['claude', /claude|anthropic/],
    ['notebooklm', /notebook *lm/],
    ['antigravity', /antigravity/],
    ['gemini', /gemini|google *ai *(?:pro|ultra|plus)|谷歌 *ai/],
    ['perplexity', /perplexity|pplx/],
    ['cursor', /cursor/],
    ['windsurf', /windsurf/],
    ['grok', /(?:super *)?grok|xai/],
    ['midjourney', /mid *journey/],
    ['deepseek', /deep *seek|深度求索/],
    ['doubao', /dou *bao|豆包/],
    ['kimi', /kimi|moonshot|月之暗面/],
    ['qwen', /qwen|通义千问|千问/],
    ['yuanbao', /腾讯元宝|元宝|yuan *bao/],
    ['zhipu', /智谱|清言|zhipu|z *ai\b|(?:chat *)?glm/],
    ['minimax', /mini *max|海螺 *ai/],
    ['trae', /trae/],
    ['manus', /manus/],
    ['suno', /suno/],
    ['kling', /可灵|kling/],
    ['jimeng', /即梦|jimeng/],
    ['elevenlabs', /eleven *labs/],
    ['coze', /coze|扣子/],
    ['mistral', /mistral|le *chat/],
    ['poe', /poe/],
    ['runway', /runway/],
    ['netflix', /net *flix|奈飞|网飞|網飛/],
    ['spotify', /spotify|声田/],
    ['youtube', /you *tube|油管|yt *(?:premium|music)/],
    ['disney-plus', /disney|迪士尼/],
    ['amazon-prime-video', /amazon *prime|prime *video|亚马逊 *prime/],
    ['apple-tv', /apple *tv|苹果 *tv/],
    ['apple-music', /apple *music|苹果音乐/],
    ['hbo-max', /hbo|^max(?:$| *会员)/],
    ['hulu', /hulu/],
    ['crunchyroll', /crunchyroll/],
    ['emby', /emby/],
    ['jellyfin', /jellyfin/],
    ['plex', /plex/],
    ['twitch', /twitch/],
    ['tidal', /tidal/],
    ['deezer', /deezer/],
    ['soundcloud', /sound *cloud/],
    ['paramount-plus', /paramount/],
    ['peacock', /peacock/],
    ['bilibili.ico', /bili *bili|哔哩哔哩|哔站|b *站/],
    ['netease.ico', /网易云|netease *(?:cloud *)?music/],
    ['qqmusic.ico', /qq *(?:音乐|music)|绿钻/],
    ['tencentvideo.ico', /腾讯视频|tencent *video|we *tv/],
    ['iqiyi.ico', /爱奇艺|爱奇藝|愛奇藝|i *qi *yi/],
    ['youku.ico', /优酷|you *ku/],
    ['mgtv.ico', /芒果 *tv|芒果会员|mg *tv/],
    ['x', /x *(?:premium|blue|会员|蓝标)|twitter|推特/],
    ['discord', /discord/],
    ['github', /git *hub/],
    ['icloud', /i *cloud/],
    ['apple', /apple *one/],
    ['google-one', /google *one/],
    ['microsoft-365', /(?:microsoft|office|微软|m) *365/],
    ['termius.png', /termius/],
    ['panda-sms.png', /熊[猫貓] *吃 *(?:短信|簡訊|简讯)(?: *2)?|panda *(?:sms|eats? *sms)/],
    ['lisahost.ico', /lisa *host|丽萨主机|麗薩主機/],
    ['dmit.ico', /dmit/],
    // 保留 V 和 PS 之间的分隔，不把通用 VPS 名称当作品牌。
    ['v-ps', /v +ps/],
    ['aaitr.png', /aa *itr/],
    ['godaddy.png', /go *daddy/],
    ['tencent-cloud.png', /腾讯云|騰訊雲|tencent *cloud/],
    ['cloudflare', /cloud *flare/],
    ['fixer.png', /fixer *io|^fixer$/],
    ['shopware.png', /shop *ware/],
    ['chatwoot.png', /chat *woot/],
    ['anytime-mailbox.ico', /any *time *mail *box/],
    ['88vip', /(?<![0-9])88 *vip/],
    ['jd-plus.png', /(?:jd|京[东東]) *plus/],
    ['ctexcel.ico', /ct *excel/],
    ['tello.jpg', /(?:my *)?tello/],
    ['club-sim.jpg', /club *sim/],
    // Ultra 也是常见套餐名，AI 产品优先，单独出现时才按运营商品牌处理。
    ['ultra-mobile.jpg', /ultra *(?:mobile|pay *go|紫卡)|^ultra(?=$| |[\u3400-\u9fff])/]
  ].map(([file, pattern]) => [
    '/logos/' + (file.includes('.') ? file : file + '.svg'),
    new RegExp('(?:^|[^a-z])(?:' + pattern.source + ')(?=$|[^a-z]|plus|premium|pro|ultra|team|vip|max)')
  ]);

  function match(name) {
    const text = String(name || '').normalize('NFKC').toLowerCase()
      .replace(/[^a-z0-9\u3400-\u9fff]+/g, ' ').trim();
    return rules.find(([, re]) => re.test(text))?.[0] || null;
  }

  function logo(name, customIcon) {
    // 只内嵌经过重绘的 PNG，不将网址或原始 SVG 插入页面。
    const custom = typeof customIcon === 'string' && customIcon.length <= 65536 &&
      /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(customIcon);
    const src = custom ? customIcon : match(name);
    const initial = String(name || '').trim().match(/^[\p{L}\p{N}]/u)?.[0].toUpperCase() || '·';
    return '<span aria-hidden="true" class="platform-logo">' +
      (src ? '<img alt="" width="24" height="24" src="' + src + '">' : initial) + '</span>';
  }

  root.Platforms = { match, logo };
})(window);
