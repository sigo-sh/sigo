---
status: accepted
---

# 一台电脑一个环境服务

一台电脑上现在有两个服务端在做同一件事。桌面主进程按 [ADR-0006](./0006-desktop-hosted-companion.md) 的「工作台直连 core」自己连 core、算 Agent 投影、裁决接管、写 Inbox 标记、经中继打开其他电脑；同机托管的 Companion 又把这些全做一遍。两边靠宿主消息同步「谁在接管、谁在看」。结果是两份状态可能不一致，接管冲突有两个裁决者，`notifications.sqlite` 有两个写入者。再加上 `sigo start` 的本机浏览器页面，就会有第三个入口。

由 SIGO-158 分阶段落地（SIGO-159 至 SIGO-170）。

## 决定

- **Companion 是这台电脑唯一的环境服务。** 它持有 core 连接与 core 选择、Agent 投影、TerminalControl（接管与查看状态的唯一裁决者）、Inbox 标记、仓库投影、终端重跑、布局读写、Access、中继连接和推送。桌面窗口、本机浏览器、托管 Web、手机都是它的客户端。
- **Electron 主进程只持有原生壳能力**：窗口与标题栏、菜单快捷键截获、托盘、开机自启、深链、系统通知，以及 Companion 进程的生命周期（`CompanionHost`）。主进程不再创建 `CoreSessions`、`AgentProjection`、`TerminalControl`、`InboxMarks`、`RepositoryProjector`、`TerminalReruns` 或跨电脑转发。宿主消息只保留就绪、停止、状态；接管、查看、焦点、在场同步消息删除。「工作台在看哪个终端」「最后聚焦的终端」「桌面在场」改由桌面窗口作为普通客户端经 API 上报。
- **一份 API、两类身份、三种传输。**
  - 工作台 API 只有一份实现，形状是 `Request → Response`，流式回复用 `ReadableStream`。处理函数从传输层拿到已认证的身份，据此决定 holder 和权限，不感知传输。
  - 身份：**本机主人**（桌面窗口靠进程边界证明，本机浏览器靠本机凭据，拥有全部权限，含 `AccessPolicy` 与设备管理）；**受信设备**（Access 的设备钥与 AccessSession，权限与现在一致）。
  - 传输都是薄适配层，不含业务逻辑：**桌面协议**（`sigo-local://` handler 把请求转给 utility process 里的 Companion）、**loopback HTTP**（Companion 的 `127.0.0.1` 监听，同时服务 API、本机认证端点和 Web 静态资源）、**中继隧道**（现有路径不变）。桌面协议的转发方式由 SIGO-162 实测后选定为「主进程以本机凭据访问 loopback」，见下文「桌面协议怎么转发」。
