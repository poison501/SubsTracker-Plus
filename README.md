# SubsTracker Plus

[![自动测试](https://github.com/poison501/SubsTracker-Plus/actions/workflows/test.yml/badge.svg)](https://github.com/poison501/SubsTracker-Plus/actions/workflows/test.yml)
[![License MIT](https://img.shields.io/badge/license-MIT-475569)](LICENSE)

用一个自托管的订阅清单，查看**下次什么时候续费、这次从哪张卡扣款、换成本币花了多少**。运行在 Cloudflare Workers 上，使用 Workers KV 保存数据。

本项目在 [wangwangit/SubsTracker](https://github.com/wangwangit/SubsTracker) 的基础上二次开发，原作者为 **一只会飞的旺旺**。沿用上游的订阅管理、多规则提醒、通知渠道和备份恢复能力，重点扩展了支付方式、续订日期和多币种账单管理。[上游基准版本](https://github.com/wangwangit/SubsTracker/commit/2d7dc95460628d963f2eade3e7deb9e72397d33c) · [MIT 许可](LICENSE)

[功能变化](#功能变化) · [界面预览](#界面预览) · [本地体验](#本地体验) · [部署](#部署) · [使用说明](#使用说明)

![按日期和支付渠道筛选账单，查看本币总额、付款笔数和月度支出](screenshots/bills.png)

## 功能变化

| 场景 | Plus 版的新增和改进 |
| --- | --- |
| 固定日期续订 | 可选每月 1 到 31 日。短月按月末计算，下月恢复原定日期。手动和自动续订都支持。 |
| 查找订阅 | 按名称匹配内置图标，也可上传图片或从链接导入。点击列表图标打开订阅网址。按订阅类型和多个分类标签筛选，下拉菜单显示每项的订阅数。 |
| 管理支付方式 | 管理银行卡、支付宝、微信支付、PayPal 和 Apple App Store。可记录地区、账号、卡名和多种卡组织，支持钱包绑定银行卡。 |
| 追踪实际扣款卡 | 支持 App Store → PayPal → 银行卡等多层绑定。可区分直接支付和间接扣款，按日期查看每张卡的原币合计。 |
| 多币种账单 | 按付款日保存原币金额、汇率和本币金额。可按年、月、自定义日期、支付渠道和具体支付方式筛选。 |
| 支出统计 | 同时展示订阅数、付款笔数、滚动金额和支出图表。账单按自然月折叠，展开后分批加载。 |
| 首笔账单更正 | 只有首次付款时，修改日期、金额、币种或支付方式会同步更正该笔账单。续订后保留历史交易。 |
| 飞书通知 | 群提醒可显示银行及尾号、钱包名称或 App Store 地区。处理飞书业务错误与重定向，任务失败时展示脱敏原因。 |

## 界面预览

所有截图都来自本地实例，订阅、银行、尾号、汇率和交易记录均为虚构示例。点击图片可查看大图。

[![订阅列表与支付方式筛选](screenshots/subscriptions.png)](screenshots/subscriptions.png)

| 设置固定续订日和多条提醒 | 查看调度状态、近期支出和即将续费的项目 |
| --- | --- |
| [![编辑订阅](screenshots/editor.png)](screenshots/editor.png) | [![仪表盘](screenshots/dashboard.png)](screenshots/dashboard.png) |

## 本地体验

准备 Node.js 22 和 npm。在空目录中执行以下命令。

```sh
git clone https://github.com/poison501/SubsTracker-Plus.git
cd SubsTracker-Plus
npm ci
npx wrangler dev --config wrangler.dev.toml --local
```

打开 [本地管理页](http://127.0.0.1:8787/admin)。空白实例的默认用户名是 `admin`，默认密码是 `password`。演示截图中的数据不会随项目导入。

## 部署

> [!IMPORTANT]
> 空白实例有公开的默认登录信息。首次部署前请先初始化管理员密码，或限制站点访问，改好密码后再开放。请勿提交个人域名、KV 标识、API 密钥、机器人地址或备份。

### 首次部署到 Cloudflare Workers

1. 完成本地安装。检查 [wrangler.toml](wrangler.toml) 中的 Worker 名称，默认使用 `substracker-plus`。同一账号部署多个实例时，请分别使用不同名称。
2. 执行 `npx wrangler login`，确认登录目标账号，再执行 `npm run setup`。脚本按 Worker 名称查找或创建正式与预览 KV，生成 Git 已忽略的 `wrangler.local.toml`。
3. 在 Cloudflare 控制台打开正式 KV 命名空间，默认名为 `substracker-plus-SUBSCRIPTIONS_KV`。**仅在全新、空白的命名空间中**新建键 `config`，填入下方 JSON。保存前将示例密码换成自己的随机强密码。已有数据时请先备份，不要覆盖 `config`。

   ```json
   {"ADMIN_USERNAME":"admin","ADMIN_PASSWORD":"替换为你自己的随机强密码"}
   ```

4. 执行 `npm run deploy`，打开终端返回的地址。进入「系统配置」，保存时区、本币、通知渠道和允许提醒的小时。
5. 如使用自定义域名，请在自己的 Cloudflare 控制台中绑定。公开模板不包含任何个人路由。

`npm run deploy:safe` 会依次执行初始化和部署。已有 `wrangler.local.toml` 时会复用它。修改 Worker 名称或切换账号后，请先核对本地文件中的绑定。定时任务由 `0 * * * *` 每小时触发，提醒时段按系统配置的时区判断。

### GitHub Actions

推送和拉取请求会按 [Test 工作流](.github/workflows/test.yml) 的分支规则运行检查。[Deploy 工作流](.github/workflows/deploy.yml) 仅接受手动触发。请在自己的仓库中设置 `CLOUDFLARE_API_TOKEN` 和 `CLOUDFLARE_ACCOUNT_ID` 两个 Actions Secrets，再从 Actions 页面运行 Deploy。请先核对目标账号、Worker 名和正式 KV 的初始化状态。

## 使用说明

### 自定义图标

新增或编辑订阅时，点击名称左边带铅笔的图标，选择「上传图片」或输入 HTTPS 图片链接并点击「导入」。可使用 PNG、JPG、WebP、SVG 或 ICO，文件最大 2 MB。若图片网站限制跨域读取，请下载后上传。

浏览器按原比例生成 96 × 96 的 PNG 缩略图，保存订阅时一起写入 KV。原始文件和链接不会写入订阅。自定义图标随备份导出，克隆时保留。点击「恢复自动匹配」并保存即可重新按名称匹配。

### 续订日期

- **固定间隔**适合按天扣款的服务。在「续订周期」选择「每 30 天」「每 31 天」等常用周期，或选「自定义」后输入间隔并选择天、周、月、年。每 2 周按 14 天计算。
- **每月固定日**适合每月同一天扣款的会员。设置为 30 日后，非闰年依次为 1 月 30 日、2 月 28 日、3 月 30 日。设置固定日期后会自动计算下一次续订日。
- **循环订阅**适合提前续费后剩余有效期仍保留的服务。例如原定 6 月 15 日到期，6 月 3 日提前续一个月，到期日接续至 7 月 15 日。
- **到期重置**适合从充值当天重算有效期的服务。同样在 6 月 3 日续一个月，未设固定日时会算到 7 月 3 日。
- 新增或克隆时，需填写名称、类型、至少一个分类标签、金额、支付方式、开始日期和下一个续订日。只想从近期开始记账，可把开始日期填为最近一次付款日。系统不会按开始日期往前补账。

### 支付方式和统计口径

点击订阅列表、账单明细或支付方式右上角的眼睛，可用 `****` 隐藏金额、卡尾号、有效期和支付账号。三个页面在同一标签页内共用显示偏好，编辑时聚焦对应输入框可查看原值。该开关仅控制屏幕显示。

先添加银行卡，再把钱包绑定到银行卡，最后为 App Store 选择已保存的支付方式。App Store 支持国区、美区和港区。卡组织可多选 Visa、银联、Mastercard 和 American Express。

在「订阅列表」按卡筛选时，默认只显示直接支付的订阅。勾选「包含落地支付卡」后，也会显示通过钱包和 App Store 间接扣款的订阅。「该卡合计」始终计入两类付款，按币种分别汇总。系统只记录支付信息和续订周期，不会调用银行或支付平台发起扣款。

### 汇率与账单

在「系统配置 → 账单汇率」选择本币并填写可选的 [Fixer](https://fixer.io/) API Key。已保存的汇率用于历史统计。只改金额时沿用原汇率，改付款日期或币种时按相应日期重新折算。

未取得当日汇率的外币账单保留原币，显示「待折算」，暂不计入本币总额。可以在账单页补齐汇率，定时任务也会重试。历史行情折算与银行实际入账金额可能有差异。已续订的项目如需调整单笔历史账单，请在「订阅列表 → 历史」中编辑。

### 提醒和备份

- 每条订阅可以配置多条提醒规则。若希望在到期前 7、3、1 天都收到提醒，请设置三条规则。飞书群机器人使用 Webhook 渠道和 POST 方法。飞书消息中的「自动🟢」「手动🔴」来自订阅的分类标签，独立于「自动续订」开关。
- 在仪表盘查看本次检查、命中和发送结果，在「通知历史」查看渠道详情。请先用自己的测试群验证消息，避免在公开群聊暴露订阅和支付信息。
- 升级或迁移前请在「系统配置」导出备份。即使不勾选敏感配置，备份也可能包含支付账号、卡号尾四位及账单。请加密保存，勿上传到仓库或 Issue。

## 开发与致谢

```sh
npm run lint
npm test
```

应用入口在 [src/index.js](src/index.js)，账单折算见 [billing.js](src/services/billing.js)，定时任务见 [scheduler.js](src/services/scheduler.js)。新增平台图标时请同步更新[本地匹配规则](public/js/lib/platforms.js)、[图标来源](public/logos/credits.txt)和[测试用例](tests/views/platforms.test.js)。

感谢原作者 **一只会飞的旺旺** 和 [SubsTracker 贡献者](https://github.com/wangwangit/SubsTracker/graphs/contributors)。本仓库保留上游版权声明并沿用 [MIT License](LICENSE)。平台及卡组织标识仅用于识别服务，相关权利归各自权利人所有，第三方资源的出处与授权见[图标说明](public/logos/credits.txt)。
