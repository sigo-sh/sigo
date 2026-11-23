---
status: accepted
date: 2026-11-10
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0274-bot-desktop-node-general-executor-with-action-confirmation
codified_in: []
---

# 0261. 执行端建模：桌面节点另起 `desktop__*` 包，按档给工具，`node` 参数选电脑，离线不退到云电脑

Date: 2026-11-10

## Status

**部分被 [ADR-0274](./0274-bot-desktop-node-general-executor-with-action-confirmation.md) 修订**（2026-11-10）：工具清单（§2–§3）、效果档 `desktop_command` → `desktop_action`、档位可见性（§5）与错误码（§7）以 0274 为准。

Accepted（2026-11-10，SIGLA-2214 设计会话；大佬授权「结合产品形态与技术栈、借鉴开源与闭源竞品、不考虑历史负担，按最佳实践代为决策」）。所属 map：SIGLA-2213「Bot 桌面节点（你的电脑）系统设计」。

修订：

- **ADR-0216** 的分层：第四层「云电脑」改为「执行端」（`ToolLayer` 的 `computer` 改为 `execution`），下挂 `computer__*` 与 `desktop__*` 两个包；§5「云电脑层永不签名」扩为「执行端层永不签名」。
- **ADR-0221 §3 / ADR-0257 §2**：`ToolEffect` 新增 `desktop_command`。
- **ADR-0257 §10**：云电脑 GUI 操控的命名空间预留从 `computer__desktop_*` 改为 `computer__gui_*`，把 `desktop` 让给桌面节点。
- **ADR-0260**：来源标注 `computerInvolved: boolean` 改为 `executionTargets: ("computer" | "desktop")[]`。

承 ADR-0210 §4、ADR-0218、ADR-0219、ADR-0220、ADR-0256，不改它们。术语见 `contexts/bot/CONTEXT.md`「执行端」「桌面节点」「云电脑」。规格见 `docs/bot/desktop-node.md`（随 map 定稿）。

依据：

