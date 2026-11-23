---
status: superseded
date: 2026-11-10
supersedes: []
amends: []
superseded_by:
  - 0274-bot-desktop-node-general-executor-with-action-confirmation
amended_by: []
codified_in: []
---

# 0263. 本机确认：只在这台电脑上确认，锁屏即拒，手机不能远程批准

Date: 2026-11-10

## Status

Superseded by [ADR-0274](./0274-bot-desktop-node-general-executor-with-action-confirmation.md)（2026-11-10，桌面节点改向通用执行器）：改为动作确认，这台电脑和已配对手机都能批，手机批准用审批密钥签名。

Accepted（2026-11-10，SIGLA-2221 设计会话；大佬授权「结合产品形态与技术栈、借鉴开源与闭源竞品、不考虑历史负担，按最佳实践代为决策」）。所属 map：SIGLA-2213「Bot 桌面节点（你的电脑）系统设计」。

修订：

- **ADR-0261 §3**：`desktop_command` 规则没命中时「在哪确认」由本 ADR 定：本机确认，不建 Approval，结论不变。
- **ADR-0261 §7**：`desktop` 包错误码清单加 `confirmation_denied` / `confirmation_timeout` / `user_away`。

## 修订（2026-11-10，A 档没有本机确认）

[ADR-0268](./0268-bot-desktop-node-browser-read-boundary.md)：A 档站点超出授权直接回 `site_not_authorized`，不弹本机确认——Chrome 的站点授权只能在扩展页里由用户点出、授予即持久，做不出「允许一次」。§3「总是允许」粒度里 A 档（站点）那一行作废；本机确认只用于 B / C 档。

承 ADR-0197 / ADR-0201（交易审批在哪批）、ADR-0218（写管线 Approval）、ADR-0256（执行端输出恒污染）、ADR-0260（写意图来源标注）、ADR-0262 §3（授权以本机为准，放宽只在本机），不改它们。术语见 `contexts/bot/CONTEXT.md`「本机确认」「桌面节点」。

依据：

