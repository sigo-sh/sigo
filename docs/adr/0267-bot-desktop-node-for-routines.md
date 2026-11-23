---
status: accepted
date: 2026-11-10
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0274-bot-desktop-node-general-executor-with-action-confirmation
  - 0305-routine-inbound-webhook-trigger
codified_in: []
---

# 0267. Routine 使用桌面节点：只开 A / B 只读，本机开关加每条 Routine 绑定一台电脑，离线照常跑

Date: 2026-11-10

## Status

**部分被 [ADR-0274](./0274-bot-desktop-node-general-executor-with-action-confirmation.md) 修订**（2026-11-10）：删本机 Routine 开关；未信任的电脑每个动作推手机确认；命令对 Routine 可用。绑定一台电脑与并发上限不变。

§2「每条 Routine 绑定一台电脑」**部分被 [ADR-0305](./0305-routine-inbound-webhook-trigger.md) §9 修订**（2026-11-15）：webhook 触发的 Routine 不能绑定，触发器改成 webhook 即解除绑定、改回不恢复。

Accepted（2026-11-10，SIGLA-2228 设计会话；四个根问题大佬拍板，均取推荐）。所属 map：SIGLA-2213「Bot 桌面节点（你的电脑）系统设计」。

修订：

- **ADR-0261 §5**：`desktop` 包的 `sources` 从只有 `user` 改为也给满足 §2 条件的 Routine，且 Routine 来源只见 A / B 档工具；§7 错误码清单加 `desktop_busy`、`confirmation_unavailable`。
- **ADR-0263 §7**：留给 map 的「Routine 能不能用桌面节点、范围内做到哪一步」由本 ADR 定。

承 ADR-0218（写管线）、ADR-0256（执行端输出恒污染）、ADR-0259（Routine 使用云电脑）、ADR-0260（写意图来源标注）、ADR-0262 §3（放宽只在本机）、ADR-0264（首发 A + B、C 下一发）、ADR-0266（桌面节点不计量），不改它们。术语见 `contexts/bot/CONTEXT.md`「Routine」「桌面节点」「本机确认」。

## Context

- Routine 来源的 Run 没有人在场。ADR-0263 §7 已定：范围外的动作直接拒，不弹本机确认。剩下的是范围内能做到哪一步。
- 三档的风险不同：A（只读浏览已登录 Chrome）与 B（只读授权目录）没有对外副作用；C（按规则跑本地命令）可能有对外副作用，本机也没有出网白名单（ADR-0261 §3）。
- 桌面节点的授权以本机为准，放宽只能在这台电脑上做（ADR-0262 §3）。「人不在时也让 bot 用这台电脑」是一次放宽：它把使用从「人在场、看得见托盘」扩到无人在场。
- 一个所有者可能有多台电脑。没传 `node`、候选又不止一台时回 `node_ambiguous`（ADR-0261 §4），而 Routine 没人能回答「用哪台」。
- 云电脑给 Routine 的规则（ADR-0259）：每条 Routine 单独开、默认关、确认卡上明示；可以和「允许自动下单」同时开；检查不碰云电脑；有并发上限。
- 桌面节点不计量、不扣平台额度（ADR-0266），所以 ADR-0259 §8 的预算归类对桌面节点本身不适用。

## Decision

### 1. Routine 只能用 A / B 档，不能用 C 档

- Routine 来源的 Run 可见的 `desktop__*` 工具只有 A 档（`desktop__browser_read` / `desktop__browser_screenshot`）和 B 档（`desktop__list_files` / `desktop__read_file` / `desktop__copy_to_computer`）。`desktop__run` 对 Routine 永不可见，即使那台电脑授权了 C 档。
- 理由：没人在场时，C 档的命令即使参数被精确授权（ADR-0263 §3 的不变量），也能在用户意想不到的时间与频率产生对外副作用，本机又没有出网白名单。
- 「定时跑我的信号脚本，再让 bot 看结果」的场景这样做：用户自己用 macOS 的定时机制（launchd 等）跑脚本，把结果写进授权目录；Routine 用 B 档读结果。
- 以后要给 Routine 开 C 档，须写新 ADR。

