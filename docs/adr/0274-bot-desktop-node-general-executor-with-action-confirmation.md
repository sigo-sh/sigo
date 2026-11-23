---
status: accepted
date: 2026-11-10
supersedes:
  - 0263-bot-desktop-node-local-confirmation-on-this-computer-only
  - 0264-bot-desktop-node-first-release-scope
  - 0268-bot-desktop-node-browser-read-boundary
  - 0269-bot-desktop-node-directory-read-boundary
  - 0270-bot-desktop-node-command-tier-boundary
amends:
  - 0261-bot-desktop-node-tool-surface-and-execution-target-model
  - 0265-bot-desktop-node-executor-process-isolation
  - 0267-bot-desktop-node-for-routines
  - 0271-bot-desktop-node-trail-audit-and-security-signals
  - 0273-bot-desktop-node-consolidation
superseded_by: []
amended_by:
  - 0275-bot-desktop-node-hardened-confirmation-against-synthetic-input
  - 0276-bot-desktop-node-gui-control-via-signed-ax-helper
  - 0277-bot-desktop-node-background-commands-and-keychain-open
codified_in: []
---

# 0274. 桌面节点改向：通用执行器、能力全开、动作确认兜底，手机可批

Date: 2026-11-10

## Status

**部分被 [ADR-0275](./0275-bot-desktop-node-hardened-confirmation-against-synthetic-input.md) 修订**（2026-11-10）：§3 电脑上的确认窗改为原生加固确认窗、只认硬件点击、无键盘路径；§4 打开信任改经加固确认窗，渲染层与托盘只能请求；§5 添加审批手机写入前须加固确认；§13 新增 `confirm_input_rejected` / `main_ax_granted`。

**部分被 [ADR-0276](./0276-bot-desktop-node-gui-control-via-signed-ax-helper.md) 修订**（2026-11-10）：§1 能力类新增 `gui`；§2 新增 `desktop__app_list` / `app_read` / `app_act`；§3 GUI 动作同样确认；§4 信任不越过 App 白名单；§6 新增 H3（按 App 的随包底线硬拦）；§9 Routine 不见 GUI；§10 GUI 不随首发；§12 / §13 新增 GUI 错误码、信号与审计 stage。

**部分被 [ADR-0277](./0277-bot-desktop-node-background-commands-and-keychain-open.md) 修订**（2026-11-10）：§2 `desktop__run` 加 `background`，新增 `desktop__command_output` / `command_stop` / `command_list`；§3 后台命令只在启动时确认；§6 H2 放开 Keychain、Sigla.app 加拒 `process-exec`、金丝雀加 exec 一项；§8 只有后台命令可在调用返回后继续运行；§9 Routine 不能起后台命令；§12 / §13 新增 `command_not_found`、事故信号 `safe_storage_tampered`。

Accepted（2026-11-10，SIGLA-2236 设计会话）。大佬拍板四问：交易所 / 钱包页能读不能写；保留「桌面节点永不碰交易私钥」，沙箱改黑名单；手机和这台电脑都能批；「总是允许」= 信任整台电脑。其余细节大佬授权按最佳实践代决（下文标「代决」）。所属 map：SIGLA-2213「Bot 桌面节点（你的电脑）系统设计」。

推翻与修订：

- **推翻** ADR-0263（本机确认只在这台电脑上）、ADR-0264（首发 A + B、C 下一版）、ADR-0268（A 档只读与站点授权）、ADR-0269（B 档目录授权与密钥硬拦）、ADR-0270（C 档命令规则与硬拒）。
- **修订** ADR-0261（工具清单、效果档、可见性、错误码）、ADR-0265 §2 / §5（沙箱从白名单改黑名单）、ADR-0267（Routine）、ADR-0271（审计 stage 与信号口径）、ADR-0273 §1–§4（档位与硬拦收口）、ADR-0218（适用范围补一句）。
- **不变**：ADR-0262（身份、接入、撤销；「放宽只在本机」在本文里只剩「信任这台电脑」一个开关）、ADR-0265 §1 / §3 / §4（两层进程、fuse、启动自检）、ADR-0266（免费、急停、台数上限）。