- SIGLA-2218 调研（分支 `research/desktop-node-command-rules`）：Always allow 的粒度与「模型提议前缀」的风险。
- 产品文档「权限与审批模型」与「竞品一览」；[Electron `powerMonitor`](https://www.electronjs.org/docs/latest/api/power-monitor)（`getSystemIdleState` 返回 `active` / `idle` / `locked` / `unknown`），查阅于 2026-11-10。

## 修订（2026-11-10，Routine）

[ADR-0267](./0267-bot-desktop-node-for-routines.md)：§7 定案——Routine 只能用 A / B 档、须本机开关加每条 Routine 绑定一台电脑；Routine 来源碰到需本机确认的动作回 `confirmation_unavailable`，不弹窗。

## 修订（2026-11-10，C 档边界）

[ADR-0270](./0270-bot-desktop-node-command-tier-boundary.md)：§3 C 档「总是允许」的不变量组细化为 exe（调用路径 + realpath，非 SIP 路径另绑 sha256）+ 脚本 realpath 与 sha256 + 精确 argv + cwd + 联网位 + 节点；联网位是窗里唯一可由用户选择的一项，默认不联网。规则只由「总是允许」生成，设置页只能查看与删除。

## 修订（2026-11-10，B 档边界）

[ADR-0269](./0269-bot-desktop-node-directory-read-boundary.md)：§3 B 档「总是允许」的粒度定为「被请求路径所在的目录」，且该目录本身须可授权（home 子目录 / 外接卷 / iCloud Drive 与云盘，不在密钥硬拦及其祖先上）；不可授权时窗里只给「拒绝 / 允许一次」。「允许一次」只给这次调用放行这一个文件（`list_files` 为该目录一层）。密钥硬拦与硬链接不弹确认。

## 修订（2026-11-10，定稿收口）

[ADR-0273](./0273-bot-desktop-node-consolidation.md)：本机确认按档的适用范围写成表（0273 §4）：A 档范围外恒为 `site_not_authorized`、不弹窗；B 档根外可授权区域与 C 档规则外非硬拒才弹窗；Routine 只在「人在场会弹窗」的格子回 `confirmation_unavailable`，其余格与人在场同码。

## Context

- 桌面节点按授权范围（A 站点 / B 目录 / C 命令规则）执行，范围内不问。范围外的动作要么硬拒，要么请求用户确认；哪些情况可以确认，归各档的边界决策。本 ADR 只定**确认这件事本身**：在哪确认、人不在怎么办、确认窗给什么选项、和写管线 Approval 的关系。
- ADR-0262 §3 已定：授权以这台电脑的 main 进程为准，放宽只能在本机操作；理由是服务端或手机会话被攻破时，不能借此远程扩大本机的可读、可跑范围。一次「允许」本质上也是一次放宽，只是只放这一次。
- 竞品分两派：
  - **本机确认**：Grok Bot 的「Execution on this computer」在电脑上给 Allow once / Always allow / Never allow；Claude in Chrome、Gemini in Chrome 在浏览器里当场确认。
  - **远程批准**：Claude Code Remote Control、Lody 允许手机批本机的权限请求。它们的威胁模型里没有「交易账户」，也没有 ADR-0262 那条「服务端不能远程扩权」的约束。
- 目标用户是平时在电脑前盯盘的交易者（产品文档「目标用户」）；范围内的动作不需要确认，人离开时照样能用。

## Decision

### 1. 只在这台电脑上确认，手机与 DO 没有批准能力

- 执行器碰到可以确认的范围外动作时，向 main 请求**本机确认**；main 弹窗，用户的选择由 main 直接交回执行器。整个过程不经过 DO。
- DO 只收到状态（等待中 / 已允许 / 已拒绝 / 超时 / 用户不在），用来在三端线程里显示状态卡。手机、web、桌面渲染层都没有「批准」按钮，DO 也没有「批准」接口。
- 手机能做的是**收紧**：托盘外的停止、关开关、移除这台电脑（ADR-0262 §3，三端都能做）。

### 2. 人不在电脑前：锁屏立即拒，未锁屏弹窗同步等 120 秒

- 弹窗前 main 读 `powerMonitor.getSystemIdleState()`：
  - `locked`：不弹窗，立即回 `user_away`。
  - `active` / `idle` / `unknown`：弹窗。不按空闲时长拒：盯盘、看视频时人在但不动鼠标。
- 工具调用**同步等待**，最多 120 秒；超时关窗，回 `confirmation_timeout`。
- 不设「我离开了」开关：锁屏已经是离开的信号，多一个开关用户会忘记关回来。
- 不做成 Approval 那样的异步结算：异步批准后，命令输出还要回到模型，等于再起一个 Run；而「人在电脑前」时 120 秒足够。

### 3. 确认窗：拒绝 / 允许一次 / 总是允许

- **允许一次**：只放行这一次调用。
- **总是允许**：把这一个精确不变量写进 main 的本机授权（与在设置里加授权是同一份数据），再按 ADR-0262 §3 上报镜像。粒度：
  - ~~A 档：这个站点（host）。~~（作废：A 档没有本机确认，见 ADR-0268 §2 / ADR-0273 §4）
  - B 档：这个目录。
  - C 档：SIGLA-2218 的不变量组（解释器 realpath + 脚本 realpath + 脚本 sha256 + cwd + 精确 argv）；脚本 hash 变了就失效，回到询问。
  - 只对这台节点生效，不跨节点。
  - inline eval（`python -c`、`node -e` 之类）不出现「总是允许」。
- **拒绝**：只拒这一次，不持久化。不做「从不允许」：模型换个说法就能绕开，还多一张要管理的列表。
- 「总是允许」由用户在确认窗里自己点，**不由模型提议范围**（SIGLA-2218 §3.5：提示注入能诱导模型提议过宽的前缀）。窗里给出的范围就是上面这一个不变量，不可编辑放宽。

### 4. 确认窗由 main 渲染，按结构化动作渲染

- 原生窗口，归 main 进程；执行器只能**请求**确认，碰不到窗口，也不能代点。
- 窗口内容来自结构化动作，不来自模型的描述：哪个 bot、发起这一轮的用户原话摘要、档位、精确动作（URL / 路径 / argv + cwd + 脚本 hash）。桌面 Run 基本恒污染（ADR-0256），所以窗口恒带一句「本次对话读过外部内容，这个请求可能是被页面或文件诱导的」。
- 同一台电脑上的多个请求排队，一次显示一个，各自计时 120 秒。
- 托盘点「停止」或关开关时，排队中和显示中的请求一律结束，回 `desktop_stopped`（ADR-0261 §7）。

### 5. 本机确认不是 Approval

- **本机确认**是执行前在这台电脑上的一次端上判定：不进 DO 的 `approvals` 表，没有意图哈希，没有 24 h 截止，不推送。结论随 tool 结果回给模型。
- 它管的是「这台电脑上能读什么、能跑什么」。由桌面节点输出产生的下单意图，照旧走写管线 Approval（ADR-0218），在哪批按 ADR-0197 / ADR-0201，审批卡按 `executionTargets` 标出用过桌面节点（ADR-0260 / ADR-0261 §9）。两者不合并，也不互相豁免：本机点了允许，不影响下单仍需人审。
- 三端线程显示一张本机确认状态卡：「等待你在 <电脑名> 上确认」→ 已允许 / 已拒绝 / 超时 / 你不在电脑前。卡型登记与样式归 UI 结构。

### 6. 错误码（补进 ADR-0261 §7）

| 码 | 何时 |
|---|---|
| `confirmation_denied` | 用户在确认窗点了拒绝 |
| `confirmation_timeout` | 120 秒内没人操作 |
| `user_away` | 屏幕已锁，没有弹窗 |

`desktop` 包的描述要写明：收到这三个码时告诉用户原因，不要换个参数重试同一件事；`user_away` / `confirmation_timeout` 时可以建议用户回到电脑前，或在这台电脑的设置里把范围授够。

### 7. Routine

Routine 来源的 Run 没有人在场，本机确认必然拿不到。Routine 能不能用桌面节点、范围内能做到哪一步，由 map 的后续决策裁；不论结论如何，Routine 来源的范围外动作都直接拒绝，不弹窗。

## Consequences

- `apps/desktop`：main 新增确认窗、请求队列、锁屏判定与 120 秒计时；「总是允许」写本机授权并触发镜像上报。执行器与 main 之间的确认请求走 ADR-0262 §2 已有的 `MessagePort`。
- `apps/bot` / `contexts/bot`：执行通道新增本机确认的状态帧（只读状态，不带批准能力）；线程新增本机确认状态卡；`desktop` 包错误码加三条。
- 人不在电脑前时，范围外的事做不成，只能事先在本机把范围授够。产品文案要讲清这一点（接入时、`user_away` 时）。
- 「确认通过率」指标在 main 本地统计，与状态帧一起上报，口径归 map 的「留痕与审计」。

## Rejected

- **人不在时推手机远程批准（产品文档原建议），或两端都能批**：一次远程允许就是一次远程放宽，违背 ADR-0262 §3；DO 或手机会话被攻破即可远程放行读本机文件、跑本机命令。以后真要远程批准，唯一可接受的形态是手机用原生密钥签名确认、main 验签、DO 只转发（端到端，DO 伪造不了），须另立新 ADR。
- **按空闲时长判断人不在**：误伤在电脑前看盘的用户。
- **显式「我离开了」开关**：锁屏已经表达了离开，多一个状态还容易忘记切回。
- **异步确认（像 Approval 一样结算后不续跑模型）**：批准后的输出要回模型，得另起 Run；120 秒同步等待已覆盖「人在电脑前」的场景。
- **持久「从不允许」**：模型改个说法就绕开，还要多维护一张列表。
- **模型提议「总是允许」的范围（Codex Smart approvals 做法）**：提示注入能借此要到过宽的规则。
- **把本机确认建成 Approval（进 `approvals` 表）**：Approval 是签名前的人审，有意图哈希与截止时间，由 DO 结算；本机确认不涉及资金，判定权必须留在本机。