- **能力归属只有一条规则**：环境能力进 Companion API，所有客户端可用（终端目录、画面流、输入、接管、新建、重跑、布局、Inbox 流与标记、仓库投影、core 选择与连接日志、Companion 状态、设备管理与 `AccessPolicy`、添加手机签码、挂账号、首次启动引导状态）；原生壳能力进 Host 接口，仅桌面有。`window.desktopWorkbench` 里属于环境能力的方法全部移进 API，剩下的收成窄的 Host 接口。
- **本机认证**：只监听回环地址。Companion 每次启动生成高熵本机凭据（`sigo start` 与桌面托管每次轮换；`pnpm dev` 在开发 Companion 自动重启之间沿用同一份 secret，已打开页面的本机主人 cookie 继续有效，开发入口退出即作废），写入状态目录内 0600 文件；一次性 token 换 HttpOnly、SameSite=Strict 的 cookie（cookie 名带由状态目录派生的实例标识，多个本机实例互不覆盖），页面随后从地址栏清掉 token。所有本机请求校验 `Host` 为回环地址加端口，非 GET 校验 `Origin`，否则 403。落地（SIGO-160）：凭据文件 `local-credential.json`；token 在 `POST /api/local/session` 兑换；本机直连的 `/api/*` 只认本机主人 cookie，没有就 403，受信设备只经中继隧道进来（隧道转入的请求带 Companion 内存里的隧道密钥，凭它走 Access 的会话与证明）；本机主人接管各端显示「这台电脑」，每次兑换是一个独立的接管范围。
- **查看其他电脑只有一套客户端**：Web 的中继客户端（设备钥存 IndexedDB，不可导出），桌面、本机浏览器、托管 Web 共用。桌面主进程删除 `RemoteComputers` 与 safeStorage 设备钥，账号 Bearer 仍只在主进程，见下文「桌面怎么复用 Web 的中继客户端」。
- **本机页面登录账号**（SIGO-163）：Sigo 服务的浏览器来源允许列表在 `SIGO_WEB_ORIGIN` 之外接受回环来源（`http://127.0.0.1`、`http://localhost`，任意端口，RFC 8252 §7.3）：CORS、better-auth 受信来源、中继浏览器隧道和客户端元数据判定同一条规则（`isAllowedWebOrigin`）。本机页面用标准 OAuth 跳转登录，起点带 `?origin=<本机页面>`，落点随 OAuth state 存在服务端，交接页只落回该回环来源或 `SIGO_WEB_ORIGIN`。壳里的 `<meta name="sigo-local-service">` 给出这台电脑所用的服务。挂账号是本机主人专用接口 `/api/account/link`（与 `sigo login` 同一实现，挂上后 Companion 自己重连中继）：本机页面不带会话，走设备码；桌面主进程带上 PKCE 登录换来的账号会话（`bearer`），Companion 只用它登记这一次，不落盘、不注销。桌面因此不再直写环境链接，也不再用宿主消息让托管子进程重连中继，命令行 Companion 在服务时挂账号同样立即生效。代价：同机任何进程都能在某个回环端口上接住一次登录交接，与原生应用的回环重定向同一威胁模型；多用户共享一台电脑不在范围内。
- **契约测试是收敛的安全网**：同一组工作台 API 用例按「传输 × 身份」参数化，跑在每一种传输上（`tooling/tests/workbench-contract.spec.ts`）。传输之间的行为差异必须在那里显式标注偏差和后续票号，消除后删掉标注。

## Host 接口

`window.desktopWorkbench`（Web 里的类型是 `DesktopWorkbench`，经 router context 的 `host` 读）是 Host 接口。判据只有一条：**这件事离开 Electron 主进程还能不能做**。能做的是环境能力，进 Companion API；做不了的才进 Host。定稿时它包含：

- **原生壳**：`titleBar`（macOS 无系统标题栏时页面给红绿灯留位）、`onShortcut`（主进程截获的菜单快捷键）、`loginItem` / `onLoginItemChange`（系统登录项）、`onCompanionChange`（`CompanionHost` 托管的 utility process 在服务与否，窗口据此重连终端流）。托盘、深链、系统通知只在主进程内部，不需要暴露给窗口。
- **桌面账号会话**：`account` / `signIn` / `cancelSignIn` / `signOut` / `onAccountChange`、`environments`、`relay.{credential, grant}`、`addDeviceLogin.{issue, cancel}`，以及 preload 参数 `service`、`deviceName`。SIGO-158 收尾 review 复核后维持这一裁定：这些 IPC 留在 Host，不挪进 Companion API。保留在 Host 的理由：桌面登录是 PKCE 加深链（`sigo://` 回调只有主进程收得到），账号 Bearer 用 safeStorage 存在主进程、不进渲染进程。这几条 IPC 都是「主进程拿 Bearer 代办一件窄事」：`environments` 读「我的电脑」，`relay-credential` 只回 15 分钟的中继放行 JWT，`relay-grant` 只为渲染进程的设备公钥代签一次性 grant，`addDeviceLogin` 只签「添加手机」二维码里的一次性登录交接。它们不是环境能力：账号会话属于这台电脑上的桌面 App，不属于 Companion，本机浏览器有自己的账号会话（页面里的 Bearer），手机也有自己的。挪进 Companion API 会让一个浏览器页面能借本机主人身份用桌面的账号会话，而改成把 Bearer 交给渲染进程会让任何渲染进程漏洞拿到长期账号凭据，两种都比现在差。
- **主进程不读写环境状态目录**：环境 id、挂账号状态都经本机主人 API 问 Companion（`/api/environment`、`/api/account/link/status`），挂账号把账号会话交给 `/api/account/link`；桌面主进程不依赖 `@sigo/environment/server`（边界规则拦截）。设备名（`deviceName`）是这台电脑的主机名，主进程自己读。
- **不在 Host 里的**：本机环境 id 写在 SPA 壳的本机环境标记（`<meta name="sigo-local-environment">`）里，桌面协议托管的页面与 Companion 托管的本机页面同一种，Web 据此判定「有本机环境连接」；core 选择、连接日志、Companion 状态、首次启动引导、设备管理、添加手机的 ticket、接力上报都已是本机主人 API。