- SIGLA-2216：A 档经自研 Chrome 扩展加 Native Messaging，只读，不用 CDP。
- SIGLA-2217：B 档的目录限读交给 Seatbelt。
- SIGLA-2218：C 档不经 shell，按 argv、脚本 hash 和 cwd 精确授权。
- SIGLA-2219：桌面节点出站连所有者 DO，断线不重发。
- 竞品对照（产品文档「竞品一览」，以及 [OpenClaw exec](https://docs.openclaw.ai/tools/exec)，查阅于 2026-11-10）。

## 修订（2026-11-10，本机确认）

[ADR-0263](./0263-bot-desktop-node-local-confirmation-on-this-computer-only.md)：§3 留给 SIGLA-2221 的「规则没命中时在哪确认」定为**本机确认**——只在这台电脑上由 main 弹窗确认，手机与 DO 没有批准能力，不建 Approval（§3 结论不变）；§7 错误码清单加 `confirmation_denied` / `confirmation_timeout` / `user_away`。

## 修订（2026-11-10，计费）

[ADR-0266](./0266-bot-desktop-node-free-no-metering-no-entitlement.md)：§5 的可见条件不加付费权益，桌面节点所有档位都能用、本身不扣平台额度；§7 错误码清单加 `desktop_unavailable`（运维急停）。

## 修订（2026-11-10，A 档边界）

[ADR-0268](./0268-bot-desktop-node-browser-read-boundary.md)：§3 留给 A 档边界票的「超出授权站点是报错还是确认」定为**直接拒**，不走本机确认；§7 错误码清单加 `site_not_authorized` / `site_blocked` / `browser_unavailable`；§2 `desktop__browser_read` 的 schema 不变，滚动由执行器按固定策略做。

## 修订（2026-11-10，Routine）

[ADR-0267](./0267-bot-desktop-node-for-routines.md)：§5 的 `sources` 加上 Routine——这条 Routine 绑定了电脑、那台电脑在本机打开了「允许 Routine 在我不在时使用这台电脑」时可见，且只见 A / B 档，`desktop__run` 对 Routine 永不可见；Routine 运行时 `node` 只解析到绑定的那一台；§7 错误码清单加 `desktop_busy`（并发上限）/ `confirmation_unavailable`（Routine 来源碰到需本机确认的动作）。

## 修订（2026-11-10，C 档边界）

[ADR-0270](./0270-bot-desktop-node-command-tier-boundary.md)：§2 `desktop__run` 的 `cwd` 缺省为脚本所在目录（直接跑二进制时必填），同一节点上串行执行；§3 留给 C 档边界票的「超出命令规则」定为：硬拒清单（inline eval / 提权 / wrapper / 非 Mach-O exe / 受保护路径）直接拒，其余走本机确认；§7 错误码清单加 `command_blocked` / `command_tier_unavailable`。

## 修订（2026-11-10，B 档边界）

[ADR-0269](./0269-bot-desktop-node-directory-read-boundary.md)：§3 留给 B 档边界票的「超出授权的路径」定为：命中密钥硬拦、落在可授权区域外、硬链接直接拒，其余走本机确认（Routine 回 `confirmation_unavailable`）；§2 B 档三个工具的 schema 不变，`read_file` 另限 10 MB、`list_files` 一层 / glob 至多 8 层 / 500 条；§7 错误码清单加 `path_blocked` / `grant_unavailable` / `file_too_large`。

## 修订（2026-11-10，定稿收口）

[ADR-0273](./0273-bot-desktop-node-consolidation.md)：§7 `command_tier_unavailable` 改名为 `tier_unavailable { tier }`，三档通用（自检失败或运营按档关），`capability_not_granted` 只留给「没授权这一档」；档位不可用不改可见集与候选。完整封闭清单见规格 `docs/bot/desktop-node.md` §7。

## Context

- 一期云电脑的工具面（ADR-0257）是沙箱里的同步 shell 加四个文件工具。出网白名单已挡住一切对外写，所以 `exec` 记 `computer_local`，不需要人审。
- 桌面节点在三处与云电脑不同：
  - **能力**：A 档只读浏览已登录的 Chrome，B 档只读授权目录，C 档跑按规则授权的本地命令。没有写文件、没有导出产物、也没有任意 shell。
  - **信任**：本机没有出网白名单，C 档的命令可能产生对外副作用；超出规则的命令要本机确认。
  - **在线**：只有 App 开着、电脑醒着才在线，远程叫不醒；所有者可能有多台。
- 竞品怎么做：
  - OpenClaw 用同一个 `exec` 加 `host` / `node` 参数选执行位置。它各个 host 都是同一套 shell 语义，所以参数化成立。
  - Claude Code 的 Bash 与 Claude in Chrome 是两套工具，各有独立的权限模型。
  - Hermes 的执行后端在配置里换，不是每次调用选。
  - OpenClaw 的选节点规则值得照搬：只有一台合格节点时自动选它；显式指定的节点必须在线；不退到别的执行位置。
- 每 Run 有 12 次工具预算（ADR-0255）。可见集要稳定，才能保住 prompt cache（ADR-0257 §6）。

## Decision

### 1. 另起 `desktop__*` 包，不给 `computer__*` 加 `target`

- 执行端层下有两个包：`computer`（云电脑）和 `desktop`（桌面节点）。两个包各有自己的 schema、效果档、错误码和描述。
- 不用 `target` 参数有三个原因：
  1. 同名工具在两端的入参不同（C 档是 argv，不是 shell 字符串）、效果档不同、审批不同。合成一个 schema 只能是两边的并集，模型容易传错，注册表也没法按 effect 推导。
  2. 工具描述是模型选执行端的主要依据。两个包各自写清「干净的远端 Linux、无登录态」和「用户自己的 Mac、带已登录的 Chrome 与授权文件」，模型选包就是选执行端，服务端不做意图识别。
  3. 一期云电脑的契约不变，剩余切片不用等二期。
- 用户点名执行端（「在我电脑上」「用云电脑」）时，模型照办。

### 2. 工具清单按档给

| 档 | 工具 | 作用 | effect |
|---|---|---|---|
| A | `desktop__browser_read` | `{ url, node? }`：在用户 Chrome 的后台标签打开授权站点内的 URL，等加载完，返回页面文本快照 | `read` |
| A | `desktop__browser_screenshot` | `{ url, node? }`：同上，返回截图。等 SIGLA-2216 遗留的 `captureVisibleTab` 实测，测不通就不上 | `read` |
| B | `desktop__list_files` | `{ dir, glob?, node? }`：列授权目录内的文件（B 档没有 shell，列目录和搜索只能单设工具） | `read` |
| B | `desktop__read_file` | `{ path, offset?, limit?, node? }`：与 `computer__read_file` 同形，按行分页，16,000 字符上限 | `read` |
| B | `desktop__copy_to_computer` | `{ path, node? }`：把授权目录里的文件直接复制到云电脑 `/workspace/uploads/`，返回云电脑内的路径 | `computer_local` |
| C | `desktop__run` | `{ argv, cwd?, timeoutSec?, node? }`：不经 shell，直接 exec；授权检查由执行器按 SIGLA-2218 的规则做 | `desktop_command` |

- 不给点击、输入、写文件、导出产物，也不给云电脑到本机方向的复制。浏览器写动作与 GUI 操控不在二期范围内（见 map「Out of scope」）。
- 各档的细节归各档的边界票：A 档的站点范围、滚动加载和提示注入，B 档的密钥文件硬拦，C 档的规则语法、Always allow 和超时回收。本 ADR 只定工具的切分与命名。
- `desktop__copy_to_computer` 的用途：本机文件要拿去算的时候（报税场景：把 Binance CSV 和 HL 成交合起来算盈亏），不经过模型上下文搬运，以免被 16,000 字符截断切坏。它复用一期上传的落盘逻辑（ADR-0257 §8）；文件仍算 untrusted。可见条件是 B 档已授权，**并且**云电脑可用（`bot.computer` 权益）。
- 所有 `desktop__*` 工具都设 `taintSource: true`，输出一律用 nonce 信封包住（ADR-0256 §4），沿用 ADR-0257 §5 的外壳 `{ asOf, truncated?, cards }`。
- 预算与云电脑共用每 Run 12 次，不单独开。

### 3. 效果档：新增 `desktop_command`（修订 ADR-0221 §3）

- `ToolEffect` = `read | venue_write | persistent_change | computer_local | computer_effect | desktop_command`。
- **`desktop_command`**：在用户自己的电脑上跑命令，可能有对外副作用（本机没有出网白名单），也不幂等。推导 `recovery: report`（断线不重发，与 SIGLA-2219「执行账本 key = 关联 id」一致），`clearableOutput: false`。
- 它**不建 ADR-0218 的 Approval**：Approval 是写管线的签名前人审，C 档的授权由执行器在本机按规则判定，不涉及签名和资金。规则没命中时在哪确认、人不在电脑前怎么办，由 SIGLA-2221 裁决；那张票如果决定走手机远程批准，再定它和 Approval 的关系。
- 不把 C 档记成 `computer_effect`：那一档表示「云电脑内对外可见、走写管线」，审批位置与机制都不同。
- A / B 档记 `read`（重跑安全，`clearableOutput: true`）。超出授权的路径或站点，是直接报错还是请求确认，归各档的边界票。

### 4. 多台电脑：`node` 参数加「唯一候选自动选」

- 每台桌面节点有服务端签发的稳定 `nodeId`，以及一个**所有者内唯一的名字**：默认取 macOS 的电脑名，用户可以改，重名时追加序号。
- 每个 `desktop__*` 工具都有可选参数 `node`，传名字（模型从用户的话里拿到的是名字，不是 id），由服务端解析成 `nodeId`。
- **候选** = 打开了「允许 Bot 使用这台电脑」、并且授权了该工具所在档的节点。是否在线不影响候选，以保证结果确定。
  - 没传 `node`、候选只有一台：用它。
  - 没传 `node`、候选有多台：回 `node_ambiguous`，附每台候选的 `{ name, online, lastSeenAt, tiers }`。模型据此问用户，或按用户话里的线索重传。不额外设 list 工具，省一次预算。
  - 传了 `node` 但找不到：回 `node_not_found`，附同样的列表。
  - 传了 `node`，但该节点没授权这一档：回 `capability_not_granted`，附已授权这一档的节点。
- 不提供「默认电脑」设置：有了 `node_ambiguous`，模型问一句就够了，不值得多一个设置项。

### 5. 可见性：只随设置变，不随在线状态变

- `desktop` 包的可见条件：所有者至少有一台节点打开了开关；`sources: ["user"]`（Routine 能否用桌面节点归 map 的 fog）；不加付费权益，所有档位都能用（ADR-0266）。
- 每一档的工具，只有在至少一台节点授权了该档时才出现。授权改动不频繁，改一次打掉一次 cache 可以接受。
- 在线、离线、托盘里点了停止，都**不改变可见集**，只在调用时回错误码（同 ADR-0257 §6）。

### 6. 离线：马上报错，不排队，不自动退到云电脑

- 选中的节点不在线，回 `desktop_offline`，附 `{ name, lastSeenAt }`。不排队等它上线：Mac 睡眠时远程叫不醒，Run 也不能挂几个小时。
- 不自动改用云电脑：云电脑没有用户的登录态和文件，换过去要么做不成，要么拿公开数据冒充用户要的东西。
- `desktop` 包的描述要写明：需要本机登录态或本机文件的事，就告诉用户电脑不在线、请打开 Sigla；如果任务本身云电脑也能做（公开网页、计算），可以问用户要不要改用云电脑，**用户同意后**才切。

### 7. 错误码（`desktop` 包的封闭清单）

形状沿用 `{ error, message }`，作为结果回给模型，不中断本轮（ADR-0219 §5）。公共码是 `invalid_input` / `internal`。

| 码 | 何时 |
|---|---|
| `desktop_offline` | 选中的节点不在线（§6） |
| `desktop_unavailable` | 运维急停 `BOT_CONFIG.desktop.enabled = false`（ADR-0266 §4），对外「你的电脑暂时不可用」 |
| `node_ambiguous` | 有多台候选，又没传 `node`（§4） |
| `node_not_found` | `node` 对不上任何节点（§4） |
| `capability_not_granted` | 节点没授权这一档（§4） |
| `desktop_stopped` | 调用途中用户在托盘点了停止，或关掉了开关 |
| `command_timeout` | `desktop__run` 超过 `timeoutSec`，附已产生的输出 |
| `path_not_found` | 读取或复制的路径不存在 |
| `computer_unavailable` / `computer_allowance_exhausted` | `desktop__copy_to_computer` 的目标端不可用，复用云电脑的码 |

超出授权（路径、站点、命令规则）的码，等各档边界票定了是「拒绝」还是「请求确认」之后再加入本清单。

### 8. 内联卡标出执行端

- `computer__*` 和 `desktop__*` 的卡片外壳都带上 `executionTarget: { kind: "computer" } | { kind: "desktop", nodeId, name }`。三端统一在卡上显示「在 <名字> 上」。
- 一期的终端卡、文件卡、产物卡照常复用；`desktop__browser_read` 需要一个新的网页卡 kind，登记进 `CARD_KINDS`，具体样式归 UI 结构票。

### 9. 写意图来源标注泛化（修订 ADR-0260）

- `computerInvolved: boolean` 改为 `executionTargets: ("computer" | "desktop")[]`，由服务端按本 Run 调用过的执行端包来记，审批卡逐个列出「本次对话用过 <执行端>，参数可能来自外部内容，请逐项核对」。
- 桌面输出产生的下单意图与云电脑一样：只经模型调 venue 写 tool，恒需人审（ADR-0260、ADR-0256）。

## Consequences

- `contexts/bot` 要改四处：`ToolLayer` 把 `computer` 改名为 `execution`；`ToolEffect` 加 `desktop_command`，注册表断言与 `recoveryOf` 跟着改；新增 `desktop` 包的契约与事实表；卡片外壳加 `executionTarget`。
- 一期剩余切片里，受影响的有三张：
  - 「写意图来源标注 computerInvolved」（SIGLA-2208）：直接按 §9 的新字段实现，不要先写 `computerInvolved`。
  - 「云电脑上传：composer 附件进工作区」（SIGLA-2204）：落盘逻辑要做成可复用的入口，`desktop__copy_to_computer` 会调它。
  - 「mobile：云电脑内联卡」（SIGLA-2210）以及 web 卡片：外壳预留执行端标签位。

  其余切片不受影响。
- 选执行端完全靠两包的描述。描述写得不准，模型就会选错，所以 eval 要覆盖「在我电脑上 / 读我的 X / 算一下这个公开数据」这几类说法。
- `ToolEffect` 现在有六档，审计和污染判定按 effect 读，需要补齐 `desktop_command` 的分支。

## Rejected

- **`computer__*` 加 `target` / `host` 参数（OpenClaw 做法）**：见 §1。OpenClaw 各个 host 的 shell 语义相同，Sigla 两个执行端的能力、信任和审批都不同。
- **每台电脑一个命名空间（`desktop_<name>__*`）**：电脑一上线、一改名就改可见集，打掉 prompt cache；电脑多了工具数量还会成倍增长。
- **单设 `desktop__list_nodes`**：多台时 `node_ambiguous` 已经带上了列表，单设工具每次都多花一次预算。
- **候选按在线过滤后自动选**：同一句话会因为哪台电脑醒着而落到不同电脑上，结果不确定，文件和登录态也可能不一样。
- **离线时排队，或自动改用云电脑**：见 §6。
- **只读文件靠模型上下文搬到云电脑**：会被截断，还耗 token，见 §2。
- **C 档记成 `computer_effect` 或建 Approval**：见 §3。