规格：[`docs/bot/desktop-node.md`](../bot/desktop-node.md)（随本 ADR 重写）。术语见 `contexts/bot/CONTEXT.md`「动作确认」「信任这台电脑」「审批密钥」。

## Context

- 原方案按「最小授权」设计：A 只读浏览、B 只读授权目录、C 按精确命令规则，范围外只在本机确认，手机批不了。它比竞品窄一档，代价是用户要先在本机一项项授权，人不在电脑前时 bot 几乎做不成事。
- 竞品的主流形态（产品文档「竞品一览」）：OpenClaw Nodes、Grok Bot devices 是通用执行器、能力全开；Grok 直接开放命令执行，逐条审批兜底；Claude in Chrome、Comet、Manus Browser Operator 在浏览器里可读可写；审批普遍能在手机上点。
- 大佬的判断：Sigla 的用户就是电脑和手机的主人，体验应对齐竞品；交易场景特有的风险用两条硬拦兜住，不靠收窄能力。
- 仍成立的事实：执行器与 main 同一用户运行，没有沙箱时能读 Sigla 的 userData、重启 Sigla.app 绕过 Keychain ACL（SIGLA-2215）；Chrome 扩展用 `debugger` 权限才能派发可信输入事件（SIGLA-2216）；DO 被攻破时，凡是「DO 说批准了」的设计都会被伪造（ADR-0263 的出发点）。

## Decision

### 1. 一台电脑接入即能力全开

- 不再有 A / B / C 授权档，不再有站点、目录、命令规则授权。打开「允许 Bot 使用这台电脑」后，三类能力一起可用：**浏览器**（读写）、**文件**（读写）、**命令**（shell）。
- 运维仍可按类停用：KV `BOT_CONFIG.desktop.disabledCapabilities`（取代 ADR-0271 的 `disabledTiers`），取值 `browser` / `files` / `shell`。被停的类回 `capability_unavailable`。

### 2. 工具清单（修订 ADR-0261 §2–§3）

| 类 | 工具 | 入参 | 说明 |
|---|---|---|---|
| 浏览器 | `desktop__browser_tabs` | `{ node? }` | 列出打开的标签 `{ tabId, url, title, active }` |
| 浏览器 | `desktop__browser_read` | `{ tabId? \| url?, node? }` | 可见文本快照；给 `url` 时在「Sigla」标签组里新开 |
| 浏览器 | `desktop__browser_screenshot` | `{ tabId, node? }` | 可见区截图 |
| 浏览器 | `desktop__browser_act` | `{ tabId, action, node? }` | `action` ∈ `navigate {url}` / `click {ref}` / `type {ref, text}` / `press {key}` / `scroll {dy}` / `select {ref, value}`；`ref` 来自上一次快照的元素编号 |
| 文件 | `desktop__list_files` | `{ dir, glob?, node? }` | 同原 B 档上限 |
| 文件 | `desktop__read_file` | `{ path, offset?, limit?, node? }` | 同原 B 档上限 |
| 文件 | `desktop__write_file` | `{ path, content, node? }` | 覆盖写，≤ 1 MB 文本；父目录须已存在 |
| 文件 | `desktop__copy_to_computer` | `{ path, node? }` | 不变，另需 `bot.computer` 权益（ADR-0266 §3） |
| 命令 | `desktop__run` | `{ command, cwd?, timeoutSec?, node? }` | `/bin/zsh -lc <command>`；同一节点串行 |

- `ToolEffect`：`desktop_command` 改名 `desktop_action`，所有 `desktop__*` 都是它（含读）。推导 `recovery: report`、`clearableOutput: false`，不建 Approval。
- 可见性：至少一台节点开着开关，整个 `desktop` 包可见；停用类、离线、急停都不改可见集，只在调用时回码（承 ADR-0261 §5）。
- 候选与 `node` 解析不变（ADR-0261 §4）；`capability_not_granted` 删除。
- 输出恒污染、nonce 信封、每 Run 12 次预算、卡片标执行端：不变。

