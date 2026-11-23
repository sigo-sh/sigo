# Browser Run 跨会话登录态与反爬拦截实测（SIGLA-2174）

- 日期：2026-11-09（UTC 约 00:35 – 01:45）。Browser Run 出网 colo NRT，容器出网 colo NRT/KIX，都在 JP；只跑了这一个时段、这一个地区。
- 父 map：SIGLA-2154「Bot 云电脑（Computer）系统设计」。承接「云电脑第一版能力范围」（SIGLA-2160）对持久浏览器提出的两个前置条件：跨会话登录态、反爬可达性。
- 范围（大佬裁定）：登录态先用自建测试页验证机制，再由大佬手动接管登录真站（X）；反爬测 Browser Run、容器 headless、容器 headful 三组，另加本机真 Chrome 做对照。
- 环境：账户 Sigla；Browser Run 通过本机 Playwright（`playwright-core@1.64.1`）走 CDP WebSocket 直连（[CDP 文档](https://developers.cloudflare.com/browser-run/cdp/)），内核 Chrome 152.0.7977.64；容器沿用 SIGLA-2158 的 `desktop` 镜像（Debian Chromium 156 + Xvfb + x11vnc/noVNC），`standard-2`，CDP 端口经 DO 两端 accept 的 WebSocket bridge 转出（[文档](https://developers.cloudflare.com/sandbox/previews/#keep-websocket-connections-open)）；临时 Worker `sigla-spike-browser`（已删，见文末「清理」）。
- 🔴 **本机对照组不是住宅 IP**：本机出网走 Cloudflare WARP（`warp=on`，出口 SG，AS13335）。大佬裁定保留这组，口径是「品牌 Chrome + WARP 出口」，住宅 IP 那一档没测。
- spike 代码不进主干，只把 Worker 和探测脚本的副本以 `.txt` 形式放进 `results/` 备查。证据都在 `results/`，已检查不含 token、cookie 值或 Live View JWT；已登录 X 的截图含账号信息，没有收录。

## 结论

| # | 问题 | 结论 |
| --- | --- | --- |
| ① | Browser Run 能否用 CDP 导出 / 导入实现跨会话登录态 | **能**。Playwright `storageState({ indexedDB: true })` 导出 cookie（含 HttpOnly 和会话 cookie）、localStorage、IndexedDB，约 1.4 s / 816 B；在全新 Browser Run 会话、容器、本机三处导入后全部原样恢复。sessionStorage 不保留 |
| ② | 会话关闭（空闲超时、发版断开）后能否恢复 | **只有事先导出过才能恢复**。CDP 断开后，`keep_alive` 窗口内能用 session id 重连，原状态还在；窗口过后返回 `410 Gone`，状态全丢。所以必须**每步操作后就导出**，不能等会话结束 |
| ③ | 换 IP、换指纹后真站会话会不会作废 | **X 不会**。大佬在本机（SG，WARP）登录，导出后立刻导入 Browser Run（JP，Chrome 152，两种 UA 都试过）和容器 headful（JP，Chromium 156），三处都是登录状态。只测了导出后约 0 分钟和约 5 分钟两个时点（见 §3），小时级、天级有效期没测 |
| ④ | 能否在云端浏览器里登录 X | **用 Google 登录不行**，两种云端浏览器都失败，但卡的地方不同：Browser Run 是 **Google 拦了登录**；容器 headful 是 Google 放行了，但 X 前端报 `Input2SSO: Unsupported provider`，之后不再调用 X 的登录接口。同一账号在本机真 Chrome 能登录。账号密码登录没测（测试号只绑了 Google） |
| ⑤ | 反爬：典型站点的可达性 | 见 §4。**容器 headful 最好**，18 站中 17 站正常（X 搜索本来就要登录，本机也一样）；Browser Run 默认 10 站，改成普通 UA 后 14 站；容器 headless 只有 8 站 |
| ⑥ | 底座选 Browser Run 还是容器 Chromium | **容器 headful Chromium**（理由见 §5）。Browser Run 适合做「无状态、对站点友好」的轻量页面抓取 |
| ⑦ | 「盯 X」是否可行 | **登录后可行，但登录这一步卡住**。导入登录态后，两种底座都能读实时搜索（最新一条只隔 2 分钟）、账号主页和首页时间线；未登录时只能看账号主页，搜索会跳登录墙。卡点在 ④：云端浏览器里用 Google 登录不了 X |

## 1. 登录态机制（自建测试页）

测试页由 spike Worker 提供：`/site/login` 写入 HttpOnly 持久 cookie、HttpOnly 会话 cookie（无过期时间）、普通 cookie、localStorage、sessionStorage、IndexedDB；`/site/check` 由服务端读 cookie，JS 读其余存储，并回显出网 IP 和 Browser Run 的签名头（`results/login-mech.json`）。

| 步骤 | 结果 |
| --- | --- |
| Browser Run 会话 1 写入后读回 | 全部在（sessionStorage 也在）。出网 IP 104.28.162.101，请求带 `cf-brapi-devtools: 1` 和 `Signature-Agent` |
| 导出 `storageState({ indexedDB: true })` | 1.36 s，816 B；cookie 3 个（会话 cookie 的 `expires` 为 -1） |
| 关闭会话 1，开全新会话 2 并导入 | 新建 context 2.6 s；cookie 3 个、localStorage、IndexedDB 全部恢复，**sessionStorage 为空**。出网 IP 变为 104.28.152.137 |
| 会话 2 的空白 context 对照 | 全空，确认会话之间没有残留 |
| 导入到容器 Chromium | 全部恢复，出网 IPv6 2a09:bac1:…，不带 Browser Run 签名头 |
| 导入到本机 Chrome | 全部恢复 |
| HTTP `POST /devtools/browser?keep_alive=30000` 建会话 → CDP 断开 5 s 后用 session id 重连 | 成功，状态还在（[文档](https://developers.cloudflare.com/browser-run/features/reuse-sessions/)） |
| 同一会话断开 50 s 后重连（已超过 30 s `keep_alive`） | `410 Gone`，会话连同状态全部丢失 |
| 退路：容器磁盘 profile → snapshot（4.7 s）→ 从 snapshot 恢复后重启 Chromium | 持久 cookie、localStorage、IndexedDB 都在；**会话 cookie 丢失**（Chrome 重启的正常行为，`storageState` 路线反而会保留它） |

其他发现：

- HTTP 建会话接口返回的 `webSocketDebuggerUrl` 仍是旧路径 `…/browser-rendering/devtools/…`；新路径 `…/browser-run/devtools/…` 也能用。
- Browser Run 每次新会话的出网 IP 都在 104.28.0.0/16 里变（6 个会话出现 6 个不同 IP），无法固定，也不能轮换（[FAQ](https://developers.cloudflare.com/browser-run/faq/#does-browser-run-rotate-ip-addresses-for-outbound-requests)）。容器出网也在同一 AS13335 段（IPv4 104.28.x 或 IPv6 2a09:bac*）。

## 2. 真站登录：X（大佬手动接管）

1. **Browser Run + Live View 接管**（`Cloudflare.getLiveView` mode `tab` + `Cloudflare.handoff`，[文档](https://developers.cloudflare.com/browser-run/features/human-in-the-loop/)）：Live View 链接能打开、能操作。大佬走「Continue with Google」，22 分钟后点了 Failed（原因填 "login fail"），页面停在 X 登录页（`results/shots/br-x-google-sso-stuck.jpg`）。据大佬反馈，失败卡在 Google 登录被拦这一步；从 storageState 看，google.com 的 cookie 和存储都已写入。
2. **容器 headful + noVNC 接管**（登录全程不连 CDP）：这次 **Google 登录成功**，但弹窗关闭后 X 没有反应。随后挂上网络监听再试一次：Google 侧 `accounts.google.com/gsi/transform` 返回 200，X 页面控制台报 `Cross-Origin-Opener-Policy policy would block the window.postMessage call.` ×4 和 `Input2SSO: Unsupported provider`，此后**没有任何 `api.x.com` 登录请求**。也就是说，X 前端把这次 Google 登录结果丢掉了。
3. **本机真 Chrome（临时空白 profile，不挂自动化）**：同一账号同一路径一次成功。

所以失败只出现在云端两种环境，本机能登录。Browser Run 那次是 Google 本身拦了自动化浏览器；容器那次（登录过程中没连 CDP）Google 放行了，问题出在 X 前端。容器这次的根因没有定位，只有一个**未验证的假设**：X 的 Google 登录依赖品牌 Chrome 才有的能力（例如 FedCM / Google 服务集成），Chromium 和 Chrome for Testing 没有，X 前端就判为 "Unsupported provider"。下面这些都**没测**：X 账号密码登录、其他 SSO 站点（GitHub 等）、在容器里换装品牌 Chrome。

## 3. 真站会话能否跨 IP / 指纹迁移：X

大佬在本机登录成功后，通过 CDP 导出 `storageState`，只保留 x.com 的 21 个 cookie（含 `auth_token`、`ct0`、`twid`、`cf_clearance`）和 1 个 origin（localStorage 3 项，IndexedDB 2 个库），然后导入到下面几处（`results/real-login-x.jsonl`）：

| 导入到 | 出网 | 结果 |
| --- | --- | --- |
| 新 Browser Run 会话，默认 UA（`HeadlessChrome/152`） | 104.28.165.169 NRT/JP | 已登录，进入 `/home` |
| 新 Browser Run 会话，普通 UA（`Chrome/152`） | 104.28.157.29 NRT/JP | 已登录 |
| 容器 headful（`Chrome/156`，无 Browser Run 签名头） | 104.28.162.65 KIX/JP | 已登录 |
| 约 5 分钟后复验：新 Browser Run 会话 + 新容器 | 104.28.162.158 NRT / 104.28.162.45 KIX | 都是登录状态 |

「盯 X」实测（`watch` 记录）：Browser Run 默认 UA 和容器 headful 都能读 `search?q=$HYPE&f=live`（3–4 条，最新一条只隔 2 分钟）、`@HyperliquidX` 主页和 `/home` 时间线（6–7 条）。

注意：会话来源是 SG 的 WARP 出口，同样是 Cloudflare IP；**从住宅 IP 导出、导入数据中心 IP 的情况没测**。

## 4. 反爬拦截率

方法（`results/probe.mjs.txt`）：18 个站点 × 3 次 × 5 组。每次访问都开新的 incognito context，`domcontentloaded` 后再等 6 s，记录状态码、标题、正文长度、挑战 iframe（Cloudflare Turnstile / DataDome / hCaptcha / Arkose 等），并截图。判定先按规则自动分类，再人工复核截图：Reuters 在容器 headful 下首响 401，但正文随后渲染出来，改判为 ✅（`results/probe/overrides.json`）。每个站点 3 次结果全部一致。

| 类别 | 站点 | Browser Run 默认 | Browser Run 普通 UA | 容器 headless | 容器 headful | 本机 Chrome（WARP） |
| --- | --- | --- | --- | --- | --- | --- |
| X | 账号主页 | ⛔ 403 | ✅ | ⛔ 403 | ✅ | ✅ |
| X | 实时搜索 | ⛔ | 🔒 跳登录 | ⛔ | 🔒 | 🔒 |
| X | 登录页 | ⛔ | ✅ | ⛔ | ✅ | ✅ |
| 新闻 | Reuters | 🧩 DataDome 401 | 🧩 | 🧩 | ✅ | 🧩 |
| 新闻 | Bloomberg | 🧩 PerimeterX 403 | 🧩 | 🧩 | ✅ | ✅ |
| 新闻 | CoinDesk | 🧩 Vercel 429 | 🧩 | ✅ | ✅ | ✅ |
| 新闻 | The Block | ✅ | ✅ | 🧩 CF 403 | ✅ | ✅ |
| 新闻 | Cointelegraph | ✅ | ✅ | ✅ | ✅ | ✅ |
| 交易所 | Binance 公告 | ✅ | ✅ | ✅ | ✅ | 🧩 AWS WAF |
| 交易所 | OKX 公告 | ✅ | ✅ | ✅ | ✅ | ✅ |
| 交易所 | Bybit 公告 | ⛔ 连接挂起 | ✅ | ⛔ HTTP/2 重置 | ✅ | ✅ |
| 交易所 | Coinbase blog | ✅ | ✅ | 🧩 CF 403 | ✅ | ✅ |
| 交易所 | Hyperliquid Medium | 🧩 CF 403 | 🧩 | 🧩 | ✅ | ✅ |
| 研报 | Messari | ✅ | ✅ | ✅ | ✅ | ✅ |
| 研报 | Glassnode Insights | ✅ | ✅ | ✅ | ✅ | ✅ |
| 研报 | DefiLlama | ✅ | ✅ | 🧩 CF 403 | ✅ | ✅ |
| 研报 | CoinGecko | ✅ | ✅ | 🧩 CF 403 | ✅ | ✅ |
| 研报 | TradingView | ✅ | ✅ | ✅ | ✅ | ✅ |
| | **正常（✅）** | **10** | **14** | **8** | **17** | **15** |

✅ 正常 · 🧩 验证页 / 挑战页 · ⛔ 直接拒绝或连接不通 · 🔒 跳登录（站点正常策略）

各组指纹（每组首访采集）：

| 组 | UA | `navigator.webdriver` | 屏幕 | WebGL | 出网 |
| --- | --- | --- | --- | --- | --- |
| Browser Run 默认 | `HeadlessChrome/152` | true | 1280×720 | SwiftShader | 104.28.x NRT |
| Browser Run 普通 UA | `Chrome/152` | true | 1280×800 | SwiftShader | 104.28.x NRT |
| 容器 headless | `HeadlessChrome/156` | false | 1280×800 | SwiftShader | 104.28.x KIX |
| 容器 headful | `Chrome/156` | false | 1280×800 | 无 | 104.28.x NRT |
| 本机 | `Chrome/157`（macOS） | true | 1280×800 | Apple M2 Pro | WARP SG |

读法：

- **UA 里的 `HeadlessChrome` 是第一扣分项**：X 和 Bybit 只要看到它就拒，去掉后 Browser Run 多通 4 站。
- **Browser Run 有一部分拦截是换 UA 也去不掉的**：普通 UA 下仍有 4 站弹验证（DataDome、PerimeterX、Vercel、Cloudflare 各一家）。而容器 headful 的出网同样是 104.28.x，这 4 站却全都放行。所以拦截原因不在 IP 段，而在 Browser Run 自身的特征。官方明说 Browser Run「always identified as bot traffic」，每个请求都带改不掉的 `cf-brapi-devtools`、`Signature-Agent`、`Signature`（Web Bot Auth）（[文档](https://developers.cloudflare.com/browser-run/reference/automatic-request-headers/)），本轮测试页也收到了这些头。
- **容器 headless 不如 Browser Run**：6 个 Cloudflare 托管站对它弹挑战，却放行了 Browser Run。可能是 Cloudflare 对自家已签名的 Browser Run 有区别对待，这一点未验证。
- 本机组的两次验证页（Reuters 的 DataDome、Binance 的 AWS WAF）说明 WARP 出口本身也会被部分站点挑战。

## 5. 底座选择

**推荐：持久浏览器的底座用容器内 headful Chromium（Xvfb）+ 磁盘 profile，登录态额外用 `storageState` 导出到所有者侧做备份。Browser Run 不作为持久浏览器的底座。**

| 维度 | Browser Run | 容器 headful Chromium |
| --- | --- | --- |
| 可达性（18 站） | 普通 UA 下 14；Cloudflare 托管站和 DataDome / PerimeterX 站拦不掉，因为 Browser Run 被平台强制标为 bot | 17 |
| 跨会话登录态 | 只能靠 `storageState` 导出 / 导入；会话随时可能关（空闲最多 20 min、发版），没导出就丢 | 磁盘 profile + snapshot 天然持久（会话 cookie 除外），也能用 `storageState` |
| 接管 | 自带 Live View + handoff，零运维 | 要自建 noVNC（本轮已验证：x11vnc + websockify 经 DO WebSocket bridge 可用）或 Realtime SFU 推流 |
| 云端登录 X（Google） | 失败：Google 拦截 | 失败：Google 放行，X 报 `Unsupported provider` |
| 成本（按 SIGLA-2157 估算） | 最低，约 $5.4–7.4/用户/月（每天 2 h） | 更高，容器常驻，约 $8.5/用户/月 |
| 运维 | 不用维护镜像 | 要维护镜像，冷启动 2.5–3.5 s（镜像已缓存时） |

这个结论推翻了「云电脑第一版能力范围」里「底座优先 Browser Run」的预设。原预设的前提是「自带 Live View + handoff」，但反爬实测显示 Browser Run 被平台强制标为 bot，这一点改不了；交易用户常看的新闻站（Reuters、Bloomberg、CoinDesk）和 Hyperliquid 自己的 Medium 都打不开。Browser Run 仍适合轻量 web 工具这类「抓公开页面、对站点友好」的场景（本 map 范围外）。

## 6. 对 map 的影响

- 「云电脑的安全边界」要裁的新输入：
  - 登录态在所有者侧怎么存（`storageState` 里有 `auth_token` 这类长期凭据）。
  - 每步操作后导出带来的写入频率。
  - 接管页（noVNC 或 Live View）的访问令牌形态，本轮用的是 URL 参数换 cookie。
- 「原型：三端实时画面与接管体验」：如果底座选容器，接管通道就从 Live View 换成自建 noVNC 或 SFU。
- 新的未知项（建议写进 fog）：
  - 云端浏览器里 SSO 登录失败的根因，以及换装品牌 Chrome 能不能解决。
  - 账号密码登录 X 是否可行。
  - 登录态在数据中心 IP 上的长期有效期（天级）。
  - 住宅 IP 对照组。

## 清理

- 已删：Worker `sigla-spike-browser`、容器应用 `sigla-spike-browser-spikebrowser`，以及镜像仓库里的 `wrangler-*`、`rootfs-snapshot-*`、`rootfs-set-*` 三个标签。核对过 `containers list` 和 `containers images list`，两者都为空。
- Browser Run 会话都设了 `keep_alive`（≤ 20 min），到期自动关闭。
- 本机临时 Chrome profile、导出的 X 登录态、Live View 链接、网络监听日志都已从 scratchpad 删除。🔴 测试 X 账号的会话 token 曾进入 Browser Run 和容器，建议在 X 设置里登出这个账号的其他所有会话。
