# 接管页同站子域内嵌实测（SIGLA-2180）

- 日期：2026-11-09（UTC 约 03:00 – 03:40）。
- 父 map：SIGLA-2154「Bot 云电脑（Computer）系统设计」。要回答的问题：接管页放在 App 的同站子域上，能否在 web / desktop / mobile 里内嵌并正常工作；决定「原型：三端实时画面与接管体验」（SIGLA-2163）的「接管放在查看器里」能否成立，以及 ADR-0256 §11 要不要补写「独立 origin = 同站子域」。
- 环境：账户 Sigla；临时 Worker `sigla-spike-takeover`（接管页 origin + 签票 API + `Hub` DO 挂容器）和 `sigla-spike-app`（App 页），都已删除，见文末。wrangler 4.148.0，compat date `2026-07-20`，`scheduling_policy: "durable_object"`。容器镜像：`debian:bookworm-slim` + Xvfb / fluxbox / xterm / x11vnc / websockify / noVNC（780 MB，`lite`）。
- 客户端：Chrome 156（ego-browser，macOS）；Mobile Safari，iOS 26.5（iPhone 17e 模拟器）；Electron 44.7.2（Chromium 152），`app://` 的注册方式与 `apps/desktop/src/main/protocol.ts` 相同（`standard` + `secure` + `supportFetchAPI` + `corsEnabled`）。
- spike 代码不进主干。证据在 `results/`：服务端事件日志（每次兑换 / 页面 / websocket 请求是否带 cookie，以及 `Sec-Fetch-Site`）和截图。

## 域名替代（偏差）

票面设想用 `computer.sigla.pro`。在 sigla.pro 正式 zone 上建临时子域属于 DNS 变更，被拦，因此改用两个 workers.dev 子域：

- App：`sigla-spike-app.forsigner.workers.dev`
- 接管页：`sigla-spike-takeover.forsigner.workers.dev`

`workers.dev` 在 Public Suffix List 上，因此两者的 registrable domain 都是 `forsigner.workers.dev`，与 `sigla.pro` / `computer.sigla.pro` 是同一种同站子域关系。浏览器实际发出的 `Sec-Fetch-Site: same-site` 证实了这一点（`results/02-events-round2.json`）。跨站对照页用 `http://localhost:8765`。大佬裁定不再到正式子域复测。

## 方法

1. App 页跨 origin 调用 `/api/ticket?variant=…` 签发一次性 ticket（60 s，兑换一次即失效；重放返回 401），模拟 apps/bot 签票。
2. App 页把 iframe 指向 `<接管页>/takeover?t=<ticket>`。接管页兑换后，在 302 响应上 `Set-Cookie`，再跳到 `/view`。`/view`、noVNC 页面和 websocket 握手都只认 cookie，没 cookie 返回 401。cookie 有四种变体：`strict`（ADR-0256 §11 原文：`HttpOnly; Secure; SameSite=Strict`）、`lax`、`none`、`chips`（`SameSite=None; Partitioned`）。每种变体用不同的 cookie 名，第二轮每个用例前都清空 cookie。
3. websocket 经 DO 进容器，测两条路线：A = `getTcpPort(6080).fetch()` 透传给容器里的 websockify；B = DO 自己用 `WebSocketPair` 桥接 `getTcpPort(5900).connect()` 裸 TCP。
4. 凡是能出画面的用例，都在远程 xterm 里输入 `echo typed-from-…` 并截图，确认接管输入能到达远端。

第一轮的数据有两处问题，不作为结论依据（`results/01-events-round1-contaminated.json`）：四种变体共用一个 cookie 名，前一个用例的 cookie 被带进后一个用例；noVNC 静态资源经容器提供时挂死（见下文坑 1）。结论全部取自第二轮。

## 结论

| 客户端 / 形态 | 判定 | Strict（ADR 原文） | Lax | None | CHIPS | 画面 + 输入 |
| --- | --- | --- | --- | --- | --- | --- |
| Chrome，同站子域 iframe | `same-site` | ✅ | ✅ | — | — | ✅ 出画面，输入回显（`shot-chrome-1-typed.jpg`） |
| iOS Safari，同站子域 iframe | `same-site` | ✅ | ✅* | ✅* | ✅* | ✅ 出画面，经 noVNC 侧栏键盘输入可达（`shot-ios-1-typed.jpg`） |
| iOS Safari，顶层打开接管 URL（代替 RN WebView） | `same-site` | ✅ | — | — | — | ✅ 全屏 xterm，输入可达（`shot-ios-3-typed.jpg`） |
| Chrome，跨站对照（localhost） | `cross-site` | ❌ | — | ✅ | ✅ | None / CHIPS 能出画面 |
| iOS Safari，跨站对照 | `cross-site` | ❌ | — | ❌ | — | 不出画面（ITP 拦第三方 cookie） |
| Electron，`app://` 渲染层内的 iframe | **`cross-site`** | ❌ | ❌ | ✅ | ✅ | None / CHIPS 能出画面（`shot-electron3-iframe-none.jpg`） |
| Electron，`app://` 顶层导航过去 | `cross-site` | ❌ | — | — | — | — |
| Electron，主进程直接 `loadURL` 接管 URL（独立 WebContentsView 形态） | `none` | ✅ | — | — | — | ✅ 出画面，输入回显（`shot-electron3-direct-strict-typed.jpg`） |