### 3. 动作确认：每个动作都确认，除非信任了这台电脑

- **动作确认**（取代「本机确认」）：执行器每执行一个 `desktop__*` 前，同步请求一次人的同意。读也确认（代决：读文件、读网页会把内容送进云端模型，属于隐私决定）。
- 选项：
  - 在这台电脑上：**拒绝 / 允许一次 / 信任这台电脑**。
  - 在手机上：**拒绝 / 允许一次**。
- 确认内容按结构化动作渲染（bot 名、用户原话摘要、动作类别、精确参数：URL + 元素描述 / 路径 / 完整命令 + cwd），恒带污染提示。防误点照 SIGLA-2232（约 1 s 后可点、默认焦点拒绝）。
- **路由**（代决）：
  - 屏幕未锁：先在这台电脑上弹窗；20 s 没人点，同时推到已配对的手机。
  - 屏幕已锁：直接推到手机。
  - 先到的决定生效，另一端的提示随即关闭。总等待 5 分钟，超时回 `confirmation_timeout`。
  - 锁屏且没有可用的审批手机：回 `user_away`。
- **仍是同步等待、不是 Approval**（承 ADR-0263 §5 的理由）：不进 `approvals` 表，结论随工具结果回模型。由桌面输出产生的下单意图照旧走写管线 Approval（ADR-0218 / 0197），动作确认不豁免它。
- 同一节点的确认排队，逐个显示。托盘停止、关开关时，排队中的确认回 `desktop_stopped`。

### 4. 信任这台电脑

- 一个开关，**只能在这台电脑上打开**（main 原生确认框，写明「之后 bot 在这台电脑上做任何事都不再问你，包括删除文件、运行命令、在网页上发帖」），**哪一端都能关**（承 ADR-0262 §3「放宽只在本机」）。默认关。
- 打开后，所有动作不再确认，只受 §6 的硬拦约束。
- 关闭立即生效，含正在排队的动作回到确认。

### 5. 手机审批的真实性：审批密钥 + 接入时扫码钉住

DO 只转发、伪造不了批准（承 ADR-0263 的威胁模型；即原规格 §13 #1 记下的唯一可接受形态）。代决：

- **审批密钥**：手机 App 在 Secure Enclave 生成 P-256 密钥，不可导出，可访问性 `whenUnlockedThisDeviceOnly`（手机解锁即可签，不逐次要 Face ID）。一部手机一把，跟随该手机的设备会话。
- **钉住**：接入电脑或之后在电脑设置里「添加审批手机」时：
  1. 执行器在本机生成 32 字节随机数 `k`，main 显示二维码 `{ nodeId, nodePubKey, k }`；`k` 只走屏幕与摄像头，DO 看不到。
  2. 手机扫码，经 DO 回传 `{ approverPubKey, mac = HMAC(k, nodeId ‖ approverPubKey) }`。
  3. 执行器验 `mac` 后把 `approverPubKey` 写进 main 的本机授权。DO 换不了公钥，因为它不知道 `k`。
- **每次批准**：手机签 `{ requestId, nodeId, actionHash, decision, ts }`；执行器验签名、公钥在钉住列表里、`actionHash` 等于它将要执行的那份结构化动作、`ts` 在窗口内、`requestId` 未用过，才执行。
- **撤销**：手机登出或设备会话结束，DO 通知执行器删掉该公钥；三端都能在电脑详情里移除某部审批手机（收紧，哪端都能做）。
- 只有 iOS / Android 的 Sigla App 能当审批手机；web 不能批。

### 6. 两条硬拦（不可确认，信任也覆盖不了）

**H1 资金类网站只读**：