Web 壳因此只按两个正交维度分支：「有没有本机环境连接」决定本机电脑怎么连（有就走同源 `/api`，桌面窗口的同源请求由协议转给 Companion，本机浏览器直连回环），「有没有 Host」只决定原生壳能力和账号材料从哪来。不再有 `shell === "desktop"` 判断，也不再有桌面专用的本机传输：协议只把字面的 `/api/…` 原样转给 Companion，原来的 `/api/computers/<本机>/…` 改写一并删除。

**快捷键**：登记表只有一份（`@sigo/keymap`）。桌面由主进程在页面之前截获（菜单与 `before-input-event`）后经 `onShortcut` 发来 id；浏览器在 `window` 的 capture 阶段匹配，赶在终端之前拦下登记过的组合，没登记的按键照常进终端。浏览器拦不住的组合不拦：⌘T、⌘W 由浏览器保留，⌘, 留给浏览器设置，这三项在浏览器里改走 ⌘K 动作、标签栏和菜单。

## 取代与修订

- 取代 [ADR-0006](./0006-desktop-hosted-companion.md) 的「工作台直连 core」一条。不登录也能看本机终端的承诺不变，改由本机主人身份经 Companion 实现；Companion 崩溃时画面短暂断开，宿主重启后页面自动重连。同时修订其「单实例」一条：命令行的 Companion 先在运行时，桌面直接连它（见下文）。另修订其 A1、A2：桌面登录不再在主进程调用 `linkEnvironmentToAccount`、也不再由宿主调 `refreshRelay()`，改经 `/api/account/link` 交给 Companion（见上文「本机页面登录账号」）。
- 取代 [ADR-0002](./0002-accounts-and-relay-replace-invites.md) 第 8 条中「删除 Companion 本机 Web 界面」与「桌面直接发现本机 core 的路径不经过 Access」的部分：恢复本机页面，但不恢复配对，靠回环监听加本机凭据；桌面经 Companion 以本机主人身份看本机。
- 修订 [ADR-0011](./0011-web-on-tanstack-start-spa.md)：协议 handler 不再直接处理工作台接口，只把 `/api/…` 原样转给 Companion；router context 从壳的种类改为本机环境连接与 Host 两个维度；`/api/computers/$environmentId/*` 删除。静态托管与 `/api/` 保留前缀不变。

## 契约测试暴露的现存差异（SIGO-159）

| 差异                                                                                                       | 状态                                                |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| 请求体超过 4096 字节：桌面协议 413；loopback 进路由后因缺证明回 403；中继隧道在 Companion 一侧直接关掉隧道 | 已修：loopback 与中继统一回 413 `payload_too_large` |
| 超限请求体的 413：桌面协议是空体，Companion 是 JSON `payload_too_large`                                    | 已消除（SIGO-162）：桌面协议转发 Companion          |
| 桌面协议没有 `/api/inbox`（以及快速回复、`/api/inbox/open`、推送登记），回 404                             | 已消除（SIGO-162）                                  |
| 桌面协议只服务当前窗口，无法与其他客户端在同一裁决者下争抢；桌面与设备的争抢靠宿主同步消息转告             | 已消除（SIGO-162）：多客户端用例对桌面照常运行      |
| 中继隧道只放行两段路径，三段的本机主人端点（如 `/api/access/devices/revoke`）经隧道直接断开                | 已修（SIGO-166）：放宽到三段，回 403 `owner_only`   |

## 桌面协议怎么转发（SIGO-162 实测）

选 **主进程以本机凭据访问 loopback**：主进程读状态目录里的本机凭据，每个工作台窗口兑换一个本机主人会话（独立的接管范围，cookie 只留在主进程），`sigo-local://workbench/api/…` 原样转给 Companion 的 `127.0.0.1` 监听，回复（含流体）原样交回窗口。实现在 `apps/desktop/src/companion-client.ts`（Electron 无关，`node:http` 专用长连接池，不走环境变量代理）与 `workbench-protocol.ts`。