\* 第一轮结果。第一轮 iOS 用例按顺序执行，此前没有残留 cookie，只是当时 noVNC 没出画面。Strict 两轮都通过。

1. **web：同站子域 iframe 成立，ADR-0256 §11 的 Strict cookie 原样可用。** Chrome 和 iOS Safari 都把 `computer.<站点>` 嵌在 `<同站点>` 的 App 里判为 same-site。ticket 经 URL 兑换后，HttpOnly / Secure / SameSite=Strict 的 cookie 在 iframe 内写入成功，后续页面和 websocket 握手都带上了。跨站对照里 Strict 不带，ITP 下 Safari 连 None 也不带。所以「独立 origin」必须是**同站子域**，不能是另一个可注册域名。
2. **desktop：渲染层（`app://`）里的 iframe 不成立。** `app://sigla` 被注册为 `standard` + `secure`，但 scheme 不同，与 https 站点不同站（schemeful same-site），Strict / Lax 都不带。None / CHIPS 能用，但这等于为 desktop 单独放宽 cookie 并依赖第三方 cookie 策略，不推荐。**可行方案：主进程用独立的 `WebContentsView` 直接加载接管 URL**（浏览器发起，`Sec-Fetch-Site: none`），叠放在查看器区域，Strict 照常可用、端到端跑通。视觉上仍然「在查看器里」，只是实现上由原生视图承载，不是 DOM iframe。渲染层通过 preload 告诉主进程视图的位置和尺寸。
3. **mobile：原生 WebView 顶层加载接管 URL 即可。** mobile 壳是原生 RN，查看器本来就是原生界面，接管区域放一个 WebView 直接打开 `…/takeover?t=…`，属于顶层导航，cookie 是第一方的。用 iOS Safari 顶层打开作为近似（同为 WebKit，ITP 规则相同），Strict 带上、画面和输入都通。**未直接测** RN `react-native-webview` 与 Android WebView，也没在 iPhone 真机上测；实现首刀要在真 App 里补验（大佬裁定用 Safari 近似）。
4. **websocket 经 DO 成立（路线 A）。** `getTcpPort(6080).fetch(request)` 原样透传 Upgrade，返回 101，三端都出了画面，输入能到达远端。握手阶段的 cookie 校验在 Worker 里完成，没 cookie 返回 401。路线 B（DO 自己桥接 VNC 裸 TCP，省掉 websockify）：curl 握手返回 101，但浏览器里一直停在 Connecting，DO 侧没记到回传字节。补上子协议头后仍不通，根因未查，留给实现阶段；首刀用路线 A。

## 设计含义

- ADR-0256 §11 补写：「接管页 origin = App 同站下的独立子域（`computer.sigla.pro`；testnet 也挂在 `sigla.pro` 下），cookie 维持 Strict」。web 走 iframe；desktop 由主进程 `WebContentsView` 承载；mobile 由原生 WebView 顶层加载。三端都「在查看器里」，不开独立窗口或新标签。
- web CSP 要改：App 的 `frame-src` 现为 `'self' blob:`（`apps/web/scripts/content-security-policy.mjs`），需加上接管 origin；接管页自己设 `frame-ancestors` 只放行 App 的 origin。desktop 走原生视图，不涉及渲染层 CSP。
- noVNC 前端（或以后自研的查看器前端）是静态资源，**由 Worker / CDN 提供，容器只承载 websocket**。
- 远程桌面的状态跨接管会话留存：前一次会话输入的内容，下一次连上时仍在屏幕上。本轮 x11vnc 以 `-shared` 启动，多个查看者同时连接的行为没有测过；「同一时刻只有一个人接管」要在 DO 层用会话控制实现，不能依赖 VNC 本身。

## 坑

1. 🔴 **经 DO → 容器提供静态资源，并发时会挂死。** noVNC 页面一次并发拉几十个模块，每个请求都经 DO 转到容器里的 websockify 静态服务器，请求全部挂起不返回。随后那个 DO 实例卡死：新部署之后它仍报 `The RPC receiver does not implement the method`（还在跑旧代码），只能换 DO 名绕开。改为 Worker assets 提供静态资源后恢复正常。实现时，凡是从 DO 访问容器端口的探测都必须设超时（`AbortSignal.timeout`），静态资源不要经过容器。
2. DO RPC 返回 `ctx.container.exec()` 的结果对象会抛异常（对象不可序列化），Worker 侧得到 1101。要先在 DO 内取出 stdout，再返回纯数据。
3. Electron 默认在所有窗口关闭时退出应用，脚本里循环创建、销毁窗口时要先挂 `window-all-closed` 监听。
4. iOS Safari 里点击远程画面不会弹出软键盘，要用 noVNC 侧栏的键盘按钮。自研查看器要提供显式的「键盘」按钮（与 SIGLA-2179 的画幅实测一起看）。

## 清理

- 已删除 Worker `sigla-spike-takeover`、`sigla-spike-app`，已删除容器应用 `sigla-spike-takeover-hub`（删 Worker 不会连带删除它，要单独删）和镜像 tag `sigla-spike-takeover-hub-desktop:wrangler-mw8ob6qv`。`containers list` 与 `containers images list` 中已无 spike 条目，本地 Docker 镜像也已删除。
- 未改动 sigla.pro 的 DNS。部署凭据同 SIGLA-2158：用 `cf` CLI `default` profile 的 OAuth token，并配合隔离的 `XDG_CONFIG_HOME`。