- `desktop__browser_act` 的目标标签，其顶层 URL 命中资金类名单时，回 `blocked_finance_site`。读、截图、导航进入照常。
- 名单 = 随包底线 ∪ KV `BOT_CONFIG.desktop.financeSites`（只能追加）。底线覆盖：中心化交易所与券商、银行与支付、Web 钱包与 DeFi 前端、Hyperliquid 与 Sigla 自家域名；按 host 后缀匹配。
- `chrome-extension://*`（钱包扩展弹窗）、`chrome://*` 页面一律不能写。
- 每次 act 前判当前顶层 URL；act 引起导航落到名单内，后续 act 照拦。
- 判定在执行器与扩展两处各做一次。

**H2 碰不到 Sigla 自己**：

- 文件工具与命令都在 Seatbelt 子进程里跑，profile 改为 **`(allow default)` + 黑名单**（修订 ADR-0265 §2 / §5）：拒读写 `~/Library/Keychains`、Sigla userData（两个网络）、Sigla.app、Sigla Chrome 扩展的数据目录、`/usr/bin/security`、Sigla 的本地 socket；拒 `appleevent-send` 到 Sigla。
- 执行器本身仍不进沙箱、不碰模型给的路径与命令；fuse、渲染层进 asar、启动自检不变（ADR-0265 §3 / §4）。
- 金丝雀自检改为：沙箱里读 Sigla userData 下的探针，必须 `EPERM`；失败即停用 `files` 与 `shell`，`browser` 照常。

**已知残余**（大佬知悉）：H1 只管浏览器。命令能调用用户本机的交易所 API key、钱包 CLI 去动钱；这只由动作确认挡（信任这台电脑后不再挡）。Sigla 自己的 agent 私钥由 H2 保护，Sigla 的资金动作仍只走写管线。

### 7. 浏览器机制（修订 ADR-0264 §4–§5、推翻 ADR-0268）

- 自研 Chrome 扩展经 Native Messaging 连执行器（不变）。权限改为 `debugger` + `tabs` + `tabGroups` + `scripting` + `nativeMessaging` + `host_permissions: <all_urls>`（代决：可信输入事件、截图只有 `chrome.debugger` 能可靠做到，同 Claude in Chrome）。
- 附着调试时 Chrome 显示「Sigla 正在调试此浏览器」提示条，接受。动作结束 5 s 无后续即 detach。
- 快照给可交互元素编号（`ref`），供 `act` 引用；编号只在下一次快照前有效。
- 只支持 Google Chrome（不变）。

### 8. 命令（推翻 ADR-0270）

- 经 `/bin/zsh -lc` 执行，接受管道、重定向、inline eval；不再解析 argv、不做命令规则与硬拒清单。
- 环境：用户登录 shell 的环境，去掉 `ELECTRON_*`、`NODE_OPTIONS` 与 Sigla 自己的变量。可联网。
- 保留：超时缺省 120 s、最大 600 s；`setsid` 自成进程组，结束时整组 SIGTERM → 5 s → SIGKILL，残留扫描；输出保头 4,000 + 尾 12,000 字符，硬上限 4 MiB；同节点串行。
- 允许留后台进程？不允许（代决）：结束时整组回收，用户要常驻服务就自己起。

### 9. Routine（修订 ADR-0267）

- 保留每条 Routine 绑定一台电脑（`desktopNodeId`，持久变更过确认卡）。删掉本机的「允许 Routine 在我不在时使用」开关：信任与否已经决定要不要人确认。
- 绑定的电脑已信任：直接执行。未信任：每个动作推到审批手机（Routine 没人在电脑前，不先弹电脑），5 分钟超时回 `confirmation_timeout`，这一步算失败，Run 继续。
- 命令对 Routine 也可用。与「允许自动下单」组合规则不变：调用过 `desktop__*` 的那次触发，下单一律转审批。
- 并发上限不变（每台 2 条在途，其中 Routine 1 条）。

### 10. 首发范围（推翻 ADR-0264）

- 浏览器、文件、命令同一版本发布，都在「允许 Bot 使用这台电脑」一个开关下。
- 上线闸：S1（公证包能否起 `sandbox-exec`）只卡 `files` 与 `shell`，测不通则浏览器先发；S2 / S3 卡对外发布（不变）。扩展含 `debugger` 权限的 Chrome Web Store 审核（A4）卡浏览器对外发布，提前送审。