### 2. 两道授权：本机开关 + 每条 Routine 绑定一台电脑

**本机开关**：每台桌面节点新增「允许 Routine 在我不在时使用这台电脑」，默认关。

- 只能在这台电脑上打开（放宽只在本机，ADR-0262 §3）；任意端都能关（收紧任意端）。DO 只存镜像。
- 理由：服务端或手机会话被攻破时，不能借此让这台电脑开始接受无人在场的使用。

**Routine 绑定**：Routine 新增字段「允许使用你的电脑」，取值为「关」或一台电脑（存 `nodeId`），默认关。

- 和「允许自动下单」「允许使用云电脑」一样写在 Routine 的创建 / 修改确认卡上，持久变更恒需确认（ADR-0218 §3）。模型提出 Routine 时可以带上它；改这个字段也要过确认卡。
- 确认卡上显示电脑的当前名字。只能选打开了本机开关、且授权了 A 或 B 档的电脑。
- 运行时 `node` 解析只认绑定的这一台：没传 `node` 就用它；传了别的名字回 `node_not_found`。Routine 不会遇到 `node_ambiguous`。
- 官方模板预置的 Routine 都不开。
- 不在 Bot 设置里加「所有 Routine 都能用我的电脑」的总开关：无人在场的使用必须逐条知情同意。

**可见条件**：Routine 来源的 Run 能看到某一档的 `desktop__*` 工具，当且仅当：这条 Routine 绑定了电脑 X ∧ X 打开了本机开关 ∧ X 授权了这一档。`desktop__copy_to_computer` 另需这条 Routine 也打开「允许使用云电脑」并有 `bot.computer` 权益（它花的是云电脑，预算按 ADR-0259 §8 走）。

- 这些都是设置，不随在线、锁屏或托盘停止变化（承 ADR-0261 §5）。设置改了，可见集跟着变，打掉一次 prompt cache 可以接受。
- 绑定的电脑被移除（登出、在任一端移除，ADR-0262）后，字段保留原 `nodeId`，可见条件不再成立，`desktop` 包对这条 Routine 消失。Routine 本身照常生效，不改写 Routine（承「Routine 生效」的既有规则）；Routine 视图显示「绑定的电脑已移除」，由用户改绑或关掉。电脑改名不影响绑定。

### 3. 和「允许自动下单」可以同时开

- 桌面节点的输出恒污染（ADR-0256、ADR-0261 §2）。某次触发调用过 `desktop__*`，这一次的下单转审批并推送；没调用的触发，自动下单照常按四条件判（ADR-0218 §5）。两个开关不互斥（同 ADR-0259 §2）。
- 两个都开时，确认卡加一句：「本次触发用了你的电脑时，下单会转为审批」。
- 审批卡按 `executionTargets` 标出用过桌面节点（ADR-0260、ADR-0261 §9）。

### 4. 范围外直接拒：`confirmation_unavailable`

- Routine 来源的调用碰到「人在场时会请求本机确认」的动作，执行器不向 main 请求确认，直接回 `confirmation_unavailable`，附与本机确认窗相同的结构化动作描述（档位、URL / 路径）。
- 各档边界票定为硬拒的动作（如密钥文件）照各自的码回，不改成本码。
- 锁屏不影响范围内的动作：A / B 范围内本来不需要确认，屏幕锁着照样能读。
- `desktop` 包的描述要写明：收到本码不要换参数重试同一件事；在线程里告诉用户这件事超出了这台电脑的授权范围，需要用户回到电脑前在设置里授够。

### 5. 电脑离线：照常跑，工具回 `desktop_offline`

- 触发前不检查电脑是否在线。Routine 是否生效与电脑在线状态无关；离线只在调用时回 `desktop_offline`（ADR-0261 §6）。
- 模型在线程里说明原因，推送按 Routine 现有规则走；同一次触发里不重试，不自动改用云电脑（ADR-0261 §6）。Routine 里不需要电脑的部分照常完成。
- 不做「连续 N 次离线就提醒 / 自动停用」：线程与推送已经让用户看到。

