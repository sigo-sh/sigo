# Sigla Bot 桌面节点（你的电脑）

地图：[Bot 桌面节点（你的电脑）系统设计](https://linear.app/forsigner/issue/SIGLA-2213)。本文汇总这张 map 的全部决策，每节链到定案的 ADR 或决策票。**规则以 ADR 为准**，本文只做汇总，补实现要用的接缝与切片。术语见 [`contexts/bot/CONTEXT.md`](../../contexts/bot/CONTEXT.md) 中的「执行端」一组：执行端、桌面节点、云电脑、接入、执行器、动作确认、信任这台电脑、审批密钥、加固确认窗、GUI 操控、允许操控的 App、后台命令、本机审计日志、安全信号。界面上叫「你的电脑」；领域语言里不用单独的「设备」一词，它专指 users 的设备会话与设备 agent。

输入：产品文档 [Sigla 二期：你的电脑（桌面执行节点）](https://claude.ai/artifact/B2kXwzXJoVjRDWz7pFyGQF)，产品文档与本规格不一致的地方见 §13。一期规格：[`computer.md`](./computer.md)。

> **改向（2026-11-10，[ADR-0274](../adr/0274-bot-desktop-node-general-executor-with-action-confirmation.md)）**：从「分档最小授权 + 只在本机确认」改为对齐 OpenClaw Nodes / Grok Bot devices 的「通用执行器、能力全开、动作确认兜底、手机可批」。原方案中「本机确认」「首发范围」与三档边界的五份 ADR 已整份被 0274 取代（见 0274 Status），0261 / 0265 / 0267 / 0271 / 0273 部分修订。本文已按 0274 重写。
>
> **加固确认（2026-11-10，[ADR-0275](../adr/0275-bot-desktop-node-hardened-confirmation-against-synthetic-input.md)）**：SIGLA-2237 实测能借到 AX 的进程可点中网页 / 普通原生确认按钮。放宽类交互（允许一次 / 打开信任 / 添加审批手机）改由 main 原生加固确认窗收尾、只认硬件点击；模型子进程统一 disclaim spawn。§1 / §4 / §9 / §12 已按 0275 回写。
>
> **GUI 操控（2026-11-10，[ADR-0276](../adr/0276-bot-desktop-node-gui-control-via-signed-ax-helper.md)）**：推翻原先对 GUI 操控的排除，新增第四类能力 `gui`：AX 只授独立签名的 `Sigla GUI Helper.app`，只操作用户在本机加固确认后加入白名单的 App，随包底线硬拦（H3）按元素所属 pid 判定；Routine 不可用；首发之后的下一版发布。§0 / §1 / §3 / §4 / §5.6 / §6 / §7 / §9 / §11 / §12 / §14 已按 0276 回写。
>
> **后台命令与 Keychain 放开（2026-11-10，[ADR-0277](../adr/0277-bot-desktop-node-background-commands-and-keychain-open.md)）**：`desktop__run` 可带 `background: true` 启动**后台命令**（手机让 bot 驱动本机 coding agent，跑完唤起新 Run 回报）；Sigla 不内置、不适配任何 coding agent。SIGLA-2240 实测后 H2 放开 Keychain（Claude Code 可登录），同时补两处：Sigla.app 加拒 `process-exec`、main 防 Safe Storage 被删换钥。§0 / §3 / §4 / §5.2 / §5.4 / §5.5 / §6 / §7 / §9 / §10 / §11 / §12 / §14 已按 0277 回写。

🔒 不变量（推翻须写新 ADR）：

- 执行端永不签名，碰不到 agent 私钥与交易会话 token（ADR-0216 §5，ADR-0261 扩为「执行端层」）；由 H2 硬拦与打包加固保证（§5.2）。
- Sigla 的资金动作只走写管线（ADR-0218）；桌面动作自己的对外副作用由动作确认管（ADR-0274 §11）。
- 资金类网站在浏览器里只读（H1，§5.1）。
- GUI 操控只碰用户在本机加入白名单的 App，随包底线（Sigla、浏览器、系统安全面、交易所 / 钱包、终端 / IDE / 自动化类）白名单也加不进（H3，§5.6）。
- 执行端输出恒为污染（ADR-0256）。
- 手机批准由审批密钥签名，DO 只转发、伪造不了（ADR-0274 §5）。
- 「信任这台电脑」只能在这台电脑上打开，哪一端都能关（ADR-0262 §3 / ADR-0274 §4）。
- 放宽类交互（允许一次、打开信任、添加审批手机）只由 main 的加固确认窗收尾，只认硬件点击（ADR-0275）。
- 服务端只用 Cloudflare 技术栈；只做 macOS。

## 0. 范围

决策：[ADR-0274](../adr/0274-bot-desktop-node-general-executor-with-action-confirmation.md) §1 / §10。

| 类 | 能力 | 工具 |
|---|---|---|
| **浏览器** | 读写用户已登录的 Google Chrome（自研扩展 + `chrome.debugger` + Native Messaging） | `desktop__browser_tabs` / `browser_read` / `browser_screenshot` / `browser_act` |
| **文件** | 全盘读写（黑名单沙箱子进程） | `desktop__list_files` / `read_file` / `write_file` / `copy_to_computer` |
| **命令** | `zsh -lc` 执行任意命令（黑名单沙箱子进程，可联网）；可作**后台命令**运行至多 6 h（ADR-0277） | `desktop__run` / `command_output` / `command_stop` / `command_list` |
| **GUI**（下一版） | 经辅助功能树读写用户在本机加入白名单的 App（独立签名的 GUI helper 持 AX） | `desktop__app_list` / `app_read` / `app_act` |

- 浏览器 / 文件 / 命令同一版本发布，都在「允许 Bot 使用这台电脑」一个开关下。S1 测不通时 `files` / `shell` 顺延，浏览器先发（§12）。
- GUI 在首发之后的下一版发布，另需 App 白名单与 helper 的 AX 授权；上线闸 S16 / S17 只卡 GUI（ADR-0276 §1 / §10）。
- 每个动作默认要**动作确认**（§4）；用户在这台电脑上打开「信任这台电脑」后不再确认。两条硬拦（§5）不受信任影响。

不在本文：坐标级鼠标键盘控制（`--headed`、`mouse-*` / `drag` / `--xy`，ADR-0276 §2）、用户电脑作网络出口、代填密码或验证码、Windows / Linux、Chrome 以外的浏览器（map「Out of scope」）。

## 1. 拓扑与进程

决策：[ADR-0265](../adr/0265-bot-desktop-node-executor-process-isolation.md)（§2 / §5 被 0274 修订）、[ADR-0276](../adr/0276-bot-desktop-node-gui-control-via-signed-ax-helper.md) §9、[ADR-0262](../adr/0262-bot-desktop-node-identity-enrollment-and-revocation.md)；调研：SIGLA-2215 / 2217 / 2219。

```
客户端（web / desktop 渲染层 / mobile）── 线程流（已有）──► BotOwner DO（所有者 / Run / 线程 / 节点行 / 执行账本）
                                                             ▲  /ws?node=<nodeId>&ticket=（Hibernation，tag node:<id>）
手机 Sigla App ── 审批密钥（Secure Enclave）── 签批准 ─► DO 转发 ┤
Sigla.app（macOS）                                           │
  main ── safeStorage（agent 私钥）· 信任开关 / 审批公钥 / App 白名单（userData）· 加固确认窗 · 托盘 · 本机审计日志（独占写）
   │ XPC（audit token + 签名要求；main disclaim 起它）
   ├─► Sigla GUI Helper.app（独立签名、唯一持 AX；agent-desktop FFI；白名单 / H3 / secure 字段在此判定）
   │ MessagePort（接入码、确认请求、日志记录）
   ▼
  执行器 utilityProcess（Sigla Helper.app）── 节点密钥（自己的 Keychain 条目）── 出站只连所有者 DO
   │ 沙箱启动器（唯一能起子进程的模块：sandbox-exec -f <黑名单 profile>）
   ├─► 文件：Swift helper（每次现起）
   └─► 命令：zsh -lc（每次现起，可联网）
  relay（随包原生小程序，由 Chrome 起）◄─ 本用户专属 Unix socket ─► 执行器
   ▲ Native Messaging
  Chrome 扩展（debugger + tabs + tabGroups + scripting + nativeMessaging + <all_urls>）
```

- **两层进程**（ADR-0265 §1，不变）：执行器负责我们自己的逻辑（节点密钥、连 DO、请求确认、验手机批准、判硬拦、转发扩展消息），**不进沙箱，也不碰模型给的路径或命令**；lint 闸禁止执行器目录直接用 `fs` 的读写 API 与 `child_process`。模型指定的文件读写与命令，每次都另起一个 Seatbelt 子进程来做。S6 实测启动开销超过 100 ms 时，再改成常驻 helper。
- **执行器启动**：main 显式传净化过的 `env`，不继承 main 的 fd，不开 `disclaim`。
- **模型子进程 disclaim**（ADR-0275 §6）：沙箱启动器起的文件 Swift helper 与 `zsh -lc` 一律 `posix_spawn` + `responsibility_spawnattrs_setdisclaim`，自成 TCC 主体，不继承 Sigla 的 AX / 屏幕录制 / 完全磁盘访问 / 文件夹授权。受保护目录行为待 S15。
- **TCC 归属**（ADR-0275 §6）：Sigla.app（main + 执行器）不申请 AX、屏幕录制、完全磁盘访问；GUI 操控的 AX 只授独立签名的 `Sigla GUI Helper.app`（ADR-0276 §9）：main disclaim 起它，它启动即校验父签名、只收 main 的 XPC（audit token + `setCodeSigningRequirement`），否则记事故 `gui_helper_caller_rejected`；执行器经 main 转发调用，不直连 helper。main 启动自检 `AXIsProcessTrusted()` 为真时提示用户移除，记健康信号 `main_ax_granted`，不阻断。
- **打包加固**（ADR-0265 §3–§4，ADR-0273 §5，不变）：
  - 翻 7 个 fuse：`runAsNode` / `enableNodeOptionsEnvironmentVariable` / `enableNodeCliInspectArguments` 关；`enableEmbeddedAsarIntegrityValidation` / `onlyLoadAppFromAsar` / `enableCookieEncryption` 开；`grantFileProtocolExtraPrivileges` 关。
  - 🔴 渲染层产物从 `extraResources` 挪进 asar（修订 ADR-0210 §3）。
  - 打包版在 `ready` 前检查，命中 `--remote-debugging-*` / `--inspect*` / `NODE_OPTIONS` / `ELECTRON_RUN_AS_NODE` 任一项即退出，并留「待上报」标记（§9）。
  - CI 断言打包产物的 fuse 状态，并断言 `Contents/Resources/renderer` 不存在。
  - e2e 跑未打包的 Electron，不受这些加固影响。
- **落点**：
  - 执行器、沙箱启动器、profile 生成、硬拦判定、手机批准验签、信任开关：`apps/desktop/src/`。
  - 加固确认窗（N-API + Objective-C++ addon，main 进程加载）：`apps/desktop/native/`。
  - Swift helper、relay 与 `Sigla GUI Helper.app`：`apps/desktop/native/`；Chrome 扩展：`apps/desktop/extension/`。
  - 审批密钥、扫码钉住、批准卡：`apps/mobile/src/`。
  - DO 装配、路由、KV 读取：`apps/bot/src/`。
  - 工具契约、错误码、节点实体、结构化动作与 `actionHash`、资金类名单（host + App 两种匹配）、H3 底线与 App 白名单匹配、可见性纯函数、审计 stage、`telemetry` 编解码器：`contexts/bot`（工具在 `src/domain/tools/desktop/`）。
- **ToolLayer**：第四层「云电脑」改名为 `execution`，下挂 `computer__*` 与 `desktop__*` 两个包（ADR-0261 修订 ADR-0216）。

## 2. 身份、接入与撤销

决策：[ADR-0262](../adr/0262-bot-desktop-node-identity-enrollment-and-revocation.md)、[ADR-0274](../adr/0274-bot-desktop-node-general-executor-with-action-confirmation.md) §5；通道：SIGLA-2219（`docs/research/desktop-node-do-channel.md`）。

- **节点密钥**：执行器在本机生成 Ed25519 密钥对，私钥存在执行器自己的 Keychain 条目里，DO 只存公钥。换 ticket 时执行器签 `{ nodeId, ts, nonce }`（±60 s，nonce 用一次），DO 验签并复验父会话后签发一次性 ticket，Worker 层先验 MAC 再 `getByName`。私钥能否放 Secure Enclave 待 S4 实测，不阻塞。
- **接入**（本机发起）：
  1. 渲染层用 `client = desktop` 的会话调 `POST /desktop-nodes/enroll`。
  2. DO 建节点行（状态 `enrolling`），回一个 60 s、用一次即废的接入码。
  3. main 经 `MessagePort` 把接入码交给执行器。
  4. 执行器生成密钥，调 `POST /desktop-nodes/claim`，节点行转为 `active`。
  5. 接着引导「添加审批手机」（§4.4，可跳过，之后在设置里加）。
  - 同一个 `nodeId` 只认一条连接，新连接顶掉旧连接。
  - 台数上限：KV `maxNodesPerOwner`，缺省 10。
- **节点名**：在所有者内唯一，默认取 macOS 电脑名，重名时追加序号。三端都能改名。
- **本机权威**：开关、信任开关、审批公钥列表都存在 main 的 userData 里，执行器改不了（沙箱硬拦 userData，执行器只能经 `MessagePort` 请求）。DO 只存**镜像**（开关、信任、审批手机列表、能力可用性），用来算可见集与候选、在三端显示，不参与本机判定。
- **收紧**（三端都能做，当场生效）：
  - 移除这台电脑：节点行置 `revoked`，`close(4005 nodeRemoved)`，在途账本落 `unresolved`，然后删行；main 删掉节点密钥、信任开关与审批公钥，**保留本机审计日志**。
  - 远程关开关：`disabledRemotely`，`close(4006 nodeDisabled)`。电脑离线时，下次握手先执行这一条。远程打不开。
  - 远程关「信任这台电脑」：DO 下发，执行器转 main 关掉，排队中的动作回到确认。
  - 移除某部审批手机：DO 下发，main 删掉那把公钥。
  - 本机关开关、托盘停止：main 结束执行器。
- **父会话结束**（本机登出、远程退出、判被盗、30 天到期）= 移除节点。DO 在换 ticket 时、**每次下发前**都复验父会话，另有一个每 5 分钟、按所有者批量的巡检（有执行端连接时才跑），所以断连时限 ≤ 5 分钟。不进聊天连接的 15 s 租约，不写 D1。
- **审批手机的会话结束**（手机登出等）：DO 通知所有节点删掉该手机的审批公钥。
- **关闭码**：`4005` / `4006` 不自动重连；其余断开（发版、网络、睡眠、平台暂停 `4003`）按 SIGLA-2219 §4.3 退避重连。`suspend` 时主动断开，`resume` 时重连。
  - 实现补了两个不重连的码（SIGLA-2245）：`4007 nodeReplaced`（同 `nodeId` 新连接顶掉旧连接，旧的不重连，免得互顶）、`4008 appOutdated`（巡检断开低于 `minAppVersion` 的在线旧版，提示升级）。码表在 `contexts/bot` 的 `DESKTOP_NODE_CLOSE`。
  - 远程关是「待送达」：镜像开关当场置关；节点在线即 `4006` 送达，离线则下次握手先回 `4006`，送达后本机重新打开即可连上。
- **执行账本**：关联 id 就是账本 key，断线不重发，结果补交。
- **存放**：节点行放在所有者 DO 的 SQLite 里（`nodeId`、名字、`parentSessionId`、公钥、状态、镜像、`disabledRemotely`、`lastSeenAt`、创建时间），不进 `USER_DB`。连接的 attachment 里存 `nodeId` 与公钥指纹。

## 3. 工具面

决策：[ADR-0261](../adr/0261-bot-desktop-node-tool-surface-and-execution-target-model.md)、[ADR-0274](../adr/0274-bot-desktop-node-general-executor-with-action-confirmation.md) §2。

### 3.1 清单（`desktop` 包）

| 类 | 工具 | 入参 | 备注 |
|---|---|---|---|
| 浏览器 | `desktop__browser_tabs` | `{ node? }` | `[{ tabId, url, title, active }]` |
| 浏览器 | `desktop__browser_read` | `{ tabId? \| url?, node? }` | 可见文本快照 + 可交互元素编号；给 `url` 时在「Sigla」标签组新开（§5.1） |
| 浏览器 | `desktop__browser_screenshot` | `{ tabId, node? }` | 可见区截图 |
| 浏览器 | `desktop__browser_act` | `{ tabId, action, node? }` | `navigate {url}` / `click {ref}` / `type {ref, text}` / `press {key}` / `scroll {dy}` / `select {ref, value}` |
| 文件 | `desktop__list_files` | `{ dir, glob?, node? }` | 不带 glob 只列一层，带 glob 至多 8 层；最多 500 条 |
| 文件 | `desktop__read_file` | `{ path, offset?, limit?, node? }` | 与 `computer__read_file` 同形；文件 ≤ 10 MB |
| 文件 | `desktop__write_file` | `{ path, content, node? }` | 覆盖写，≤ 1 MB 文本；父目录须已存在 |
| 文件 | `desktop__copy_to_computer` | `{ path, node? }` | 落到云电脑 `/workspace/uploads/`，单文件 ≤ 25 MB；另需 `bot.computer` 权益 |
| 命令 | `desktop__run` | `{ command, cwd?, timeoutSec?, background?, node? }` | `zsh -lc`；前台同一节点串行；`background: true` 立即返回 `{ commandId, startedAt }`（§5.4） |
| 命令 | `desktop__command_output` | `{ commandId, cursor?, node? }` | `{ state, exitCode?, killedReason?, output, nextCursor, truncated? }`；增量，单次 ≤ 16,000 字符；不确认 |
| 命令 | `desktop__command_stop` | `{ commandId, node? }` | 整组回收；收紧类，不确认 |
| 命令 | `desktop__command_list` | `{ node? }` | 本 bot 在这台电脑上在跑与 24 h 内结束的后台命令；不确认 |
| GUI | `desktop__app_list` | `{ node? }` | 运行中的 App `{ app, bundleId, name, allowed, blocked }`；不读窗口内容 |
| GUI | `desktop__app_read` | `{ app, root?, node? }` | 缺省 skeleton；`root=<ref>` 下钻；可交互元素编号 `ref`；16,000 字符保头截尾（§5.6） |
| GUI | `desktop__app_act` | `{ app, ref, action, node? }` | `click` / `set_value {text}` / `select {value}` / `scroll {dy}` / `expand`；不给 `type` / `press` / 坐标类 |

- `ToolEffect` `desktop_action`（全部 `desktop__*`，含读）：推导出 `recovery: report`、`clearableOutput: false`，**不建 Approval**。`copy_to_computer` 另带 `computer_local`。
- 每次调用的**结构化动作**（类别 + 精确参数 + `nodeId` + `toolCallId`）在 DO 侧生成并算 `actionHash`；确认窗、手机批准卡、执行器验签都用同一份。
- 全部工具都设 `taintSource: true`，用 nonce 信封包住，外壳沿用 `{ asOf, truncated?, cards }`。
- 与云电脑共用每 Run 12 次的工具调用预算。
- 卡片外壳带 `executionTarget: { kind: "computer" } | { kind: "desktop", nodeId, name }`。新增网页卡、App 卡（ADR-0276）、动作确认状态卡 kind，登记进 `CARD_KINDS`。
- 写意图的来源标注 `executionTargets: ("computer" | "desktop")[]`（ADR-0260 / 0261）。桌面输出产生的下单意图恒需人审。

### 3.2 选电脑（`node`）

- **候选** = 打开了「允许 Bot 使用这台电脑」的节点。在线状态、某类能力是否可用都**不影响**候选。
  - 没传 `node`、只有 1 台候选：用它。
  - 没传 `node`、有多台候选：回 `node_ambiguous`，附 `[{ name, online, lastSeenAt, trusted }]`。
  - 传了 `node` 但对不上：回 `node_not_found`，附同样的列表。
- 不设「默认电脑」，不设 `list_nodes` 工具。
- Routine 来源只解析到它绑定的那一台（§6）。
- 实现（SIGLA-2258）：解析在 `contexts/bot` 的纯函数 `selectDesktopNode`（名字不分大小写；候选只按开关过滤，在线 / 信任只进列表）；
  `PATCH /desktop-nodes/:id { name }` 三端可改，所有者内唯一（与接入同一套 `uniqueDesktopNodeName`，重名自动加 `(2)`）；
  写意图的 `executionTargets` 由 `run_tool_calls` 里落过的工具名推出（`desktop__*` → `desktop`），不进 `intentHash`，桌面输出
  把 Run 标成污染，自动档也转人审。包描述 eval 新增「多台时先问用户」一例。

### 3.3 可见性

- 至少一台节点打开开关，整个 `desktop` 包可见。不加付费权益（ADR-0266）。
- 在线、离线、托盘停止、某类被停用（`disabledCapabilities` / 金丝雀失败）、信任与否都**不改可见集**，只在调用时回码或决定要不要确认。
- Routine 来源的可见性另算，见 §6。

### 3.4 离线

- 回 `desktop_offline { name, lastSeenAt }`。不排队，**不自动改用云电脑**。任务本身云电脑也能做时（公开网页、计算），可以问用户，**用户同意后**再切。
- 包描述要写清两个执行端的区别：「干净的远端 Linux、无登录态」与「用户自己的 Mac、有已登录的 Chrome 和全部文件」。eval 要覆盖「在我电脑上 / 帮我在 X 上发 / 算一下这个公开数据」这几类说法。

## 4. 动作确认与信任

决策：[ADR-0274](../adr/0274-bot-desktop-node-general-executor-with-action-confirmation.md) §3–§5；UI 口径：[原型：桌面节点三端 UI 结构](https://linear.app/forsigner/issue/SIGLA-2232)（原型按旧方案做，确认窗骨架与防误点沿用）。

### 4.1 什么时候确认

- 节点未信任：**每个 `desktop__*` 调用**执行前都确认，读也确认。
- 节点已信任：不确认，直接执行。
- 后台命令（ADR-0277 §5）：只在启动时确认一次，确认内容多一行「后台运行，最长 6 小时」；之后 `command_output` / `command_list` / `command_stop` 不确认。
- 硬拦（§5）先于确认判定：命中硬拦直接回码，不弹确认。GUI 另有白名单：硬拦 → 白名单 → 确认；信任不越过白名单（§5.6）。

### 4.2 在哪确认

- 屏幕未锁（`powerMonitor.getSystemIdleState()` 不是 `locked`）：先在这台电脑上弹确认窗；**20 s** 没人点，同时推到所有审批手机。
- 屏幕已锁：直接推到审批手机。
- Routine 来源：直接推到审批手机（§6）。
- 先到的决定生效，其余端的提示随即关闭（DO 广播 `confirmation_resolved`）。
- 总等待 **5 分钟**，超时回 `confirmation_timeout`。锁屏且没有审批手机：回 `user_away`。
- 同步等待：工具调用挂起直到有结论；不是 Approval，不进 `approvals` 表。
- **落地口径**（SIGLA-2253）：
  - 路由是 `contexts/bot` 的纯状态机 `desktopConfirmationRoute`，由执行器驱动（锁屏由 main 判，回 `locked` 不弹窗）。加固确认窗不可用（如读屏 / 远程控制）时：有审批手机就当场推手机，一部都没有才回 `capability_unavailable`。屏幕在 20 s 内才锁上的，仍等 20 s 计时到点再推（不轮询锁屏）。
  - 推手机 = 执行器上报 `approval_request { actionId, requestId, expiresAt, content }`；DO 把它存在内存里供手机拉（`GET /desktop-approvals/:requestId`，只给手机会话；`approverId = null` 表示这部手机不是那台电脑的审批手机，卡只读），并投一条所有者级推送（模板 `desktop_confirmation`，锁屏不带 bot 名 / 电脑名 / 动作内容，不计每日配额、不看静音）。推送只投这台电脑的审批手机（SIGLA-2261）：意图带审批手机的会话，server 按会话找登录设备、投这些设备的任一推送订阅，不看 Bot 通知开关；没有审批手机就不推。会话已结束 / 登录设备被撤的手机不投。不做撤回推送：推送 `ttl` = 确认剩余时长、`collapseId` = 意图键，点开过期的推送进批准卡看到终态。
  - 手机提交 `POST /desktop-approvals/:requestId { approverId, decision, ts, signature }`，DO 只认这条手机会话的审批手机，原样转成下行帧 `approval`；五项校验全在执行器。
  - 「`confirmation_resolved` 广播」落成两路：在连客户端收 `sigla_desktop_confirmation` 帧；手机批准卡每 2 s 轮询到落定（已有结论再提交回 `409 ALREADY_RESOLVED`）。没有向手机发「撤推送」的静默推送。
  - 经人确认放行的动作，工具结果里补一张「已允许（由哪端）」卡（手机带手机名 `byName`），线程落定后仍看得到。
  - 确认窗 / 批准卡的「用户原话摘要」仍为空（执行器拿不到用户原话，待接）。

### 4.3 确认窗与手机批准卡

- **电脑上**（加固确认窗，见 §4.6）：拒绝 / 允许一次 / 信任这台电脑。点「信任这台电脑」后同一个窗切到第二步（§4.5 文案 + 确认按钮，重新计 1 s），确认后放行本次并打开信任；不另弹系统框。
- **手机上**（推送 + App 内批准卡）：拒绝 / 允许一次。手机上不能打开信任。
- **内容**（两端同一份结构化动作）：bot 名、用户原话摘要、动作类别、精确参数（浏览器：URL + 元素描述 + 要输入的文字；文件：路径 + 写入内容摘要；命令：完整命令 + cwd；GUI：App 名 + 元素角色 / 可读名 / 祖先路径 + 要写入的值，读动作写明「将把 <App> 窗口内容发给 AI 模型」）、恒在的污染提示「本次对话读过外部内容，这个请求可能是被页面或文件诱导的」。
- **防误点**（SIGLA-2232，ADR-0275 §3–§4）：窗口出现、内容切换或被遮挡后重新计时 1 s 才可点；放宽按钮没有键盘路径（Enter、Tab + 空格都不行），Esc / 关窗 = 拒绝；多个请求排队、逐个显示「1/N」。底部常驻「使用读屏或远程控制时，请在手机上批准。」
- **停止**：托盘停止或关开关时，排队中与显示中的确认一律回 `desktop_stopped`。
- 三端线程显示**动作确认状态卡**：等待确认（在 <电脑名> 或手机上）/ 已允许（由哪端）/ 已拒绝 / 超时 / 你不在电脑前 / 已信任自动执行。卡上不放批准按钮；手机的批准入口是推送与批准卡，不在线程卡上。

### 4.4 审批手机与审批密钥

- **审批密钥**：手机 App 在 Secure Enclave 生成 P-256 密钥，不可导出，`whenUnlockedThisDeviceOnly`；一部手机一把，随该手机的设备会话失效。
- **添加审批手机**（接入时或之后在电脑设置里）：
  1. 执行器生成 32 字节随机数 `k`，main 显示二维码 `{ nodeId, nodePubKey, k }`（`k` 只走屏幕与摄像头）。
  2. 手机扫码，经 DO 回传 `{ approverPubKey, deviceName, mac = HMAC-SHA256(k, nodeId ‖ approverPubKey) }`。
  3. 执行器验 `mac`，经 `MessagePort` 请 main 弹加固确认窗「将 <deviceName> 添加为审批手机？」；硬件点击后 main 才写入审批公钥列表并上报镜像（ADR-0275 §5：挡「屏幕录制读走 `k` + 借 AX 点添加」）。二维码 2 分钟过期。
- **每次批准**：手机签 `{ requestId, nodeId, actionHash, decision, ts }`；执行器验：公钥在列表里、签名有效、`actionHash` 等于它即将执行的动作、`ts` 在 ±120 s、`requestId` 未用过。任一不过：不执行，记事故信号 `approval_signature_invalid`，等其他端或超时。
- 同一个所有者可以有多部审批手机；每台电脑各自钉住。
- 只有 iOS / Android 的 Sigla App 能当审批手机；web 与桌面渲染层不能批。
- **落地口径**（SIGLA-2252）：
  - 规范字节与线格式唯一定义在 `contexts/bot` 的 `desktopApproval.ts`：钉住 `mac = HMAC-SHA256(k, "sigla-desktop-approver-pair/v1\n" + nodeId + "\n" + approverPubKey)`；批准签名消息 `"sigla-desktop-approval/v1\n" + requestId + "\n" + nodeId + "\n" + actionHash + "\n" + decision + "\n" + ts`（`decision` ∈ `allow_once` / `deny`）。公钥 = 未压缩 P-256（65 字节）的 base64url；签名线格式 = 原始 `r ‖ s`（64 字节）的 base64url，原生层回 DER、手机 JS 侧转。`approverId` = 公钥 SHA-256 前 16 字节的 base64url，DO 与执行器各自算。跨端向量在 `@sigla/bot/testing` 的 `DESKTOP_APPROVAL_VECTOR`（接缝 F）。
  - 二维码由渲染层（设置页 / 接入引导）按 main 交来的文本画出，`k` 因此经过 main → preload → 渲染层，而不是只在 main 原生窗里显示：威胁模型同 ADR-0275 §5「能读屏的进程拿得到 `k`」，挡在最后一步的是 main 的加固确认窗（不硬件点击不写入），渲染层没有写审批公钥的通道。
  - 二维码文本是 JSON `{ v: "sigla-approver/1", n: nodeId, p: nodePubKey, k, e: 过期 epoch ms }`；手机用同一个扫码入口（扫码登录电脑那屏），认出即走钉住。`mac` 不对不消耗 `k`（真手机可重扫）；验过即作废 `k`（一码一部）。
  - DO 侧：`POST /desktop-nodes/:id/approvers` 只收 `client = mobile` 会话，登记「这把钥属于哪条手机会话」后原样转发；结果页轮询 `GET /desktop-nodes/:id/approver-pairings/:pairingId`。删除 `DELETE /desktop-nodes/:id/approvers/:approverId`（三端），电脑离线时记欠删、镜像到了补发；镜像里出现 DO 不认识的审批手机同样下发删除。手机会话结束由 5 分钟巡检发现。
  - Android 降级（代决）：优先 StrongBox，没有就 TEE（`setUnlockedDeviceRequired`，API 28+）；只有软件实现（无安全硬件）的设备不能当审批手机，原生层拒绝生成，结果页说明「在电脑上批」。iOS 模拟器没有 Secure Enclave，只在模拟器上退回普通钥匙串密钥（仅开发）；真机永不退回。
  - 密钥按「网络 × 用户」分；这条手机会话在本机结束（退出 / 移除钱包 / 会话被拒）时删掉。

### 4.5 信任这台电脑

- 只能在这台电脑上打开：设置页开关（渲染层）与托盘只能**请求**打开，由 main 弹加固确认窗收尾；确认窗里的按钮走 §4.3 的第二步。禁用 `dialog.showMessageBox` / `NSAlert`（ADR-0275 §1 / §5）。文案要写明：「之后 Bot 在这台电脑上做任何事都不再问你，包括删除文件、运行命令、在网页上发帖，以及在你允许的 App 里发消息、点按钮。交易所和钱包网页仍然只能看；Sigla 的交易密钥仍然碰不到。」
- 哪一端都能关（三端设置、托盘）；关闭立即生效。
- 默认关；不随时间自动失效（代决，可由数据再议）。

### 4.6 加固确认窗

决策：[ADR-0275](../adr/0275-bot-desktop-node-hardened-confirmation-against-synthetic-input.md)；证据：SIGLA-2237 FINDINGS §1–§2。

- **管什么**：放宽类交互——动作确认的「允许一次」、打开信任、添加审批手机——只能由它收尾。收紧类（拒绝、关信任、关开关、移除电脑、删审批手机、托盘停止）任何来源都接受。
- **落点**：main 进程加载的原生 addon 自绘 `NSPanel`，点击判定与放行结论都在 main 内，不新增跨进程的「批准」通道。三种确认共用一个组件，只换内容区。
- **防线**（全部满足才生效）：
  1. 原生 AppKit 窗；
  2. 按钮与内容区 `setAccessibilityElement(false)`；
  3. 覆写 `accessibilityPerformPress` 返回 false；
  4. 只认 `eventSourceUnixProcessID == 0` 的鼠标事件，`currentEvent` 为 nil 不认；
  5. 窗口层级 `.screenSaver`，点击时 `CGWindowListCopyWindowInfo` 确认按钮上方无他进程窗口、`occlusionState` 可见；
  6. 按下与抬起落在同一按钮内，按下前 1 s 内有 `source_pid == 0` 的鼠标移动；
  7. 出现 / 内容切换 / 遮挡变化后重新计时 1 s。
- 不满足：忽略点击，按钮下显示「请用鼠标直接点击」，计拦截信号 `confirm_input_rejected`。
- **代价**：VoiceOver 读不到；远程桌面 / BetterTouchTool 类工具的点击被拒（推断）。这些用户走手机批准。

## 5. 硬拦与各类能力的边界

### 5.1 浏览器（H1：资金类网站只读）

决策：[ADR-0274](../adr/0274-bot-desktop-node-general-executor-with-action-confirmation.md) §6–§7；调研：SIGLA-2216。

- **扩展权限**：`debugger` + `tabs` + `tabGroups` + `scripting` + `nativeMessaging` + `host_permissions: ["<all_urls>"]`。扩展 MVP 一成型就送审 Chrome Web Store（A4）。
- **输入与截图**走 `chrome.debugger`（CDP `Input.dispatch*`、`Page.captureScreenshot`），派发的是可信事件。附着时 Chrome 显示「Sigla 正在调试此浏览器」提示条；动作结束 5 s 无后续即 detach。
- **快照**（`browser_read`）：
  - 剥掉不可见内容（`script` / `style` / `noscript` / `template`、`checkVisibility` 为假、`aria-hidden`、零尺寸），链接写成 `[文字](href)`。
  - 可交互元素（链接、按钮、输入框、选择框）编号为 `ref`，附角色与可读名；`ref` 只在下一次快照前有效，失效回 `element_not_found`。
  - 头部 `{ tabId, url, title, capturedAt }`；上限 16,000 字符，保头截尾。
  - 不自动滚动；需要更多内容由模型 `act scroll` 后再读。
- **标签**：给 `url` 时新开标签收进「Sigla」标签组，读完不自动关（后续 `act` 要用）；同一 Run 结束时关掉它新开的标签。也能读写用户已有的标签（经 `browser_tabs` 拿 `tabId`）。
- **H1**：`browser_act` 前，判目标标签的**当前顶层 URL**：
  - host 后缀命中资金类名单 → `blocked_finance_site`；
  - scheme 是 `chrome-extension:` / `chrome:` / `devtools:` → `blocked_finance_site { reason: "browser_internal" }`；
  - `navigate` 另判目标 URL：允许导航进入名单站点（读），落定后的后续 `act` 照拦。
  - 名单 = 随包底线 ∪ KV `financeSites`（只能追加）；KV 读不到用底线。底线：中心化交易所与券商、银行与支付、Web 钱包与 DeFi 前端、Hyperliquid 与 Sigla 自家域名。
  - 判定在执行器与扩展两处各做一次（纯函数在 `contexts/bot`，扩展打包同一份）。
- `browser_unavailable`：节点在线，但 Chrome 没开或扩展没连上。

### 5.2 文件与命令的沙箱（H2：碰不到 Sigla 自己）

决策：[ADR-0274](../adr/0274-bot-desktop-node-general-executor-with-action-confirmation.md) §6，修订 [ADR-0265](../adr/0265-bot-desktop-node-executor-process-isolation.md) §2 / §5；Keychain 规则：[ADR-0277](../adr/0277-bot-desktop-node-background-commands-and-keychain-open.md) §9–§10；调研：SIGLA-2215 / 2217；spike：SIGLA-2240（分支 `spike/desktop-node-keychain-scoped`）。

- **profile**：`(allow default)`，再 `deny`：
  - Sigla.app：`file-read* file-write* process-exec`（🔴 只拒读写挡不住 exec Sigla main 静默读 Safe Storage，SIGLA-2240 §3.1）；
  - 读写 Sigla userData（两个网络）、Sigla Chrome 扩展的数据目录；
  - Sigla 的本地 socket（relay 与执行器）；
  - `appleevent-send` 到 Sigla。
- **Keychain 整体放开**（ADR-0277 §9）：Seatbelt 不能按条目放行；不再拒 `~/Library/Keychains` 与 `/usr/bin/security`。用户 CLI 的登录态（Claude Code 等）在沙箱里可用，Sigla 不托管任何第三方 token。Sigla 自己的 Safe Storage 条目由 Keychain ACL + partition 守：沙箱里读它一律弹「输入 login 密码」。
- **main 防换钥**（ADR-0277 §10）：`agent-keys.json` 在而 Safe Storage 条目缺失、`isEncryptionAvailable()` 为 false 或解密失败时，不静默新建 key，记事故 `safe_storage_tampered`，要求重新授权 agent；首次建 key 时记条目 `cdat`，每次启动比对。文案写明「Sigla 永远不会让你输入钥匙串密码」。
- **进程内预判**：执行器下发前对路径参数与 `cwd` 做 realpath 后比对黑名单，命中回 `blocked_protected_path`；沙箱拒绝（`EPERM`）也归到这个码。命令里出现的路径不做静态解析，靠沙箱兜底。
- **金丝雀自检**：执行器每次启动，在沙箱里读 Sigla userData 下的探针文件、exec Sigla main，都必须 `EPERM`：
  - `sandbox-exec` 不存在或 profile 加载失败 → 停用 `files` 与 `shell`（健康信号 `canary_unavailable`）；
  - 探针读到了内容 → 同样停用，事故信号 `canary_breach`。
  - 被停用时回 `capability_unavailable`，浏览器照常。

### 5.3 文件

- `read_file`：按行分页，缺省前 2,000 行，单次 16,000 字符；> 10 MB 回 `file_too_large`，建议改用 `copy_to_computer`。前 8 KB 含 NUL 或不是 UTF-8 时判为二进制，回 `{ binary: true, sizeBytes, mime }`。
- `list_files`：遍历预算 2 万个条目或 2 s；每条给 `{ path, type, sizeBytes?, mtime? }`；软链接不跟随。
- `write_file`：覆盖写，原子替换（写临时文件再 rename），≤ 1 MB UTF-8 文本；父目录不存在回 `path_not_found`。确认内容里给出路径、是否覆盖已有文件、写入内容的前 2,000 字符。
- 在 TCC 保护目录（`~/Documents`、`~/Desktop`、iCloud 等）首次访问时 macOS 会弹授权框，主语是 Sigla（S5，SIGLA-2254 实测）；弹框期间 helper 等用户回答，沙箱启动器单次时限 60 s。
- 实现（SIGLA-2254）：沙箱启动器 `apps/desktop/src/sandbox/`（唯一能起子进程的模块）→ `sigla-sandbox-spawn`（disclaim）→ `sandbox-exec -p` → `sigla-files`（Swift）。profile 由 `contexts/bot` 的 `desktopSandboxProfile` 生成；🔴 Unix socket 另拒 `network-outbound`（只拒文件读写挡不住 `connect`），Chrome Native Messaging 清单拒写，Sigla.app 里只放行 helper 一个 exec；受保护路径的每一级上级目录拒 `file-write-unlink`（否则把上级目录改名就把 userData 挪出了 `subpath`）。执行用确认窗上的 realpath。确认窗的「是否覆盖」由 helper 在沙箱里 realpath 预判时带回；预判不对「不存在」提前回码（否则不经确认就能探测文件在不在）。
- 实现（SIGLA-2257）：`copy_to_computer` 的字节不进模型上下文——执行器经 helper 的新 op `read_bytes`（`{ path }` → `{ path, sizeBytes, data(base64) }`，≤ 25 MB，只认普通文件）整读，再按 512 KiB 一片经节点 WS 的 `copy_chunk` 帧上行；DO 按 `actionId` 顺序拼回（乱序 / 未知动作丢弃，超 25 MB 停收回 `file_too_large`），`result` 收口时交给 `apps/bot` 的 `uploadToComputer`（与 `POST /bots/:botId/uploads` 同一个入口：运行中直写、待机暂存 R2、重名加序号）。WS 单帧 32 MiB 上限下单帧装不下 25 MB（base64 后约 33.4 MB），分片是硬要求；分片没有断线补交，断线即作废（不落半份文件）。门是 `files` 能力 ∧ `bot.computer` 权益（注册表 `requiresComputer`），额度预检同 `computer__*`（`computer_allowance_exhausted`）。

### 5.4 命令

决策：[ADR-0274](../adr/0274-bot-desktop-node-general-executor-with-action-confirmation.md) §8（进程回收与输出上限沿用原 C 档设计）；后台命令：[ADR-0277](../adr/0277-bot-desktop-node-background-commands-and-keychain-open.md) §1–§8。

- `/bin/zsh -lc <command>`，接受管道、重定向、inline eval。不解析命令、没有规则与硬拒清单。
- 环境：用户登录 shell 的环境，去掉 `ELECTRON_*`、`NODE_OPTIONS` 与 Sigla 自己的变量；stdin 为 `/dev/null`；可联网（但沙箱拒 Sigla 本地 socket）。
- `cwd` 缺省 `~`。
- 超时缺省 120 s、最大 600 s，从真正开跑时算起。
- 输出：stdout / stderr 合并，回给模型时保头 4,000 + 尾 12,000 字符；执行器侧硬上限 4 MiB。结果 `{ exitCode, output, durationMs, truncated?, leftoverProcesses? }`。
- **并发与回收**：同一节点上 `desktop__run` 串行。`setsid` 自成进程组；结束时（超时、停止、关开关、移除、Run 取消）整组 SIGTERM，5 s 后 SIGKILL；残留扫描发现 double-fork 逃逸的进程一律 SIGKILL，标 `leftoverProcesses`。只有后台命令可以在调用返回后继续运行；任何命令结束后都不留残留进程。
- **卡片**（复用终端卡）：命令、cwd、退出码、耗时、由谁放行（电脑 / 手机 / 已信任）、残留进程。
- 实现（SIGLA-2255）：`apps/desktop/src/sandbox/commandRunner.ts`（同属唯一能起子进程的模块）→ `sigla-sandbox-spawn` → `sandbox-exec -p <H2 profile>` → `/bin/zsh -lc`，`detached: true` 自成会话 / 进程组。执行器核心按 `shell` 能力闸（金丝雀失败 / 沙箱启动器缺失 = `capability_unavailable { capability: "shell" }`，镜像 `capabilities.shell` 同步为 false），`cwd` 走与文件同一套 H2 预判（realpath 后比黑名单；不存在回 `path_not_found`），确认窗参数区是 `command` + `cwd` 两行。超时 / 停止 / Run 取消走 `AbortSignal` 整组回收，`desktop_stopped` / `command_timeout` 都附已产生的输出。🔴 残留扫描不用环境变量：macOS 26 的 `KERN_PROCARGS2` 不再返回环境区（实测同 uid 直系子进程也只回 argv），改为给命令多带一个继承的 fd 3（本次命令专属的临时文件），结束后由 `native/procs/`（`sigla-procs`，`proc_pidinfo` 查 fd）按「谁还开着这个文件」扫出 `setsid` 逃逸的进程。已知残余：显式 `close(3)` 的逃逸进程扫不到；另一网络 Sigla.app 装在标准位置以外时仍可被 exec（Seatbelt 只有路径谓词，没有 bundle id / 签名谓词），金丝雀也测不出——上线前按运维面接受或另出加固方案。

#### 5.4.1 后台命令

- **定位**：给「手机让 bot 去 Mac 上驱动 coding agent」用。Sigla 不内置、不分发、不托管、不适配任何 coding agent，不做专用工具、不解析它们的输出；包描述给出 `claude -p`、`codex exec` 一类非交互用法作提示。coding agent 只是执行器起的一条命令，跑在同一个 H2 沙箱里。
- **启动**：`desktop__run { background: true }` 立即返回 `{ commandId, startedAt }`；`timeoutSec` 不适用。stdin 为 `/dev/null`，没有 stdin 写入，不做交互式会话。
- **归属**：后台命令属于启动它的 bot；`command_output` / `command_stop` / `command_list` 只看得到本 bot 在这台电脑上起的，其余回 `command_not_found`。
- **上限**（随包常量）：每台在跑 ≤ 3 条，超出回 `desktop_busy { reason: "background_limit" }`；单条最长 6 h，到点整组回收（`killedReason: "max_duration"`）；输出落盘到 userData 下执行器目录，单条 ≤ 64 MiB，超出保头尾；结束后保留 24 h。前台 `desktop__run` 仍串行，不与后台命令共用队列；§6 的每台 2 条在途只算前台调用。
- **生命周期**：
  - 发起它的 Run 结束 / 取消：不动。
  - Sigla 退出、执行器崩溃：整组回收（`app_quit`）；不交给 launchd。
  - 有后台命令在跑时，main 持 `powerSaveBlocker('prevent-app-suspension')` 阻止空闲睡眠，托盘标出；合盖照常睡，醒来继续。
  - 关开关、移除电脑、父会话结束、`enabled = false`、`disabledCapabilities` 含 `shell`、金丝雀停用 `shell`：全部回收，`killedReason` 分别记。
  - 关「信任这台电脑」：不动。
  - 结束时照上条做残留扫描。
- **回执**：结束（任何终态）时执行器发 `command_finished { commandId, state, exitCode?, killedReason? }`，离线时本机缓存、上线补交，同一 `commandId` 只交一次。DO 以 Run 来源 `desktop_command` 唤起启动它的 bot 一个 Run 读输出尾部并回报，按正常推送规则推到手机；每条只唤起一次，照常受 12 次预算、模型接入与所有者状态约束（所有者非活跃时不唤起，只把后台命令卡置终态）。发起它的 Run 不挂起等待。
- **卡片**：后台命令卡（运行中 / 已结束 / 已停止，运行时长、退出码），卡上只给「停止」。DO 镜像在跑的后台命令（id、命令摘要、开始时间、状态），不存输出。
- 实现（SIGLA-2256）：
  - **contexts/bot**：`desktopBackgroundCommands.ts`（三件工具契约、结构化动作、wire 解码、回模型外壳、唤起提示）；`runAction` 只在后台命令时加精确参数 `background: "true"`（前台命令的 `actionHash` 与 2255 逐字节一致）；`DesktopActionService.runBackground / commandOutput / commandStop / commandList / stopCommand`；DO 镜像表 `desktop_commands`（v41，同时重建 `runs` 让 `source` 认 `desktop_command`）；下发帧带 `botId`（不进 `actionHash`）作归属依据，DO 先按镜像判 `command_not_found`，执行器再判一次。
  - **协议**：`command_finished { commandId, state: exited | killed, exitCode?, killedReason?, endedAt }` 由 DO 回 `command_finished_ack`，执行器收到回执才删本机待补交（只回执一次的语义由 DO 侧 `finished_at IS NULL` 条件更新保证）；`command_stop`（三端停一条）；`commands_stop_all { reason }`（急停 `desktop_unavailable` 在 4003 前发、`disabledCapabilities` 含 `shell` 在握手与 5 分钟巡检时发 `capability_disabled`）。
  - **执行器**：`apps/desktop/src/sandbox/backgroundCommands.ts`（同属唯一能起子进程的模块）：同一套 `sigla-sandbox-spawn → sandbox-exec → zsh -lc`，`detached` 自成进程组；日志落 userData `executor/background/<commandId>/`（头 32 MiB + 尾部 4 段 × 8 MiB 轮转 = 64 MiB 保头尾，游标是逻辑字节偏移，落进丢掉的中段报 `skippedBytes`；不给游标 = 最新尾部）；每条一个原子写的 `meta.json` 与一个不删的标记文件（fd 3）。回收先把原因落盘再 SIGTERM → 5 s → SIGKILL + `sigla-procs` 残留扫描。执行器每次启动先 `recover()`：上次留下的 `running` 按标记文件杀残留、补记 `app_quit`（或崩溃前已请求的原因）。沙箱里的命令读不到自己的日志目录（H2 拒 userData）。
  - **main**：执行器报来在跑清单（`background` 消息，带 `pgid` 与标记文件）→ 托盘「后台命令 · 阻止睡眠中」、每条单独停 + 停止全部、`powerSaveBlocker('prevent-app-suspension')`；执行器退出 / 崩溃 / Sigla 退出时 main 兜底整组 SIGKILL + 扫标记文件。本机关开关时多等至多 8 s 让执行器收尾、把终态交给 DO。
  - **DO 侧推断的终态**：移除 / 父会话结束（`removed`）、远程关开关（`disabled`）、运维急停（`desktop_unavailable`）时执行器要等重新连上才交得回执，DO 当场把镜像里在跑的置 `killed` 并按这些原因记，照「任何终态」唤起启动它的 bot 一次：提示里带结束原因并标明**输出不可得**（电脑已不可达，不要调 `desktop__command_output`），由 bot 告诉用户命令为何结束；执行器之后补交同一条按幂等忽略、不再唤起。启动结果在断线里丢了时，`hello.background`（在跑清单）与 `command_finished.command`（归属 + 摘要）都能补镜像行。读 / 停不传 `node` 时按镜像定电脑（多台电脑不回 `node_ambiguous`）。
  - **唤起**：DO 收到第一次终态 → 所有者 `active` ∧ 平台未暂停 ∧ bot 在 ∧ 模型接入可用 → `runtime.submit(source: desktop_command)`，输入消息是给模型看的固定英文提示（只带 id 与终态，不带命令与输出），线程里按 `metadata.desktopCommand` 投影成「你的电脑」来源气泡；推送模板 `desktop_command_finished { state }`（计每日配额、尊重静音、不走 Routine 冷却）。`desktop_command` 来源只看得到 `desktop` 包；写 tool / 部署管理即使被臆造也拒。

### 5.5 已知残余

- H1 只管浏览器。命令能调用用户本机的交易所 API key、钱包 CLI 去动钱，只由动作确认挡；信任这台电脑后不再挡。打开信任时的确认框要写明这一点（§4.5）。
- 信任这台电脑之后，提示注入可以让 bot 在本机执行任意命令、发帖、改删文件。
- Sigla 自己的 agent 私钥由 H2 与打包加固保护；Sigla 的资金动作只走写管线。
- GUI 能经 Finder 或普通 App 的打开面板看到 Sigla userData 里的文件，读到的是 `safeStorage` 密文；解密要 Keychain，Keychain 一侧由 H3 拦住（§5.6）。
- 信任之后，提示注入可以让 bot 在白名单 App 里发消息。
- 后台命令只在启动时确认一次；coding agent 之后自己做的事（尤其带 `--dangerously-skip-permissions` 一类参数时）不再逐步确认，确认窗须原样展示完整命令（ADR-0277）。
- Keychain 放开后，沙箱里的命令能静默读用户「只信 `/usr/bin/security`」的 CLI 式凭据（spike 本机 84 条中 13 条），也能看到 Sigla 条目的存在与创建时间；Sigla 条目的读取要 login 密码，删除 / 替换由 main 防换钥检测兜底。残余是社工用户输入 login 密码。

### 5.6 GUI（H3：白名单 + 随包底线硬拦）

决策：[ADR-0276](../adr/0276-bot-desktop-node-gui-control-via-signed-ax-helper.md)；证据：SIGLA-2237 FINDINGS §3–§5。

- **形态**：执行器 → main → XPC → `Sigla GUI Helper.app`（§1）。helper 进程内调用 agent-desktop FFI dylib（钉版本、Sigla 证书重签、hardened runtime）。不用 agent-desktop 的 MCP / CLI 形态。helper 没有 AX 授权时回 `gui_unavailable { reason: "ax_not_granted" }`，本机设置页给授权引导。
- **允许操控的 App（白名单）**：
  - 条目 = bundle id + Team ID；同 bundle id 换签名者视为另一个 App。
  - 添加是放宽类：只在这台电脑上，经加固确认窗收尾（§4.6）；设置页与托盘只能请求。添加聊天 / 邮件类 App 时多一行「这个 App 里别人发给你的消息也会发给 AI 模型」。
  - 移除是收紧类：任一端，立即生效。
  - main 写 userData，执行器与 helper 只读，镜像上报 DO。信任这台电脑不越过白名单；白名单外回 `app_not_allowed`。
- **H3 随包底线硬拦**（白名单加不进，信任覆盖不了；命中底线的 App 不出现在可选列表里）：
  1. Sigla 自己（Sigla.app、执行器、GUI Helper）；
  2. 全部浏览器（网页只走扩展，由扩展执行 H1）；
  3. 系统安全面：钥匙串访问、Passwords、系统设置、SecurityAgent、coreautha、loginwindow、UserNotificationCenter、TCC 授权弹窗；
  4. 交易所与钱包 App；
  5. 终端、IDE 与自动化类：Terminal、iTerm、Warp、Ghostty、VS Code 系（含 Cursor）、JetBrains 系、Xcode、Script Editor、Automator、Shortcuts、Raycast、Alfred、Keyboard Maestro、BetterTouchTool、Activity Monitor（在里面输入等于没有 H2 的 shell，且常持 AX）。
  - 名单 = 随包底线 ∪ KV `financeApps` ∪ KV `guiBlockedApps`（都只能追加）。资金类与 H1 同源：`contexts/bot` 一份资金类名单，每条同时列 host 后缀与 App 标识。
  - **判定对象是每个目标元素实际所属的 pid**（`AXUIElementGetPid` → bundle id + Team ID），不认 `app` 参数；焦点寻址与 `--window-id` 一律不提供。
- **动作**：只给 `click` / `set_value` / `select` / `scroll` / `expand`。`type`、`press`、`--headed`、`mouse-*` / `hover` / `drag` / `--xy` 在 helper 层拒收。不提供启动 App（用户或 `desktop__run` 的 `open -a` 去开）。
- **快照**：缺省 `--skeleton --compact`（实测 0.3–0.8 s、≤ 18 KB），再 `root=<ref>` 下钻；16,000 字符保头截尾，截断时提示下钻。`ref` 只在同一 App 下一次 `app_read` 前有效。
- **结构化动作**：`{ category: "gui", bundleId, teamId, action, element: { role, name, path }, value? }`，`ref` 不进 `actionHash`。helper 执行前复验 `ref` 仍解析到同 role / name / path、所属 pid 的 bundle id + Team ID 一致，否则 `element_not_found`、不执行。
- **密码框**：secure 字段快照只给角色与名字，不给值、不给长度；`set_value` / `clear` 一律回 `blocked_secure_field`（「不代输密码」）。
- **隐私**：不做内容脱敏，白名单即同意；本机审计日志记 bundle id、动作、元素角色与名字，不记值与快照；遥测不带 bundle id。
- **Routine**：不可用（§6）。

## 6. Routine

决策：[ADR-0267](../adr/0267-bot-desktop-node-for-routines.md)（被 0274 §9 修订）。

- **绑定**：Routine 字段「允许使用你的电脑」取值为关或一台电脑（`desktopNodeId | null`），默认关，持久变更要过确认卡。没有本机的 Routine 开关。
- **可见条件**：Routine 绑定了电脑 X ∧ X 打开了「允许 Bot 使用这台电脑」。`copy_to_computer` 另需这条 Routine 打开了「允许使用云电脑」并有 `bot.computer` 权益。浏览器 / 文件 / 命令可用，含命令（但**不能起后台命令**，`background: true` 回 `invalid_input`，ADR-0277 §7）；**GUI 不可用**，`app_*` 不出现在 Routine 的 `desktop` 包里（ADR-0276 §8）。
- **确认**：X 已信任 → 直接执行；未信任 → 每个动作推到审批手机，5 分钟超时回 `confirmation_timeout`，这一步算失败、Run 继续；没有审批手机 → `user_away`。
- **`node`**：只解析到绑定的那一台；传了别的名字回 `node_not_found`。
- **离线**：Routine 照常跑，调用回 `desktop_offline`，同一次触发里不重试。检查（条件触发器）永远不碰桌面节点。
- **与「允许自动下单」可同时开**：某次触发调用过 `desktop__*`，这一次的下单就转审批，确认卡上加一句提示。
- **绑定的电脑被移除**：字段保留原 `nodeId`，`desktop` 包对这条 Routine 消失；详情页显示横幅「绑定的电脑已移除」，可以改绑或关掉。
- **并发**：每台至多 2 条在途调用，其中 Routine 来源至多 1 条；超出回 `desktop_busy`，不排队。

## 7. 错误码（`desktop` 包封闭清单）

形状 `{ error, message }`，作为工具结果回给模型，不中断本轮。「呈现」一列：**出卡** = 客户端按错误码出固定文案；**靠模型** = 不出卡，由模型在对话里处理。卡上的动作只许是导航（如「在这台电脑上打开设置」），不给任何放宽按钮。

| 码 | 何时 | 附带 | 呈现 |
|---|---|---|---|
| `invalid_input` | schema 不过 | — | 靠模型 |
| `internal` | 内部错误 | — | 靠模型 |
| `desktop_offline` | 选中的节点不在线（含因版本过低连不上） | `name, lastSeenAt` | 出卡 |
| `desktop_unavailable` | 运维急停 `desktop.enabled = false` | — | 出卡 |
| `node_ambiguous` / `node_not_found` | 选电脑（§3.2） | 候选列表 | 靠模型 |
| `capability_unavailable` | 这一类被停用（`disabledCapabilities` / 金丝雀失败） | `capability` | 出卡 |
| `desktop_stopped` | 托盘停止或关开关（含排队中的确认与命令） | 命令附已产生的输出 | 出卡 |
| `desktop_busy` | 并发上限已满（前台在途或后台命令满额） | `reason?: "background_limit"` | 出卡 |
| `confirmation_denied` / `confirmation_timeout` / `user_away` | 动作确认的结果 | — | 确认状态卡终态 |
| `blocked_finance_site` | H1 | `reason: "finance" \| "browser_internal"`, `host` | 出卡 |
| `blocked_protected_path` | H2 | — | 出卡 |
| `browser_unavailable` | Chrome 没开或扩展没连上 | — | 出卡 |
| `element_not_found` | `ref` 失效（浏览器或 GUI），或 GUI 复验元素已变 | — | 靠模型 |
| `app_not_allowed` | GUI 目标 App 不在白名单 | `app, bundleId` | 出卡（导航「在这台电脑上添加」） |
| `blocked_app` | H3 底线命中（按元素所属 pid 判） | `bundleId` | 出卡 |
| `blocked_secure_field` | 对密码框写入 | — | 出卡 |
| `app_not_running` | GUI 目标 App 未运行 | `app` | 靠模型 |
| `app_ambiguous` | 同名多进程 | 候选列表 | 靠模型 |
| `gui_unavailable` | GUI helper 未装或未获 AX 授权 | `reason: "ax_not_granted" \| "helper_missing"` | 出卡（导航「在这台电脑上打开设置」） |
| `path_not_found` | 路径不存在 | — | 靠模型 |
| `file_too_large` | `read_file` > 10 MB、`write_file` > 1 MB、`copy_to_computer` > 25 MB | `sizeBytes, limitBytes` | 出卡 |
| `command_timeout` | `desktop__run` 超时（只前台） | 已产生的输出 | 出卡 |
| `command_not_found` | `commandId` 不存在、已过保留期或不属于本 bot | — | 靠模型 |
| `computer_unavailable` / `computer_allowance_exhausted` | `copy_to_computer` 的目标端不可用 | — | 照一期 |

包描述要写明的行为：

- `confirmation_denied`：用户拒绝了，**不要换写法重试同一件事**，问用户想怎么做。
- `blocked_*`：硬拦，不可绕过；不要改用命令或别的工具去做同一件事（例如用 `curl` 调交易所接口代替网页下单），向用户说明。
- `app_not_allowed`：不要改用 `desktop__run`（如 `osascript`）去操作同一个 App，请用户在这台电脑上添加。
- 暂时类（`desktop_busy`、`capability_unavailable`、`desktop_offline`、`user_away`、`confirmation_timeout`）：说明是暂时的。不改用别的执行端，除非用户同意。

## 8. 计费与运维开关

决策：[ADR-0266](../adr/0266-bot-desktop-node-free-no-metering-no-entitlement.md)、[ADR-0271](../adr/0271-bot-desktop-node-trail-audit-and-security-signals.md) §5、[ADR-0274](../adr/0274-bot-desktop-node-general-executor-with-action-confirmation.md) §1。

- 桌面节点**本身不计量、不扣平台额度、不设付费权益**。模型 token 照 ADR-0239 计费。平台成本只有 DO 唤醒，每个所有者每月约 $0.01。
- 唯一的例外是 `copy_to_computer`：它花的是云电脑，所以要 `bot.computer` 权益，落盘后的计算照 ADR-0255 扣额度。
- 用量（接入台数、各类调用次数、确认次数与通过率、信任开启率）只作产品指标，经 `telemetry` 帧采集，不进 BILLING_DB。
- KV `BOT_CONFIG.desktop`：现读，≤ 60 s 生效；读失败或形状不对时 fail-closed；缺键放行。各键见 §11。

## 9. 留痕、审计与安全信号

决策：[ADR-0271](../adr/0271-bot-desktop-node-trail-audit-and-security-signals.md)（被 0274 §13 修订）、[ADR-0273](../adr/0273-bot-desktop-node-consolidation.md) §5。

- **线程就是留痕**：每次调用的输入、截断后的输出、错误码、动作确认状态卡都在线程的 tool part 里。不另建 `desktop_events` 表。
- **所有者级 `AuditEvent`**：7 个 stage，`bot_id` 为空，删 bot 时保留，所有者硬删时删除。
  - `desktop_node_enrolled`（DO 写）
  - `desktop_node_removed`（DO 写，`reason: "owner" | "session_ended"`）
  - `desktop_node_disabled`（DO 写）
  - `desktop_trust_changed`（由镜像差异推出，`source: "node_reported"`；`on | off`，关闭时记哪一端）
  - `desktop_approver_changed`（加 / 删审批手机；加由镜像差异推出，删由 DO 写）
  - `desktop_gui_apps_changed`（App 白名单增删，由镜像差异推出，`source: "node_reported"`；ADR-0276 §11）
  - `desktop_security_incident`（由遥测推出，`source: "node_reported"`）
- **本机审计日志**：只有 main 写，执行器经 `MessagePort` 交记录。
  - 记每个动作（不存输出）：浏览器记 host + path（去掉 query 与 fragment）与动作类别；文件记路径；命令记完整命令与 cwd。另记确认结果与由哪端批（电脑 / 哪部手机 / 已信任）、后台命令的启动 / 结束 / 停止与停止由哪端发起、信任与审批手机变化、安全信号、连接与断开。
  - 放在 userData 里，滚动保留 90 天，可查看、导出（JSON Lines）、清空，不上传。
  - 移除节点或登出时**保留**。
- **安全信号**：
  - 事故：`canary_breach`、`debug_launch_rejected`、`approval_signature_invalid`、`gui_helper_caller_rejected`（ADR-0276）、`safe_storage_tampered`（Safe Storage 条目缺失 / 解不开 / `cdat` 变了，ADR-0277 §10）。
  - 拦截：`blocked_finance_site`、`blocked_protected_path`、`blocked_app`、`blocked_secure_field`、`confirm_input_rejected`（加固确认窗拒掉非硬件点击，ADR-0275 §7；读屏 / 远程桌面也会触发，故不算事故）。
  - 健康：`canary_unavailable`、`helper_spawn_failed`、`main_ax_granted`（ADR-0275 §6）、`gui_ax_not_granted`（ADR-0276）。
  - 「安全事件为 0」= 事故类信号的全平台计数为 0；计数 > 0 即告警。
  - `canary_breach` 自动停用 `files` / `shell`；其余事故由运营按 `disabledCapabilities` / `minAppVersion` 处置。
- **`debug_launch_rejected`**：main 退出前写日志，并在 userData 留「待上报」标记；下次正常启动由执行器上报，然后清除标记（ADR-0273 §5）。
- **`telemetry` 帧**：走节点 WS，按字段白名单构造，零内容：信号类别、信号码、`reason`、能力类别、错误码、确认结果与端、`toolCallId`、App 版本、macOS 版本、计数、时间窗。不带路径、host、URL、命令、节点名；测试要断言多余字段会被丢弃。
  - 事故与健康类立即发；计数类本地聚合，最多每 15 分钟一帧。
  - 不可关闭，但在隐私页与接入说明里披露。
  - 确认通过率 = 允许一次 ÷ 确认次数，按端（电脑 / 手机）分开；`user_away` 与超时单列。

## 10. 三端 UI 结构

基于 [原型：桌面节点三端 UI 结构](https://linear.app/forsigner/issue/SIGLA-2232)（原型按旧方案做；本节按 ADR-0274 改写，下列改动需原型或稿面跟进）。

1. **Bot 设置 · 执行端**：一个「执行端」区，云电脑与每台电脑并列成摘要行（名字、在线 / 最后在线、已信任 / 需确认）。点行进二级详情页：
   - 开关（远程只能关）；
   - 信任这台电脑（远程只能关；本机可开，经加固确认窗）；
   - 审批手机列表（加只在电脑上扫码；删三端都可）；
   - 后台命令列表（在跑与 24 h 内结束；三端都能停，ADR-0277 §8）；
   - 允许操控的 App（GUI，下一版；加只在电脑上经加固确认窗；删三端都可；附 AX 授权状态，ADR-0276 §3）；
   - 最近活动、改名、移除。
   - 空态是一行安装引导。mobile 用 push 两屏。
2. **桌面首次接入**：3 步引导：说明（能做什么、每步会问你、两条硬拦）→ 安装 Chrome 扩展 → 扫码添加审批手机（可跳过）。
3. **确认窗**（电脑）：一个骨架，按动作类别换参数区（浏览器 URL + 元素 + 输入文字 / 文件路径 + 内容摘要 / 命令 + cwd）；三个按钮；排队「1/N」与 5 分钟倒计时。
4. **手机批准**：推送通知 → App 内批准卡（同一份结构化动作，拒绝 / 允许一次）；扫码添加审批手机的流程与结果页。
5. **托盘**：只用菜单栏图标，使用中高亮。下拉菜单列出：来源（bot 名 / Routine「名字」）、停止、后台命令（每条摘要 + 已运行时长 + 单独停止，另有「停止全部后台命令」；在跑时标「阻止睡眠中」）、最近活动、开关、信任状态（可关）、打开设置。**停止 = 停掉当前调用与排队中的确认，开关与后台命令不变**。
6. **线程卡**：每张卡的卡头标「在 <名字> 上」，**云电脑的卡也标**。新增网页卡、动作确认状态卡（6 态）、后台命令卡（运行中 / 已结束 / 已停止，只给「停止」），按 §7 出错误卡。`desktop_command` 来源的 Run 在线程里按非用户来源展示。
7. **Routine**：确认卡上加一行「允许使用你的电脑」，写明未信任时每一步会推到手机确认、电脑离线时这一步会失败。电脑被移除时显示横幅（§6）。
8. **文案**：「你的电脑」、「信任这台电脑」风险说明（§4.5）、「交易所和钱包网页只能看」、Chrome 调试提示条的解释、遥测字段披露。两壳都走 i18n。

**需落 canvas 的稿**（归大佬 design-edit，不在本 map）：执行端列表 + 空态 · 电脑详情（远程版 / 本机版，含信任与审批手机）· mobile 执行端 push 两屏 · 桌面首次接入 3 步 · 扫码添加审批手机（电脑二维码 / 手机扫码 / 成功）· 确认窗（三类参数区、排队、倒计时、信任二次确认框）· 手机推送与批准卡 · 托盘菜单（空闲 / 聊天 / Routine / 已信任 / 开关关）· 线程卡（网页卡、执行端标签、确认状态卡 6 态、错误卡）· Routine（确认卡行、已移除横幅）· GUI（下一版）：允许操控的 App 列表与添加流程、AX 授权引导、确认窗 GUI 参数区、App 卡。

## 11. 配置键（KV `BOT_CONFIG.desktop`）

| 键 | 缺省 | 失败时 | 出处 |
|---|---|---|---|
| `enabled` | `true` | fail-closed = 关；关时连接以 `4003` 断开，回 `desktop_unavailable` | 0266 §4 |
| `maxNodesPerOwner` | 10 | 用缺省 | 0266 §5 |
| `disabledCapabilities` | `[]`（取值 `browser` / `files` / `shell` / `gui`） | 四类全停 | 0274 §1 / 0276 §11 |
| `minAppVersion` | 无 | 拒绝；ticket 回 `426 app_outdated`，已在线的旧版在下一次巡检时断开 | 0271 §5 / 0273 §6 |
| 每台并发 / 其中 Routine | 2 / 1 | 用缺省 | 0267 §7 |
| `financeSites` | `[]`（与随包底线取并集，只能追加） | 只用底线 | 0274 §6 |
| `financeApps` / `guiBlockedApps` | `[]`（与随包 H3 底线取并集，只能追加） | 只用底线 | 0276 §5 |
| 快照截断上限 | 16,000 字符 | 用缺省 | 0274 §7 |

随包常量（**不进 KV**）：资金类名单底线（host + App）、H2 黑名单、H3 底线、GUI 禁止的动作集、读写上限（10 MB / 1 MB / 25 MB / 500 条 / 8 层 / 2 万条目 / 2 s）、命令超时（120 / 600 s）、输出上限（4 MiB）、后台命令（每台 3 条 / 最长 6 h / 日志 64 MiB / 保留 24 h）、父会话巡检间隔（5 min）、确认路由（电脑 20 s 后推手机、总等待 5 min）、批准签名时间窗（±120 s）、扫码二维码有效期（2 min）。

## 12. 待实测（spike）

本 map 只做设计，下面各项随对应切片的实现 spike 处理。

| # | 测什么 | 卡什么 | 测不通 | 出处 |
|---|---|---|---|---|
| A4 | 含 `debugger` + `<all_urls>` 的扩展在 Chrome Web Store 的审核时长与问询（外部） | **浏览器对外发布** | 无退路，提前送审 | 0274 §10 |
| A5 | `chrome.debugger` 附着 / 脱离对用户正在用的标签的干扰（提示条、焦点） | 浏览器体验 | 只在「Sigla」标签组里写 | 0274 §7 |
| | ✅ 实测（SIGLA-2250，真 Chromium headed）：附着 / 脱离不改焦点、当前元素、选区、滚动与标签激活态，不触发页面重载，附着期间键盘与滚轮照常；「Sigla 正在调试此浏览器」提示条是 Chrome 自带（ADR-0274 §7 已接受），不在页面 / CDP 观察面。**写不限制在「Sigla」组**。见 [`desktop-extension/FINDINGS.md`](../spikes/desktop-extension/FINDINGS.md) | | | |
| S1 | Developer ID 签名 + 公证后，执行器能否经 `sandbox-exec` 起 helper 与 `zsh`，金丝雀能否通过 | **`files` / `shell` 首发** | 浏览器先发，`files` / `shell` 顺延 | 0265 §6 / 0274 §10 |
| | ✅ 公证包实测（SIGLA-2254）：执行器经 disclaim 启动器起 `sandbox-exec` + 签名 Swift helper 正常，金丝雀 `canary_passed`；`files` 首发不顺延（`shell` 随命令切片）。见 [`desktop-files-sandbox/FINDINGS.md`](../spikes/desktop-files-sandbox/FINDINGS.md) | | | |
| S2 | 执行器与沙箱子进程读 main 的 Safe Storage 条目时，是弹 ACL 框还是静默返回（SIGLA-2240 已按机制测：弹 login 密码框；exec Sigla main 须 `process-exec` 才挡住）；公证 Developer ID 包重跑 FINDINGS §3.1–§3.3 | **对外发布** | 改方案 | 0265 §6 / 0277 §9 |
| | ✅ 公证包复跑（SIGLA-2254）：exec Sigla main `EPERM`；沙箱里 `security … -w` 读 Safe Storage 弹 login 密码框、不静默返回；只读属性不弹框（§5.5 已列）。见 [`desktop-files-sandbox/FINDINGS.md`](../spikes/desktop-files-sandbox/FINDINGS.md) | | | |
| K1 | 防换钥：条目被删 / 被换 / `cdat` 变化时 main 不静默新建 key、记 `safe_storage_tampered`；AX 写入 `AXSecureTextField` 能否放行 Keychain 弹框 | **对外发布** | 不发布 | 0277 §10 |
| | ✅ 公证包实测（SIGLA-2243）：删 / 种条目均记事故、归档旧 key、不弹密码框；AX 一项未测。见 [`desktop-shell-hardening/FINDINGS.md`](../spikes/desktop-shell-hardening/FINDINGS.md) §4 | | | |
| K2 | data protection keychain + access group 能否在 Developer ID + Electron addon 下落地（provisioning profile、`keychain-access-groups`） | 无（评估项） | 保持 `safeStorage` + 防换钥 | 0277 §10 |
| K3 | 沙箱里 Claude Code / Codex / pi 后台跑满 30 min 的端到端（登录态、非交互、输出增量、睡眠恢复、Sigla 退出回收） | 后台命令体验 | 调整包描述提示 | 0277 §1–§4 |
| | ✅ 实测（SIGLA-2256，开发构建原生件 + 真 H2 profile）：`claude -p` 在沙箱里直接登录并修好单测；`codex exec` 缺省 `--sandbox workspace-write` 起不来（嵌套 Seatbelt 被拒），`--sandbox danger-full-access` 正常——**包描述已改**；`pi` 可执行；30 min 41 s 跑满 `exited 0`，122 次游标增量读；沙箱里读不到日志目录；崩溃回收（逃逸进程按标记文件 SIGKILL、补记 `app_quit`）由 darwin 测试覆盖。睡眠恢复未测（共享工作机不能睡），6 h 上限已改按墙钟。见 [`desktop-background-commands/FINDINGS.md`](../spikes/desktop-background-commands/FINDINGS.md) | | | |
| S3 | 翻 fuse + 启动自检后，SIGLA-2215 的绕过表全部失效；渲染层进 asar 后 CSP e2e 仍绿 | **对外发布** | 不发布 | 0265 §6 |
| | ✅ 公证包实测（SIGLA-2243）：绕过表全部失效；未打包 CSP e2e 绿，签名包上 CSP 无驱动可直接验。见 [`desktop-shell-hardening/FINDINGS.md`](../spikes/desktop-shell-hardening/FINDINGS.md) §4 | | | |
| S4 | 节点密钥能否放 Secure Enclave | 无 | 用普通 Keychain 条目 | 0262 §1 |
| S5 | 访问 `~/Documents` / `~/Desktop` / iCloud 时 TCC 弹框的主语与频率 | 文件体验 | 调整引导文案 | 0265 §6 |
| | ✅ 实测（SIGLA-2254）：首次访问 `~/Documents` / `~/Desktop` 弹「"Sigla Testnet" would like to access files in your Documents folder」，主语是 Sigla；弹框期间 helper 等待，启动器单次时限因此放到 60 s。见 [`desktop-files-sandbox/FINDINGS.md`](../spikes/desktop-files-sandbox/FINDINGS.md) | | | |
| S6 | 每次现起沙箱子进程的开销（目标 < 100 ms） | 文件 / 命令性能 | 改为常驻 helper | 0265 §6 |
| | ✅ 实测（SIGLA-2254，公证包）：中位 40–41 ms、p95 ≤ 57 ms，**不改常驻 helper**。见 [`desktop-files-sandbox/FINDINGS.md`](../spikes/desktop-files-sandbox/FINDINGS.md) | | | |
| S12 | 黑名单 profile 下，Homebrew / pyenv / nvm / conda / git / docker CLI 能否正常跑 | `shell` 体验 | 调整 profile | 0274 §6 |
| | ✅ 公证包实测（SIGLA-2255，`Sigla-Testnet-1.0.0-mac-universal`，Developer ID `724DYNL74A` + notarize 通过）：直接用包内 `sigla-sandbox-spawn` / `sigla-procs` 跑同一套 H2 profile——`brew 7.0.13` / `git 2.55.0` / `docker 24.0.7` 正常出版本号；本机未装 `pyenv` / `nvm` / `conda`，记 absent，未验证。`commandRunner.darwin.test.ts` 的 S12 用例按本机安装情况跑（缺的记 absent，装了的必须出结果） | | | |
| S13 | 黑名单能否挡住经 `osascript` / `open` / 符号链接 / firmlink 读 Sigla userData 与 Keychain | **H2** | 修 profile；挡不住不发 `files` / `shell` | 0274 §6 |
| | ✅ 实测（SIGLA-2254，公证包）：直接读 / 符号链接 / firmlink / volfs / 硬链接 / clonefile / 经 relay socket 连接全被拒；`osascript` 经 Finder、`open -a` 在沙箱内拿不到路径元数据而失败。**HFS 字符串路径余项已补测（SIGLA-2255，公证包）**：受保护目录（realpath 写进 profile）里 `osascript -e 'read file "Macintosh HD:private:tmp:…"'` 回 `-1700`、`tell application "Finder"` 回 `-10004`（privilege violation），都读不到内容；`cat` 直接读同样 `Operation not permitted`。见 [`desktop-files-sandbox/FINDINGS.md`](../spikes/desktop-files-sandbox/FINDINGS.md) | | | |
| C2 | double-fork + `setsid` 逃逸后，残留扫描能否全部找到 | `shell` | — | 0274 §8 |
| | ✅ 公证包实测（SIGLA-2255，`Sigla-Testnet-1.0.0-mac-universal`，Developer ID `724DYNL74A` + notarize 通过）：后台 `perl` 立即 `setsid` 逃出进程组、父 shell 退出后，包内 `sigla-procs` 按继承的 fd 3 找到并 SIGKILL，`leftoverProcesses: 1`、逃逸进程已消失；同一包里超时 1 s 整组回收（`before-timeout` 输出保留，1.2 s 收尾）。已知盲区：显式 `close(3)` 的逃逸进程扫不到 | | | |
| S14 | 加固确认窗：AXPress / 合成点击 / 伪造 pid / 合成回车全拒、真人放行（公证包复测）；覆盖层点击劫持与光标瞬移两道防线有效；`NSAlert` 确认可被 AXPress（佐证禁用） | **整个桌面节点对外发布** | 不发布 | 0275 §3 |
| | ⏳ 部分（SIGLA-2247）：公证包上 AXPress（按钮不在 AX 树）/ 合成点击 / 伪造 pid / 合成回车全拒，`NSAlert` 可被 AXPress 已证；**真人放行、覆盖层、光标瞬移须真人硬件点击，待补测，补齐前不对外发布**。见 [`desktop-hardened-confirm/FINDINGS.md`](../spikes/desktop-hardened-confirm/FINDINGS.md) | | | |
| S15 | disclaim 后文件 helper / `zsh` 访问 `~/Documents` 等 TCC 目录：是以自己名义弹框还是静默拒绝；确认子进程不继承 Sigla 的 AX / 屏幕录制 | 文件 / 命令体验 | 命令读不到受保护目录时提示改用文件工具；不退回不 disclaim | 0275 §6 |
| | ✅ 实测（SIGLA-2254，公证包）：disclaim 生效——调用方是终端，框上主语却是「Sigla Testnet」（helper 按所在包归属），以 Sigla 名义弹框等待，不是静默拒绝。**AX / 屏幕录制继承已补测（SIGLA-2255，公证包）**：同一份探针在调用方（终端，`ax=1 screen=1`）与经 `sigla-sandbox-spawn` disclaim 的沙箱子进程（`ax=0 screen=0`）结果不同，子进程没有继承调用方的 AX / 屏幕录制授权。见 [`desktop-files-sandbox/FINDINGS.md`](../spikes/desktop-files-sandbox/FINDINGS.md) | | | |
| S16 | 公证包下 `Sigla GUI Helper.app` 的父签名校验、XPC audit token + `setCodeSigningRequirement` 认证有效；非 main 调用被拒 | **GUI 发布** | 不发 GUI | 0276 §10 |
| S17 | 按元素 pid 判定拦住：系统代绘对话框（SecurityAgent / coreautha / TCC 弹窗）、焦点寻址、`--window-id`、内嵌 WebView 宿主 | **GUI 发布** | 不发 GUI | 0276 §10 |
| S18 | Excel / Numbers / Telegram / Discord / Lark 等的动作成功率与快照预算（skeleton + 下钻） | GUI 体验 | 调整引导与默认推荐 | 0276 §10 |
| M1 | iOS / Android 审批密钥（Secure Enclave / StrongBox）生成、签名与解锁策略 | **手机批准** | 只在电脑上批，手机只看状态 | 0274 §5 |
| | ⏳ 未跑（SIGLA-2252）：原生模块已就位（`apps/mobile/modules/sigla-approval-key`：iOS `SecKeyCreateRandomKey` + `kSecAttrTokenIDSecureEnclave` + `whenUnlockedThisDeviceOnly` / `.privateKeyUsage`；Android AndroidKeyStore StrongBox → TEE），签名器 JS 侧过接缝 F 向量；**真机生成 / 签名 / 解锁策略实测待补**（iPhone 16 当时不可用、无 Android 设备）。补测前手机批准（SIGLA-2253）不对外发布 | | | |

## 13. 与产品文档的分歧（交大佬）

产品文档归大佬，本 map 没有改它。改向后多数分歧已消失，剩下：

| # | 产品文档 | 定案 | 出处 |
|---|---|---|---|
| 1 | 分期 A → B → C，每档单独上线；A 只读浏览 | **不分档**，浏览器读写、文件读写、命令同一版本发布 | 0274 §1 / §10 |
| 2 | 计费、付费权益待定 | **桌面节点免费**：不计量、不扣额度、不设权益；只有 `copy_to_computer` 要 `bot.computer` | 0266 |
| 3 | 按站点 / 目录 / 命令前缀授权，「总是允许」按范围 | **没有范围授权**；未信任时每个动作确认，「总是允许」= 信任整台电脑 | 0274 §3–§4 |
| 4 | A 档经 CDP 连指定 profile | **自研扩展 + `chrome.debugger` + Native Messaging**，只支持 Google Chrome | 0274 §7 |
| 5 | 人不在电脑前推手机批准（待定） | **手机可批**，审批密钥签名、接入时扫码钉住，DO 只转发 | 0274 §5 |
| 6 | Routine 二期默认不开放 | **Routine 可用浏览器 / 文件 / 命令**（GUI 除外，ADR-0276 §8），须绑定一台电脑；未信任时每步推手机确认 | 0274 §9 |
| 7 | 不变量 1：执行器跑在 sandbox profile 里 | 执行器本身不进沙箱；文件与命令在每次现起的**黑名单** Seatbelt 子进程里跑，只挡 Sigla 自己 | 0265 / 0274 §6 |
| 8 | 不变量 5：撤销即断，不依赖桌面端配合 | 移除与关开关当场断开；父会话结束 ≤ 5 分钟断开 | 0262 §4 |
| 9 | 用户看到的是「设备」与设备列表 | 界面叫「你的电脑」，设置里是「执行端」区 | CONTEXT / 2232 |
| 10 | 明确不做：bot 在本机浏览器里操作 CEX / 钱包网页 | 一致，由 H1 硬拦实现；但命令经本机交易所 API key 动钱不受 H1 保护（§5.5） | 0274 §6 |

## 14. 曳光弹切片建议

供 `/to-tickets` 拆票；每片都端到端可演示。**前置**：一期的「云电脑首片：单机 computer__exec 曳光弹」（SIGLA-2196）已合入。

0. **桌面壳加固**（可以先于桌面节点独立落地）：翻 7 个 fuse、渲染层挪进 asar、CI 断言、启动自检 + 待上报标记；main 防换钥（Safe Storage 缺失 / 解不开不静默新建、`cdat` 比对、`safe_storage_tampered`）；跑 S3 / K1。
1. **曳光弹：`desktop__browser_read`，电脑上确认**（一台电脑、unpacked 扩展）：
   - `contexts/bot`：`ToolLayer` 改为 `execution`；`ToolEffect` 加 `desktop_action`；`desktop` 包契约、结构化动作与 `actionHash`、可见性纯函数、`node` 解析、错误码；卡片外壳加 `executionTarget`、网页卡与确认状态卡 kind。
   - `apps/bot`：节点行与迁移；`/desktop-nodes/enroll|claim`、节点签名换 ticket；`/ws?node=` 分支与 `node:<id>` tag；`4005` / `4006`；下发前复验、5 分钟巡检；执行账本；确认状态帧；`desktop.enabled` 急停。
   - `apps/desktop`：main 开关与加固确认窗原生 addon（拒绝 / 允许一次，§4.6 七条防线）；跑 S14；执行器（`utilityProcess`、净化 env、节点密钥）；relay 与 Unix socket；扩展的 `tabs` / `read`；托盘最小指示与停止。
   - web：设置执行端区、网页卡、确认状态卡、「在 <名字> 上」标签。
2. **扩展送审**：manifest 即终态权限集，与切片 1 并行；跑 A4。
3. **浏览器写 + H1**：`chrome.debugger` 附着 / 脱离、`ref` 快照、`act` 六种动作、截图；资金站点纯函数（执行器与扩展共用）+ 底线 + KV 追加；`blocked_finance_site` 卡；跑 A5。
4. **信任这台电脑**：本机开关请求 + 加固确认窗、确认窗第三个按钮、三端只能关、镜像与 `desktop_trust_changed`。
5. **手机批准**：审批密钥（iOS / Android）、扫码钉住（二维码 / HMAC / 加固确认后 main 写入）、推送与批准卡、执行器验签、20 s 转推与锁屏直推、`confirmation_resolved` 广播、审批手机列表与删除、`approval_signature_invalid`；跑 M1。
6. **文件**：沙箱启动器（disclaim spawn）+ 黑名单 profile 生成（纯函数单测；Sigla.app 含 `process-exec`、不拒 Keychain）、Swift helper（list / read / write）、H2 预判与 `blocked_protected_path`、金丝雀（读探针 + exec Sigla main）与 `capability_unavailable`；跑 S1 / S2 / S5 / S6 / S13 / S15。
7. **命令**：`zsh -lc` 执行、环境净化、串行队列、进程组回收与残留扫描、终端卡字段；跑 S12 / C2。
7b. **后台命令**：`background` 参数与 `command_output` / `command_stop` / `command_list`、本 bot 归属、落盘日志与上限、`powerSaveBlocker`、生命周期回收、`command_finished` 帧（离线缓存补交）、DO 以 `desktop_command` 来源唤起 Run 并推送、后台命令卡、托盘与电脑详情列表、DO 镜像；跑 K3。
8. **`desktop__copy_to_computer`**：复用一期上传的落盘入口（SIGLA-2204），`bot.computer` 门。
9. **留痕与信号**：6 个审计 stage、本机审计日志（main 独占，90 天，查看 / 导出 / 清空）、`telemetry` 帧白名单编解码器、事故告警、`disabledCapabilities` / `minAppVersion`、隐私页披露。
10. **多台电脑与 Routine**：`node_ambiguous` / `node_not_found`、改名、远程关开关与移除；Routine `desktopNodeId` 字段与确认卡、未信任时推手机、`desktop_busy` 计数、托盘标来源、「绑定的电脑已移除」横幅。
11. **mobile 壳**：执行端 push 两屏、线程卡 / 网页卡 / 确认状态卡 / 错误卡，对齐 web（批准卡在切片 5）。
12. **GUI 操控**（首发之后）：`Sigla GUI Helper.app`（独立签名、父签名校验、XPC audit token、agent-desktop FFI 钉版本重签）；App 白名单（本机加固确认添加、三端移除、镜像与 `desktop_gui_apps_changed`）；H3 底线与按元素 pid 判定、secure 字段写保护、禁止动作集；`app_list` / `app_read` / `app_act` 契约、结构化动作复验、App 卡与错误卡；AX 授权引导与 `gui_ax_not_granted`；`disabledCapabilities: gui`；跑 S16 / S17 / S18。