| 维度             | MessagePort 流式转发                                                 | loopback（采用）                                                                  |
| ---------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 往返延迟         | 微基准 p50 0.065 ms / p95 0.098 ms / p99 0.132 ms                    | 微基准 p50 0.127 ms / p95 0.229 ms / p99 0.426 ms                                 |
| 取消语义         | 要自己定取消消息；流没有背压，需另做额度控制                         | 放弃回复流体或窗口关闭即断开连接，Companion 沿用 HTTP 的断开即释放、按 drain 背压 |
| 处理入口         | Companion 要把 Node req/res 处理抽成 `Request → Response` 第二套入口 | 与本机浏览器同一套 HTTP 入口、同一套 Host / Origin / 本机主人校验                 |
| 命令行 Companion | 只能连本宿主托管的 utility process；命令行运行时还得另走 loopback    | 同一条路径直接连命令行运行的 Companion（SIGO-164）                                |

微基准：Electron 45.4.1 主进程 ↔ utility process，模拟「发输入 → 流上收到回显」，每种 2000 次 × 3 轮（`node`/macOS 本机，2026-11-28）。loopback 每次多约 0.1 ms，远低于 2 ms 预算，换来单一处理入口和完整的取消、背压语义。

端到端按键回显（`tooling/accept/desktop-echo-latency.ts`，SIGO-295 随旧查看流删除：工作台窗口经协议接管跑 `cat` 的隔离终端，每次发一个短记号加回车、从查看流等到回显，每轮 500 次、前 50 次预热不计；改动前后交替各 5 轮、合并 2500 次算分位数。2026-11-28 本机，系统负载约 10，渲染进程计时精度 0.1 ms）：

| 版本                                     | p50    | p95    | p99    | 各轮 p95     |
| ---------------------------------------- | ------ | ------ | ------ | ------------ |
| 改动前（主进程直连 core）                | 0.4 ms | 1.2 ms | 2.4 ms | 0.5 – 1.8 ms |
| 改动后（主进程 loopback 转发 Companion） | 0.8 ms | 1.8 ms | 3.5 ms | 1.5 – 2.5 ms |

p95 增加 0.6 ms，在 2 ms 预算内。多出来的是一跳进程间往返（主进程 ↔ utility process），系统负载高时这一跳对调度更敏感（负载约 50 时同一脚本测到改动后 p95 明显变差，改动前也变差），复测请在空闲机器上交替跑。

命令行 Companion 先在运行时（SIGO-164），桌面启动前先凭状态目录里的本机凭据经 loopback 读 `/api/companion`，确认它在服务就直接进入 `external`，不起 utility process 去抢锁；没确认到（凭据缺失、连不上、超时 2 秒）才起子进程，子进程拿不到单实例锁时回报 `already-running` 后退出，同样进入 `external`。`external` 时：工作台照常经本机凭据连命令行的 Companion，托盘和设置写「Companion 由命令行运行」，桌面不负责它的生命周期，退出桌面也不停它。主进程盯住持有者进程，它退出（锁随之释放）就转入 `restarting` 并立即接手托管，工作台据这次「不在服务 → 在服务」重连终端流；另有 60 秒兜底复查防进程号复用（先走同一个确认，仍在服务就不起子进程）。反向（桌面先起）仍由单实例锁拒绝命令行。

宿主消息只剩生命周期（`ready`、`stop`、`already-running`）；`refresh-relay` 已删除，挂账号后由 Companion 自己重连中继。core 选择、连接日志、Companion 状态与首次启动引导已是本机主人 API（`/api/core`、`/api/core/select`、`/api/core/log`、`/api/companion`、`/api/onboarding`、`/api/onboarding/complete`，SIGO-165），桌面只剩 Host 事件 `onCompanionChange(serving)` 报 utility process 的生命周期。设备管理与「添加手机」的 ticket 已是本机主人专用的 `/api/access/*`（SIGO-166）：受信设备调这组端点一律 403 `owner_only`，仍用带证明的 `/api/devices`、`/api/policy`；本机主人调设备端点 403 `device_only`。「添加手机」二维码里的一次性登录交接属于账号会话，账号会话在哪里就由谁签：桌面在主进程（Host 的 `addDeviceLogin`），本机浏览器在页面自己的账号会话。「工作台在看哪个终端」就是窗口自己的查看流；「最后聚焦的终端」由窗口经 `POST /api/handoff/focus` 上报（Companion 重启后按原起点补报）；「电脑是否离开」由主进程按 powerMonitor 经 `POST /api/handoff/presence` 上报。这两个接口只对本机主人开放。

## 桌面怎么复用 Web 的中继客户端（SIGO-167）