### 6. 检查永远不碰桌面节点

条件触发器的检查是确定性的、不调模型、只读数据，不访问桌面节点（同 ADR-0259 §5）。桌面节点只在命中后发起的 Run 里用。

### 7. 并发上限：每台 2 条，其中 Routine 至多 1 条

- 每台桌面节点同时在跑的 `desktop__*` 调用至多 2 条，其中 Routine 来源至多 1 条，保证聊天至少还有 1 条可用。
- 超出不排队，直接回 `desktop_busy`（加入 ADR-0261 §7 的封闭清单），由模型决定稍后重试还是收尾。描述要讲清它是暂时的。
- 两个数值进 KV `BOT_CONFIG.desktop`（代码缺省 + KV 覆盖，校验不过 fail-closed 用缺省）。计数归 DO 里管桌面节点通道的那一侧，它本来就知道哪些调用在途；执行器不另计。
- 本机确认窗的排队（ADR-0263 §4）是另一回事：那是聊天来源请求的确认排队，Routine 不会进去（§4）。

### 8. 托盘：标出来源，不逐次弹通知

- 托盘的「Bot 正在使用这台电脑」指示标出来源：聊天显示 bot 名，Routine 显示「Routine「<名字>」」。
- 托盘菜单有「最近活动」列表，列出最近的调用（来源、档位、时间），点开跳到对应线程。
- 每次调用不弹系统通知：Routine 可能定时频繁触发，通知会变成噪音。
- 托盘的停止与开关照常对 Routine 生效，在途调用回 `desktop_stopped`（ADR-0261 §7）。
- 样式归 map 的「三端 UI 结构」。

## Consequences

- `contexts/bot`：Routine 结构多一个字段（`desktopNodeId | null`），读写、模型提出 Routine 的 tool 入参、确认卡都要改；`desktop` 包可见性按来源分支；错误码加两条；节点授权镜像加本机开关。
- `apps/desktop`：main 的本机授权新增 Routine 开关（只能本机打开）；执行器对 Routine 来源不发起本机确认；托盘指示标来源、新增最近活动列表。
- `apps/bot`：DO 按节点计在途调用并执行并发上限。
- 同时开「允许自动下单」与「允许使用你的电脑」的 Routine，用了电脑的那些触发下单都会转审批，这是有意为之。
- 用户要让 Routine 在自己离开时做得成事，得事先在本机打开 Routine 开关并把范围授够。接入引导与 Routine 确认卡的文案要讲清这一点。

## Rejected

- **三档都给 Routine（C 只跑精确授权的命令）**：参数改不了，但时机与频率不受人控制，对外副作用又没有出网白名单兜底。信号脚本场景用「本机定时跑 + B 档读结果」覆盖。
- **只开 A，或全关**：B 档只读、没有对外副作用，读本机脚本产物正是 Routine 的核心场景之一。
- **只有每条 Routine 的开关（照搬 ADR-0259）**：云电脑在平台侧，没有「本机」可言；桌面节点的放宽须在本机做，否则 DO 或手机会话被攻破就能开启无人使用。
- **每条 Routine 只开关、不绑定电脑**：多台候选时 Routine 无人回答 `node_ambiguous`，那次触发必然失败；绑定还让确认卡能写清「用哪台」。
- **触发前预检在线，离线就跳过**：Routine 里不需要电脑的部分也跟着不跑；「生效」条件里多一个随时翻动的项，与「可见集不随在线变」不一致。
- **Routine 不设单独上限、只设总上限**：Routine 可能占满，聊天就用不上这台电脑。
- **排队等空位**：同 ADR-0259 Rejected，阻塞时长不可预测。
- **每次调用弹系统通知**：频繁触发时变成噪音；托盘指示与最近活动已能让用户看到。
