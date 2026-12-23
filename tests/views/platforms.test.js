import { describe, expect, it } from 'vitest';
import source from '../../public/js/lib/platforms.js?raw';

const browser = {};
new Function('window', source)(browser);
const { match, logo } = browser.Platforms;

describe('本地平台图标', () => {
  it.each([
    ['Adobe Photography plan (20GB)', 'adobe-cc.svg'], ['Adobe Creative Cloud', 'adobe-cc.svg'],
    ['Adobe 摄影计划', 'adobe-cc.svg'], ['X Premium', 'x.svg'], ['X Premium+', 'x.svg'], ['Twitter Blue', 'x.svg'],
    ['Apple One', 'apple.svg'], ['iCloud+', 'icloud.svg'], ['Discord Nitro', 'discord.svg'],
    ['Google One', 'google-one.svg'], ['Microsoft 365', 'microsoft-365.svg'], ['GitHub Pro', 'github.svg'],
    ['ChatGPT Plus', 'openai.svg'], ['Ｃｈａｔ ＧＰＴ 会员', 'openai.svg'],
    ['GPT-4o', 'openai.svg'], ['OpenAI Codex', 'codex.svg'],
    ['Claude Code Max', 'claude.svg'], ['谷歌 Gemini Advanced', 'gemini.svg'],
    ['DeepSeek V3', 'deepseek.svg'], ['豆包会员', 'doubao.svg'],
    ['GitHub Copilot', 'githubcopilot.svg'], ['Microsoft Copilot', 'copilot.svg'],
    ['通义千问', 'qwen.svg'], ['Kimi 月付', 'kimi.svg'],
    ['奈飞', 'netflix.svg'], ['nEtFlIx家庭版', 'netflix.svg'],
    ['YouTube Premium', 'youtube.svg'], ['Apple TV+', 'apple-tv.svg'],
    ['Apple Music', 'apple-music.svg'], ['Disney+', 'disney-plus.svg'],
    ['Amazon Prime Video', 'amazon-prime-video.svg'], ['Spotify 家庭', 'spotify.svg'],
    ['HBO Max', 'hbo-max.svg'], ['腾讯视频VIP', 'tencentvideo.ico'],
    ['爱奇艺', 'iqiyi.ico'], ['B站大会员', 'bilibili.ico'], ['QQ 音乐', 'qqmusic.ico'],
    ['bilibili充电', 'bilibili-charge.png'], ['B 站包月充电', 'bilibili-charge.png'],
    ['哔哩哔哩 · 充电', 'bilibili-charge.png'], ['上海宽娱数码科技有限公司', 'bilibili-charge.png'],
    ['充电 BILIBILI', 'bilibili-charge.png'], ['哔哩哔哩', 'bilibili.ico'],
    ['网易云音乐', 'netease.ico'],
    ['Termius', 'termius.png'], ['Termius Pro', 'termius.png'],
    ['熊猫吃短信2', 'panda-sms.png'], ['熊猫吃短信 ２', 'panda-sms.png'], ['熊貓吃簡訊 2', 'panda-sms.png'],
    ['LisaHost', 'lisahost.ico'], ['丽萨主机 VPS', 'lisahost.ico'], ['DMIT LAX', 'dmit.ico'],
    ['V.PS', 'v-ps.svg'], ['东京 Ｖ．ＰＳ VPS', 'v-ps.svg'], ['Ultra', 'ultra-mobile.jpg'],
    ['Ultra Mobile PayGo', 'ultra-mobile.jpg'], ['Ultra紫卡', 'ultra-mobile.jpg'],
    ['Google AI Ultra', 'gemini.svg'], ['Gemini Ultra', 'gemini.svg'],
    ['CTExcel', 'ctexcel.ico'], ['CT Excel 香港', 'ctexcel.ico'], ['Tello', 'tello.jpg'],
    ['Club Sim', 'club-sim.jpg'], ['ClubSIM 香港', 'club-sim.jpg'],
    ['88VIP', '88vip.svg'], ['淘宝 88 VIP', '88vip.svg'], ['JD Plus', 'jd-plus.png'], ['京东PLUS会员', 'jd-plus.png'],
    ['fixer.io', 'fixer.png'], ['Fixer.io API', 'fixer.png'], ['aaitr', 'aaitr.png'],
    ['anytimemailbox', 'anytime-mailbox.ico'], ['Anytime Mailbox', 'anytime-mailbox.ico'],
    ['AnytimeMailbox.com', 'anytime-mailbox.ico'], ['Anytime Mailbox 月付', 'anytime-mailbox.ico'],
    ['GoDaddy 域名', 'godaddy.png'], ['腾讯云轻量服务器', 'tencent-cloud.png'], ['Tencent Cloud', 'tencent-cloud.png'],
    ['Shopware', 'shopware.png'], ['chatwoot', 'chatwoot.png'], ['CloudFlare', 'cloudflare.svg']
  ])('%s → %s', (name, file) => {
    expect(match(name)).toBe('/logos/' + file);
    expect(logo(name)).toContain('src="/logos/' + file + '"');
  });

  it('不将外部链接、原始矢量图或非图片内容拼入图标', () => {
    for (const icon of ['https://example.com/img.png', 'data:image/svg+xml,<svg/>', 'data:image/png;base64,iVBORw0KGgo" extra="', {}]) {
      expect(logo('Adobe', icon)).toBe(logo('Adobe'));
    }
  });

  it.each(['VPS', '我的 VPS 主机', '188VIP', 'Apple Watch Ultra', 'Ultraviolet', 'Fixer Upper', 'TelloWorld',
    'Mailbox', 'MyAnytimeMailboxTool',
    'Project X', 'X 计划', 'MyGPTTool', 'iPhone Pro Max', 'Poetry', '网费', '', '<img src=x onerror=alert(1)>'])(
    '未匹配名称 %s 不生成外部链接或可执行标签', name => {
      expect(match(name)).toBeNull();
      expect(logo(name)).not.toContain('<img');
      expect(logo(name)).not.toContain('onerror');
    }
  );
});