桌面渲染进程打开账号下其他电脑时与本机浏览器走同一套代码（`environmentClient({via: "relay"})`、`readRemoteEnvironment`、`joinRemoteEnvironment`）；本机仍经工作台协议转 Companion。主进程删掉 `RemoteComputers`、safeStorage 设备钥和 `remote-computer-retry` IPC；协议不认电脑段，指向别的电脑的请求到不了任何一台远端（SIGO-170 起原样转给本机 Companion，按未知接口回 404）。四处取舍都按最小放行：

- **账号 Bearer 不进渲染进程。** 中继客户端要三样账号材料：「我的电脑」里的环境公钥（已有 IPC `account-environments`）、中继放行隧道的账号 JWT、为设备公钥代签的 BootstrapGrant。Web 用 `RelayAccount` 端口取这三样，浏览器实现直接带 localStorage 里的 Bearer 请求账号服务，桌面实现（`features/desktop/host-relay-account.ts`）经两个新 IPC 请主进程代办：`relay-credential` 只回 JWT（15 分钟，只能开中继隧道，不能当账号会话或 AccessSession 用）或 null；`relay-grant` 先校验环境 id 与 P-256 公钥（`strict`，带私钥分量的拒绝），再回 `{grant}`（60 秒、一次性、绑定那台电脑与这把公钥）或 `{refused: "not_in_account"}`，不回错误详情。读写账号、删号、签「添加手机」码这些 Bearer 能做的事不开放给这条路径。渲染进程不直接请求账号服务，所以账号接口的 CORS 不用放行桌面来源。
- **中继只多认一个规范 origin。** 渲染进程的 WebSocket 带工作台页面的 origin `sigo-local://workbench`（`DESKTOP_WORKBENCH_ORIGIN`，与主进程注册协议用同一组常量）。中继浏览器隧道按整串比较，同 scheme 的其他主机、带端口、带路径、大小写变体都 403；主进程不再开中继连接，原来给它的 `sh.sigo.desktop://` 一并删除。Origin 只挡网页借浏览器开隧道，真正的放行仍是账号 JWT、环境 id 归属与端到端加密握手（非浏览器客户端能伪造任何 Origin，这条不改变）。中继要先于桌面升级部署；旧桌面连新中继会被 403，这是「不写兼容层」的代价。
- **CSP 只放行所配服务的中继 WebSocket。** 工作台页面的 `connect-src` 是 `'self'` 加 `wss://<服务主机>`（本地开发的 `http://127.0.0.1` 服务对应 `ws://`）；不放行 https 抓取，没配服务时不放行任何外部连接。
- **设备钥跟着 session 分区。** 设备钥是渲染进程所在分区（`persist:sigo-workbench`）IndexedDB 里不可导出的 `CryptoKeyPair`，按 `device:<服务>:<环境 id>` 分开；分区名或协议 origin 一变就按新设备重新接入。兑换 grant 时自报 `{name: 这台电脑的主机名, kind: "computer"}`（preload 参数 `--sigo-device-name`），不用按 User-Agent 猜的「Chrome · macOS」。

升级时主进程启动即删 `userData/remote-devices.bin`，不迁移：桌面在各电脑上按新设备经 grant 接入一次，那台电脑照常提示「新设备已连接」，旧设备记录留在设备列表里由用户撤销。原来主进程里「被拒 5 分钟内不再接入」的记忆改成侧栏查询在被拒后停止轮询，组头「重试」清掉等待中的批准再重读，与本机浏览器同一行为。

## 考虑过的方案

- **保留双服务端，只补同步消息**：每加一种状态就要多一组宿主消息，裁决者仍有两个，第三个入口（本机浏览器）会让同步矩阵再扩大。不采用。
- **本机浏览器页面由桌面主进程提供**：服务器上没有桌面 App，需求不成立。
- **本机页面恢复配对**：回环监听加本机凭据已足够证明「本机主人」，配对只会把旧的邀请码流程带回来。

## 后果

- 一台电脑上只有一份环境状态，宿主同步消息和主进程的重复服务全部删除；新增接口只写一次，三种传输自动获得。
- 桌面画面多一跳进程间通信，验收要求按键回显往返 p95 增加不超过 2 ms。
- 桌面已有的跨电脑设备钥在升级时失效一次，按新设备重新经 grant 接入，不写兼容层。
- 能力放哪里不再需要讨论：看它属于环境还是原生壳。