### 11. 写管线的适用范围（补 ADR-0218）

写管线管 venue 写与资金。桌面动作自己的对外副作用（在网页上发帖、改删本机文件、命令的网络请求）由动作确认管，不进写管线、不建 Approval。

### 12. 错误码（替换 ADR-0261 §7 清单中的档位相关码）

删除：`capability_not_granted`、`tier_unavailable`、`site_not_authorized`、`site_blocked`、`path_blocked`、`grant_unavailable`、`command_blocked`、`confirmation_unavailable`。

新增：

| 码 | 何时 |
|---|---|
| `capability_unavailable` | 这一类被停用（`disabledCapabilities` 或金丝雀失败） |
| `blocked_finance_site` | H1 |
| `blocked_protected_path` | H2 在进程内预判命中（沙箱拒绝时也归到这个码） |
| `element_not_found` | `ref` 失效，需重新快照 |

保留：`invalid_input`、`internal`、`desktop_offline`、`desktop_unavailable`、`node_ambiguous`、`node_not_found`、`desktop_stopped`、`desktop_busy`、`path_not_found`、`file_too_large`、`command_timeout`、`browser_unavailable`、`confirmation_denied`、`confirmation_timeout`、`user_away`、云电脑两码。

### 13. 留痕与信号（修订 ADR-0271）

- 审计 stage：`desktop_grant_changed` 改为 `desktop_trust_changed`（开 / 关、在哪端关）；新增 `desktop_approver_changed`（加 / 删审批手机）。其余三个不变。
- 本机审计日志另记每次动作确认的结果、由哪端批（电脑 / 哪部手机）。
- 事故信号：`canary_breach`、`debug_launch_rejected`、`approval_signature_invalid`（收到验不过的手机批准，说明转发链路被篡改）；拦截信号：`blocked_finance_site`、`blocked_protected_path`。
- 确认通过率 = 允许一次 ÷ 确认次数，按端分开统计；信任这台电脑的开启率单列。

## Consequences

- 体验对齐 OpenClaw Nodes / Grok：接入即可用，人不在电脑前也能在手机上批。规格 §13 与产品文档的分歧大多消失。
- 原方案的大部分安全工程被删掉：可授权根判定、密钥文件硬拦、命令规则匹配、硬拒清单、Chrome 按站点授权、`O_UNIQUE` 等。保留的是：两层进程、fuse 加固、黑名单沙箱、资金站点只读、审批密钥。
- 信任这台电脑之后，提示注入可以让 bot 在本机执行任意命令、发帖、改删文件，用户无感知；资金只受 H1、H2 与写管线保护，命令经本机交易所 API key 动钱不受保护（§6 残余）。打开信任时的确认框必须把这一点写清楚。
- 每个读都确认，未信任时一次浏览任务可能连弹多次。若通过率与放弃率数据显示太吵，再加「这次对话内允许」，须新 ADR。
- 扩展申请 `debugger` + `<all_urls>`，商店审核更慢，用户安装时看到的权限提示更重。
- 手机审批新增一套密钥与扫码流程，iOS / Android 两端都要实现；DO 被攻破时只能拒绝服务、不能伪造批准。

## Rejected

- **保持最小授权（原方案）**：体验比竞品窄，人不在电脑前几乎不可用；大佬裁定改向。
- **手机批准只靠 DO 转发、不签名**：DO 或 server 被攻破即可批准所有用户电脑上的命令。
- **用 master 私钥签手机批准**：把资金密钥用于高频非资金签名，且未来 master 可能不在 Sigla App 里；单独的审批密钥边界更清楚。
- **「总是允许」按站点 / 目录 / 命令前缀**：大佬选择整台电脑；前缀规则本来就挡不住绕过（SIGLA-2218）。
- **资金站点整站禁止访问**：用户要让 bot 看交易所持仓，读必须可以。
- **用 `scripting` 合成事件代替 `debugger`**：`isTrusted = false`，大量站点不响应，截图也做不了。
