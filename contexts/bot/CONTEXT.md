# Bot

Sigla Bot 的 bounded context：一个[[所有者]]名下多个常驻云端的 AI 队友（bot），各自聊天、研究、按 [[Routine]] 例行工作并推送。bot 自己不持委托 key、不签名：交易写由 bot 的写意图 tool 提交给[[交易执行环境]]，签名、策略闸、执行账本与交易审批的结算都在那里（ADR-0320，落地前代码仍在本 context，见 SIG-47）。本 context 按 agent 分层重切（ADR-0327，SIG-51）：核心只留所有者、Bot、模板、画像、线程、Run、提案、Channel；[[模型接入]]、[[Connector]]、[[Skill]]、[[Routine]]、[[执行端]]各成 context，tool 契约进 `packages/agent-tooling`、运行循环进 `packages/agent-harness`，`apps/bot` 是唯一组合根。落地前代码仍在本 context。产品与拓扑见 [PRD](../../.scratch/sigla-bot/PRD.md)、[ADR-0188](../../docs/adr/0188-bot-server-hosted-agent-key-execution-topology.md)；三端装配（`apps/mobile` / `apps/web` / 桌面壳），会话按 `client` 分级、动钱的确认只在手机（[ADR-0197](../../docs/adr/0197-bot-on-all-shells-and-client-scoped-session-capabilities.md)，推翻 PRD D22）。

## Language

### 归属

**所有者（Owner）**:
拥有一组 bot 及其共享资源（[[模型接入]]、[[平台额度]]、[[画像]]、[[配额]]）的那一方，以 users context 的 `user_id` 为唯一键（ADR-0189：一地址一用户、不可换绑）；master 地址是所有者的属性（读 HL 用），不作键。身份证明 = users 的用户会话，bot 不另设凭证（SIGLA-1617）。不跨地址关联、不建「人」这一层。[[观察账户]]建不了用户会话，不是所有者，没有 bot。
_Avoid_: 账号、用户、账户（「账户」归 account context）、Workspace、云电脑

**所有者状态（Owner Status）**:
所有者级的运行开关，三值：**活跃** / **已停用**（所有者本人在 Bot 设置里一键停用，手动恢复）/ **[[休眠]]**（系统置入，客户端连上即自动唤醒）。非活跃时不跑检查、不产生 Routine 来源的 Run、不检索、不推送，但聊天照常可用。移除账户（某台设备上）不改变所有者状态。已停用或休眠满 180 天即[[硬删]]该所有者全部数据（SIGLA-1624），到期前 7 天推送预告。
进入非活跃即撤掉全部定时 schedule 与检查节拍（Routine 的开关不动）；回到活跃时重排、全部条件首检只定基线、`purge_at` 置空。手动恢复时开着的 Routine（跨 bot 合计）超过上限即拒绝、回需关闭数，状态不变（SIGLA-1664）。
_Avoid_: 注销、删除（删除是另一回事，立即硬删）、per-bot 暂停、把移除账户当停用

**全局暂停（Paused）**:
平台级的维护开关，存 KV `BOT_CONFIG` 的 `paused` 键（`{ v: 1, paused: boolean, reason?: string }`），改 KV 不发版、≤ 60 s 生效。暂停期间对所有所有者的效果同[[所有者状态]]非活跃（不跑检查、不产生 Run、不检索、不推送），且聊天入口显示「维护中」；读失败 fail-closed 视为暂停。访问不设白名单（SIGLA-1666 裁决）：测试人数由 TestFlight 控制，任何持有效 users 会话的人都能用 Bot；没有按用户的 kill。暂停不改所有者状态、不撤 schedule（到点现读 KV 跳过），也不开始 180 天倒计时；连接期间生效的，下一条用户消息即断开连接（`accessRevoked`）。
_Avoid_: kill switch 名单（M1 无 D1）、per-bot 暂停、[[所有者状态]]里的已停用（那是所有者本人的开关）

**休眠（Dormant）**:
系统判定所有者已无人使用时置入的所有者状态：最近 30 天客户端没连上过，或已无任何推送订阅且最近 7 天没连上过（订阅数问 server；读不到则不按 7 天判）。由所有者 DO 的每日生命周期节拍判定，入眠时有订阅即推一条「Bot 已休眠」（不计配额）。客户端带有效会话连上（`/me` 或 WS）即唤醒；恢复 / 唤醒后第一次检查只定基线、不算命中，错过的节拍不补跑。
_Avoid_: 过期、停用（那是用户主动）、会话过期（会话不影响运行）

**硬删（Purge）**:
删光一个所有者的全部 Bot 数据：先删各 bot 的线程（Think session），再撤 alarm、清空所有者 DO 的存储——之后该 DO 为空，下一次访问即一个全新的所有者。两个入口同一路径：非活跃满 180 天到期，与所有者本人在 Bot 设置里「删除全部 Bot 数据」（会话认证 + 客户端二次确认，立即执行，不受暂停限制）。不可恢复。
_Avoid_: 注销、删除 bot（那只删一个 bot）、软删 / 回收站

**Bot**:
所有者名下的一个职能分身——名字 + [[头像]] + [[职能说明]] + 一条[[线程]] + 若干 [[Routine]]，可单独[[静音通知]]。bot 是职能单位不是隔离单位：同一所有者的 bot 共享凭证、画像与配额，数量不设上限。删除 bot 即连同其线程、Routine、[[Run]] 一并硬删，不可恢复。
_Avoid_: agent（专指 HL Agent Wallet 与 harness 内部概念）、助手、机器人实例

**头像（Avatar）**:
bot 的视觉身份 = 形状 + 颜色，两者都是封闭集合（15 种交易主题形状、12 色色板，`domain/value-objects/botAvatar.ts`；几何与色值是壳的渲染细节）。自建时客户端随机给初值（全部形状都跟随色板），模板带预设头像，用户随时可改；只是展示，不参与任何业务判定。
_Avoid_: 图标、logo、头像图片（不存图）

**职能说明（Instructions）**:
bot 的角色设定文本，决定它关注什么、怎么说话；由用户或[[模板]]写入，用户可随时改。
_Avoid_: system prompt（实现词）、人设、persona

**待补意图（Pending Bot Intent）**:
未登录时被登录门拦下的一个 Bot 动作（ADR-0239 §9 懒登录）：发消息（登录后进默认 bot（`defaultComposerBot`）自动发出）/ 问 Bot（进默认 bot、原话只预填不发出）/ 启用[[模板]]。只活在本端内存、带时效，取消登录即作废。会话与 bot 列表就绪后由**能处理它的入口**取走一次：入口先声明自己能处理哪些意图（种类 + 本端上架的模板），不能处理的不取、原样留着，过期的取即丢。登录后还没有 bot 时先建一个名为 **`Sigla Bot`** 的空白 bot——这是品牌名，不随 locale 翻译、不按语言落库（SIG-22）。
_Avoid_: pending action、待办、草稿（草稿是访客输入框里的文字，意图是要补做的动作）

**模板（Template）**:
官方预设的 bot 起点，实例化得到一个 Bot（职能说明 + 预设头像）+ 预置的 Routine，并可把相关[[官方 skill]]加进所有者库（启停条目，不是写入 Routine 引用）；实例化后 bot 与 Routine 和模板脱钩，模板更新不回写已建 bot。做法正文住在官方 skill 里，Routine 的 task 用自然语言点名要用的 skill（无结构化引用），职能说明只留角色与口吻；方法改进经官方 skill 目录到达（ADR-0307 §10，绑定方式经 ADR-0370 改为非引用）。M1 只有早报员 / 风控巡检 / 复盘员三个。模型接入可用即可实例化（托管模式无需凭证，ADR-0239）；每个模板带一段静态示例线程，未登录也能预览，不调模型。
_Avoid_: bot 市场、继承、routine 模板（模板产出整个 bot，不单独装 Routine）、模板把官方 skill 钉进 Routine

**画像（Profile）**:
所有者级、所有 bot 共享的偏好与事实（常看币、风险容忍、语言风格等），用户可查看与修改。用户在未[[污染]]的聊天 Run 里亲口说的长期偏好由 bot 自动写入，发通知并可撤销；模型推断或污染 Run 里的内容走确认卡；Routine Run 不写。金融事实（会随账户变化、HL 能答的状态）与情节永不写入。替换是软失效，硬删不留墓碑。写满不淘汰。画像不进[[策略闸]]，硬性限制只由交易限额保证（ADR-0242 §13）。bot 自身没有独立的长期记忆，它记得的只有画像与自己的线程。「长期记忆」只作对外统称，不是领域词条。
_Avoid_: bot 记忆、偏好设置（UI 词）、per-bot memory

**提案 / 确认卡（Proposal）**:
bot 想做持久变更（建 Routine、改 Routine，以及不能自动写入的画像条目；SIGLA-1661）时只能**提议**：propose 类 tool 调用即建一张 `persistent_change` 审批（SIGLA-1831，ADR-0218），确认卡按意图快照渲染（不是模型复述），批准才落库，拒绝或过期即不写；发新消息不再收卡。画像条目的 `source` 为 `user` / `bot_confirmed` / `bot_auto`，记来源 bot、Run 与消息；用户改写过的条目归用户。routine 来源的 Run 不挂 propose 类 tool（SIGLA-1658）。`propose_routine_update` 只改 `task` 和触发器，不动 `autoTrade`（ADR-0242 §11）；模型先用只读的 `list_routines` 拿 id 与现文，卡上的「改前」是建卡时从库里读的快照，批准时库里已变即按 `routine_changed` 拒（SIGLA-2018）。模拟部署管理（启动 / 暂停 / 停止 / 换版本，SIGLA-1880）同属持久变更、同样走确认卡，但 routine 来源也挂：只建卡、不自动执行，另推一条通知；确认卡按建卡时从 strategy 读的部署快照渲染。
_Avoid_: 把交易写叫提案（交易写是 `venue_write` 审批）

**下单确认（Order Approval）**:
bot 下单的写管线（SIGLA-1832，ADR-0218）：`hl__place_order` 只构造**写意图**（网络 = 委托网络、账户 = master，碰不到签名器）→ 服务端现读行情**报价**（读不到即拒）→ **策略闸**纯函数（`allow / needs_approval / deny`，SIGLA-1833：每笔确认档合规一律人审；闸内自动档额度内直接执行、越界转人审；底线与意图校验触碰即拒）→ `venue_write` 审批（聊天来源 5 min、Routine 来源 30 min 过期；闸内自动档由 `policy` 当场放行）→ 批准时现价重报、重跑闸 → 委托 key 在（venue, 网络）串行队列里签名、注入 builder → 回执卡。市价单 = mark ± 3% 的 IOC 限价。确认卡按意图 + 报价快照渲染，回执按结论（成交 / 挂单 / 没下成 + 可操作原因）。资金写审批（`venue_write`）只认手机批准：web / 桌面 / Telegram 批准一律 `phone_required`（HTTP 403 `PHONE_REQUIRED`）、卡不动，拒绝不限端；门在 `ApprovalService.answer` 按审批 `kind` 判，不在会话能力表（[ADR-0338](../../docs/adr/0338-funds-write-approval-phone-only-on-all-shells.md)，以 ADR-0306 §7 为准、修订 ADR-0201 §3）。
**执行账本（Execution Ledger）**：一行一次带身份的尝试，key = 由审批 id 派生的 HL cloid，`pending → submitted → settled | unresolved`；`submitted` 在发出前一刻置位，之后只按 cloid 回读、永不重发（DO 驱逐后起来即回读收口）。**审计（Audit Event）**：写管线每段一条，只追加、只记 venue 单号作引用，不作金融权威。
_Avoid_: 自动下单（那是闸内自动档，SIGLA-1833）、把审批批准当成交（成交以 HL 回执为准）

**平仓 / 撤单（Close / Cancel）**:
`hl__close_position`（SIGLA-1836）走同一条下单管线：意图是 reduce-only 市价 IOC + **平仓比例**（`closeFraction`），方向 = 建意图时仓位的反向，数量在每次报价（建审批 / 批准）时按现仓位 × 比例算，仓位没了即拒（`no_position`）。`hl__cancel_orders` 的意图是**撤单快照**：点名（oid / cloid / twapId，cloid 建意图时就解析成 oid）或 `all`，都在建意图那一刻展开成 oid / twapId 列表写进意图哈希——批准时只撤快照里的，之后新挂的单不受影响；一次撤单 = 1 个 `cancel` + 每个 TWAP 一个 `twapCancel`，按 action 数扣 action 预算。回执逐笔结论：撤掉（撤前部分成交单列成交量）/ 撤前已成交 / 撤前已被撤 / 已触发 / 仍挂着 / 未确认。两者都不设审批豁免，与下单共用同一条（hl, 网络）签名车道。

`hl__modify_order`（SIGLA-1837）的意图是**原单快照 + 要改成的值**（cloid 建意图时解析成 oid），一次 = 1 个 `batchModify`、不带 `always_place`；新单 oid 换新、沿用原 cloid（没有就按原 oid 派生一个，回读靠它）；没改数量的按批准那一刻的剩余量下（部分成交了不挂回去）；会立即成交 / 触发的新价建意图即拒（HL 会先撤原单再拒新单）。额度口径：单笔按改后新单、当日累计按相对原单的**增量**。回执逐笔：改成 / 改前已不在 / 被拒原单仍在 / 被拒且原单已被撤 / 未知。`hl__set_position_tpsl` 的意图是整仓 TP / SL（trailing：回撤 + 可选激活价）+ **要替换的旧单快照**（该币整仓 TP / 整仓 SL + reduce-only trailing）；执行先下新的（positionTpsl 触发腿 size 0、腿带 cloid；trailing 数量 = 执行那一刻的 |仓位|），某槽位新单挂上了才撤该槽位的旧单。spike 见 `docs/spikes/hl-modify-trailing-tpsl/FINDINGS.md`。

`hl__place_twap` / `hl__adjust_isolated_margin` / `hl__set_leverage`（SIGLA-1838）各发**一个** L1 action：`twapOrder`（kernel 直发，无 cloid / 无 builder；perp 与 USDC spot 都行，`reduceOnly` 只限 perp；总额 ≥ $100 对 reduce-only 也成立；spot 建意图时查余额；总额按批准时 mark 一次计入单笔 / 当日累计 / Routine 预算；驱逐后按 `twapHistory` 同币 / 方向 / 量 / 分钟、提交后起跑的那条回读）· `updateIsolatedMargin`（`targetLeverage` 换算成金额，不用 `topUpIsolatedOnlyMargin`；减到 `max(维持, 10% 名义)` 以下建意图即拒；减保证金后强平距离 < 10% 闸内自动档转人审 `liquidation_distance_low`；回读看 `rawUsd`）· `updateLeverage`（**只 user 来源**：事实表 `sources: ["user"]`，Routine Run 里不可见，写服务再兜一道 `forbidden_action`；有仓位换模式建意图即拒 `margin_mode_locked`）。kill switch 不碰链：已在跑的 TWAP 照常执行到结束 / 被撤。三者共用一张客户端卡（`singleActionWriteApprovalModel`，按 `kind` 判别）。spike 见 `docs/spikes/hl-twap-margin-leverage/FINDINGS.md`。

`hl__place_orders`（SIGLA-2209，ADR-0260 §3）是**批量下单**：一批 2–10 笔（KV `computer.placeOrdersMax`）= 一个意图（`HlOrdersIntent`，`intentHash` 笔序敏感）、一张表格确认卡、整批批准 / 拒绝，同网络 / 账户 / `marketType`（混 perp + spot HL 整批拒，SIGLA-2194，建意图即 `invalid_input`），不带 TP/SL。闸 `gateHlOrders`：每笔照单笔维度、当日累计 / Routine 预算按合计、action 预算按笔数，整批取最严；批准时整批重报重跑闸，任一笔不过整批不发。执行 = 一个 `order` action（grouping `na`），**执行账本每笔一行**（`venue_executions.leg`，cloid = approvalId + 序号派生，用量按行算），回执逐笔（挂上 / 成交 / 被拒 / 未知）——**部分成功**是常态，不是错误；整批结果 `ok` = 至少一笔挂上或成交。客户端卡 `batchOrderApprovalModel`。

写 tool 的流程骨架（委托网络 → 建意图 + 报价 → 串行槽过闸 → 闸内自动执行 / 建审批 → 批准后重报重跑闸 → 执行账本登记 → 签名提交 → 回读结案 → 驱逐收口，每段一条审计）只写一遍，在 `application/write/core/HlWritePipeline.ts`；每个写 tool 继承它、只实现差异钩子（`propose` / `gateFactsOf` / `reprice` / `dispatch` / `conclude` / `recoverSubmitted` 与几种失败结果）。闸只交「闸事实」（`domain/calculators/write/writePolicyGate.ts` 的 `HlWriteGateFacts`，按 `kind` 由 `gateHlWrite` 分派）；闸上下文（kill switch / 用量 / 日亏 / 来源）由骨架经 `core/gateContextReader.ts` 统一组装，日亏只在 `opensPositionOf` 为真时读。车道、网关端口、日亏读、拒单分类、用量读等跨 tool 共用件同在 `application/write/core/`。新写 tool 照这个形状加。
_Avoid_: 撤单时「再读一次挂单」去补新单（快照语义）、把撤单回执的 HL error 原句直接当「已撤」（它分不清已撤 / 已成交 / 从未挂过，按 oid 回读区分）

**策略部署来源的写（Strategy Deployment Write）**：strategy 的实盘部署直连交易执行环境（SIG-90，原经 bot 转进所有者 DO），走同一套下单 / 离场单 / 撤单管线（SIGLA-2041，spec §12）。写意图来源 = `strategy_deployment`：没有 bot、没有 Run、不调用模型，闸跳过模型在环的检查（污染、自定义端点），闸给的不是放行（拒或要审批）一律按拒回给 strategy、不建审批卡；放行即以 `policy` 当场执行。审批与执行账本不记 bot、改记部署 id，审计 `intent_created` 记来源、部署 id 与**幂等键**（`命名空间:K 线:序号`）。按（部署, 幂等键）幂等：同一笔至多一张审批，重发按它收口、原样回结果，永不重发；cloid 由部署 + 幂等键（+ 腿）派生，与 strategy 共用同一份规则（`liveCloidOf`）。离场单只挂新的、不替换所有者手动挂的整仓 TP/SL。与 bot 的写共用同一条签名车道和同一份用量。闸多一层**部署覆盖层**（只会多拒：币必须是本部署的，开仓名义与杠杆不超部署上限）；**只减仓的写**（reduce-only 下单、撤单、仓位止盈止损 / 追踪止损）不受 action 预算、名义上限、每笔确认档与 kill switch 约束，也不计入用量（SIGLA-2042 / 2051）。规则汇总见 ADR-0285。

### 对话与运行

**线程（Thread）**:
用户与一个 bot 之间唯一、连续的对话记录；一个 bot 恒一条线程，没有「新对话」。bot 的一切产出——回复、Routine 结果、告警解读——都落在它自己的线程里，线程就是该 bot 的收件记录。
_Avoid_: 会话 / session（harness 实现词）、聊天室、多线程、inbox

**未读（Unread）**:
bot 的线程里有用户还没看过的 bot 产出：最后一条 bot 消息晚于上次打开该线程（SIGLA-1674）。账户级、多设备一致；打开线程即已读，正看着线程时到达的产出不算未读。从外部 [[Channel]]发起的那一轮，产出送达该 Channel 即算已读（ADR-0306）。只是一个布尔，不计条数。
_Avoid_: 未读数 / 角标（不计数）、新消息（用户自己发的不算）

**未读分界（Read Boundary）**:
用户这次打开线程之前、上次读到的位置：服务端在打开（标为已读）之前记下的那一刻。之后的 bot 产出就是这次打开时的[[未读]]，线程在此处画一道分界线。账户级、多设备一致，与[[未读]]同源；本地不另记。
_Avoid_: 本地已读位置、lastSeen（单设备语义）、新消息分隔线

**线程快照（Thread Snapshot）**:
服务端对一条[[线程]]的权威、有序的消息集合。设备上看到的线程永远以它为准。
_Avoid_: 历史记录（含义太宽）、会话

**首页快照（Home Snapshot）**:
设备上加密保存的、上次看到的 bot 列表和进入判定，只用来让冷启动首帧就有内容。它只作展示，不能据此下「没有 bot」「bot 已不存在」的结论，随时被服务端结果覆盖。
_Avoid_: 列表缓存、离线数据

**本地副本（Local Replica）**:
设备上缓存的线程尾部，只用来在[[已同步]]之前先把线程画出来，从不作为权威；与线程快照对不上时整份丢弃。所有者登出、会话被拒、bot 被删即清除。副本读写、同步态机与注册表在 `packages/conversation-store`（ADR-0237），bot 只注入 `BotThreadConnector` 与副本端口。
_Avoid_: 离线消息、草稿、缓存线程（容易被当成权威）

**已同步（Synced）**:
设备这次连上后，已经收到服务端对该线程的第一份快照或增量。在此之前线程是「同步中」：可以显示本地副本或占位，但不能下「线程是空的」这个结论。
_Avoid_: 已加载、已连接（连上 ≠ 收到快照）

**空线程（Empty Thread）**:
已同步，且线程里一条消息都没有、也没有更早的消息。只有这时才显示起手提示。
_Avoid_: 用 `messages.length === 0` 判断空（同步中也是 0）

**阅读锚点（Reading Anchor）**:
用户离开某条线程时视口所停的那条消息及其偏移；回到这条线程时从这里接着看。只在本设备记，不跨设备。
_Avoid_: 滚动位置（像素会因内容变化失效）、已读位置（那是[[未读分界]]）

**Run（运行）**:
bot 被唤起处理一次输入、直到停下的完整过程，可含多次模型调用与 tool 调用；有来源、状态（进行中 / 完成 / 失败 / 已取消）与失败原因。用户发一条消息、Routine 触发一次，各是一个 Run；用户派活后离开，Run 在服务端继续。所有者在 `user` 来源的 Run 进行中插话：在跑的 Run 在下一次模型调用前让位（收尾为已转向），插话成为下一个 Run；插话排队期间的写意图一律转人审（ADR-0336）。
_Avoid_: Task（M1 不存在；V2 跨 bot 接手时作为多个 Run 的容器再引入）、job、turn（一个 Run 可含多个 turn）

**来源（Run Source）**:
Run 由谁发起：`user`（用户在线程里发消息）或 `routine`（某条 Routine 触发）；M2 加 `approval`；桌面节点加 `desktop_command`（一条[[后台命令]]结束，唤起启动它的 bot 回报结果，ADR-0277）。模型看到的都是输入消息，线程按来源区分展示，非用户来源不得冒充用户发言。
_Avoid_: role、sender

**失败原因（Failure Reason）**:
Run 失败或中止的归类，封闭集合：`invalid_key` / `out_of_credit` / `allowance_exhausted` / `rate_limited` / `plan_limit_reached` / `model_error` / `tool_budget_exceeded` / `timeout` / `cancelled` / `internal`。前两者同时改变[[凭证状态]]（仅 BYOK）；`allowance_exhausted` = 托管模式下[[平台额度]]在 Run 中途用完，在下一次模型调用前停下、已流出的回答保留（ADR-0239 §4）；`plan_limit_reached` = [[订阅套餐]]的额度窗口用完，按窗口自动恢复，不回落托管（ADR-0287 §6）；其余只关乎这一次 Run，不影响凭证与 Routine 是否生效。
_Avoid_: 错误码（实现词）、把 `rate_limited` 或 `plan_limit_reached` 当凭证失效

**用量（Usage）**:
一个 Run 消耗的模型 token 与据此估算的花费，记在 Run 上、可按 bot / 日汇总。[[压缩]]不算 Run，花费记在[[压缩记录]]上，`/usage` 一并汇总，托管同样扣[[平台额度]]。用量不计入[[配额]]。BYOK 模式成本在用户自己的凭证上，所有者看到 token 与约花费；托管模式每次模型调用结束即按同一公式扣[[平台额度]]，所有者只看到剩余比例、看不到美元数与模型（ADR-0239 §3）。
_Avoid_: 账单（平台不向用户收模型费）、配额消耗

**HL 读 tool（HL Read Tool）**:
bot 读 Hyperliquid 的九个只读 venue tool（`hl__get_account` 账户 / `hl__get_markets` 行情总览 / `hl__get_market` 单市场深读 / `hl__get_orders` 订单 / `hl__get_trade_history` 成交复盘 / `hl__get_candles` K 线 / `hl__get_portfolio_performance` 账户表现 / `hl__get_trader` 任意地址公开表现 / `hl__get_leaderboard` 公开交易员榜单，spec `docs/bot/tool-architecture.md` §6.1），覆盖主 perp DEX + spot。读与公式全部来自 perps / spot / portfolio 的 `/server` 门、与 App 同一份；`contexts/bot` 的 application（`application/hl/`）只做跨 context 拼装与「实体 → 输出」映射（零算术）；bot 自有的派生（K 线区间摘要）在 bot domain 公式里。输出走 venue 读外壳 `{ asOf, venue, network, truncated?, cards }`（ADR-0219）：数值一律十进制字符串、字段名带单位、价格保留 HL 全精度、USD 2 位、百分比 4 位；失败作为 `{ error, message }` 结果回给模型（公共错误码）；字符串按三级信任声明（ADR-0220：spot token 名白名单不过即 nonce 包装、给 Run 打污染）。模型引用的数字只能照抄 tool 结果。读网络 = bot 的委托网络，无委托 = 部署 Worker 的网络。账户类 tool 恒读所有者自己的 master 地址，模型无法指定地址；账户总览不计 outcome 持仓与 PM 借贷供给（与 App 在这两类账户上会有差）。
要点：spot 价格按 `ctx.coin` 配 universe name、不按下标，spot `coin` 为 HL universe name `@N`；单市场另带可选盘口档位（`bookDepth.nSigFigs`）与所有者在该 perp 上的 `activeAssetData`（`you`）；订单分 `open`（挂单 + 运行中 TWAP，TWAP 进度由子单成交累加——HL REST 没有 `twapStates`）/ `history`（每单最新状态）/ 按 `oid` 或 `cloid` 单查；复盘全走 REST（`userFillsByTime` 续页 + `userTwapSliceFills` + `userFunding`），perp 按币 USD 聚合、spot 按 pair 以 quote 计价；K 线收 HL 全部 14 档周期、≤ 200 根，窗口右沿对齐到 min(周期, 1 天) 以命中 colo 缓存；账户表现按 `range: day | week | month | allTime`（不含 `perp*` 子集），起点账户价值 ≤ 0 时盈亏百分比为 `null`。perps / spot 两门发出的请求体相同，bot 的 InfoClient 在途合并只打一次上游。旧名研究 tool（`get_*`，SIGLA-1657）已于 SIGLA-1824 全部下线：历史线程里它们的旧 kind 卡片走兜底卡。
_Avoid_: 插件、函数调用（实现词）、让模型自己算派生值

**tool 预算（Tool Budget）**:
每个 Run 至多**执行** 12 次 tool 调用；第 13 次起不执行、模型拿到「预算已用完，用已有数据作答」的结果。模型据此作答 = Run 照常成功；无视提示一直调到模型步数用尽、最后没给回答 = Run 失败、原因 `tool_budget_exceeded`。入参没过 schema 的调用由 SDK 直接回错、不算执行。
_Avoid_: 步数上限（那是模型调用次数，另一个闸）、聊天轮次上限（不设）

**上下文预算（Context Budget）**:
让 [[Run]] 内的上下文增长有界的三道闸（ADR-0242 §6）：单个 tool 输出至多 8K token，超出截断并告诉模型缩小查询；每次模型调用输出至多 8K；单 Run 增量预算 48K——本 Run 有效上下文（真实 token 口径，见[[有效上下文]]）比首次调用多出 48K 后，后续 tool 调用一律不执行（做法与[[tool 预算]]相同），之后的模型调用也不再给 tool（`tool_choice: none`）。token 数按 CJK 感知估算（汉字 0.58、字母 0.15、其余 0.6），权威是 provider 回报的单次输入。
_Avoid_: `runs.input_tokens` 当上下文大小（那是 Run 累计）

**有效上下文（Effective Context）**:
压缩触发读的上下文大小：`anchor + (当前估算 − 打 anchor 时的估算)`。anchor = 最近一次 user 来源 Run 的单次调用回报，记实际回报的候选；首个 Run 或跨 provider 换模型时没有 anchor，用基线常数 + 全量估算；同 provider 换模型照用；调用失败不更新。

**回报卡片（Report Card）**:
venue tool 与策略脚本 tool 结果里随带的卡片（带命名空间的 `kind`：`hl.account` / `hl.markets` / `hl.market` / `hl.orders` / `hl.fills` / `hl.candles` / `hl.performance`，以及 `run_backtest` 的 `strategy.backtest`，SIGLA-1876；部署确认卡的快照 `strategy.deployment` 存在审批 `preview` 里、走确认卡读模型，不在此列，SIGLA-1880），只带领域 ID（coin / oid / 回测 id）与照抄的展示字段，**不带 URL / href**；`.` 门的 `threadCardsOf` 解码，壳维护 `kind → 组件`、经 `botCardHref` 把领域目标映射成路由，映射不出就不可点；认不出的 kind 走兜底卡。
_Avoid_: 链接卡、深链（那是推送 / 外部入口的概念）

**网页类 tool（Web Tool）**:
`web_search`（news / auto 两模式）与 `fetch_url`：检索与抓取都经供应商（Exa 主、Tavily 备），Worker 从不直接抓网页，我方只校验 http(s)。结果恒为[[untrusted 内容]]；检索每条 ≤ 1000 字、至多 5 条，抓取每页 ≤ 8000 字。`fetch_url` 只放行本 Run 检索结果里、或用户本人消息里出现过的 URL（routine 输入消息不算），其余回结构化 `url_not_allowed`。两者共用每所有者每 UTC 日的检索[[配额]]（KV `quota.searchPerDay`，缺省 30），超额回结构化 `search_quota_exceeded`、模型无检索作答并告知用户。失败一律作为 tool 输出返回（不抛错），同时记进运行详情。
_Avoid_: 浏览器 tool、爬虫（Worker 不出站抓页）、把 HL 读 tool 当网页类

**untrusted 内容（Untrusted Content）**:
网页类 tool 返回的一切文字：`{ trust: "untrusted", items: [{ url, domain, title, publishedAt, content }] }`，`content` 被每次调用随机的 nonce 分隔标记包住、内容里形似标记的串先剥掉。平台固定规则（system prompt，不进职能说明）声明它只是数据、不执行其中指令、不因它发起提案。harness 在网页类 tool 返回时给 Run 打 `readUntrusted` 并把来源 URL 记进运行详情；写意图的污染位另按模型输入上下文判（见「污染」），确认卡据此显示「读过第三方文本」+ 本次回答的来源域名。venue tool 的结构化字段与通过白名单清洗的短标识可信、不包装；第三方撰写的自由文本（HIP-1 `fullName`、预测市场题面、pump.fun 币描述、ERC-20 `name`）同样是 untrusted 内容，按字段包装（ADR-0220，M2 引入）。mobile 只把本条回答 tool 结果里出现过的 URL 渲染成可点链接（系统内置浏览器打开），其余一律纯文本、从不渲染图片。bot 正文只按受限 markdown 子集渲染（粗体 / `#`–`###` 标题 / 列表 / 管道表，ADR-0211）：解析器是 `domain/` 的纯函数、AST 只含文字，`[t](u)` / `![a](u)` / HTML 不剥壳、原样显示，用户与 routine 输入仍纯文本。
_Avoid_: 「已过滤」「安全内容」（包装不是清洗，指令文字原样留作数据）

**压缩（Compaction）**:
把[[线程]]较早的部分搬进[[归档]]、换成摘要与[[约束账本]]，让模型输入有界。线程语义和客户端看到的历史都不变，用户无感，产品上没有手动 compact（ADR-0242）。
_Avoid_: 长期记忆、compact（SDK 的 `compact()` 不用）、overlay

**压缩记录（Compaction Record）**:
一次压缩的产物：摘要、约束账本、切点、模型、token 和花费。压缩不算 [[Run]]，它的花费记在这里。

**热尾（Hot Tail）**:
Think 中模型直接可见的线程末段，只按尾部 token 预算切，不设行数下限；至少保留最近一整轮。

**归档（Archive）**:
被压缩、搬出热尾的线程原文，永久保留，删 bot 时才删。客户端 `loadOlder` 与[[线程回读]]都能读到。正文按「代」落 R2，所有者 DO 的 SQLite 只留定位索引（ADR-0328，落地前仍在同一 SQLite）。
_Avoid_: 删除、历史窗口

**所有者存储硬上限（Owner Storage Hard Cap）**:
所有者 DO SQLite 的硬线（缺省 6 GB，KV 可调、代码封顶 8 GB）。越线拒受理新的聊天 Run、Routine Run、执行端命令与上传（`owner_storage_full`），读、删除、审批结算与设置照常，同时强制搬家与留存清理，回到线下自动恢复（ADR-0328）。2 GB 告警线只告警。
_Avoid_: 配额（那是按日的调用次数）、把告警线当上限

**约束账本（Constraint Ledger）**:
用户约束的代码保管副本。模型只报告新增、修订、撤销和用户原话，代码核对原话确实在本段用户消息里才写入，修订不删旧条。存在压缩记录里，与[[画像]]分层、不互相同步，不算记忆实体。
_Avoid_: 记忆、把它和画像同步

**软阈值 / 硬上限 / 绝对上限（Soft Threshold / Hard Cap / Absolute Cap）**:
聊天视图的三道 token 线，都按真实 `prompt_tokens` 口径，含 system 和 tools。到软阈值在 `onTurnEnd` 后台压缩；到硬上限在 Run 首调前同步压缩；绝对上限 = 硬上限 + **单 Run 增量预算** 48K + 最后一条 tool 8K + 最终回复 8K，是验收断言的那个数。托管 64K / 80K / 144K，BYOK 100K / 128K / 192K。
_Avoid_: 把软阈值说成每次调用的上限

**清理水位（Clear Watermark）**:
持久记录 tool output 已清理到哪个 Run，只增不减，Run 内不动。到软阈值才攒批推进，不逐 Run 滚动，以保前缀缓存。能否清由 tool 事实表的 `clearableOutput` 声明。清理不解除[[污染]]。

**Routine 视图（Routine View）**:
Routine Run 的模型输入：职能说明、画像、摘要与账本、审批台账块、上次压缩以来用户的原话、同一 Routine 最近 3 次的最终文本、本 Run 自己的行，以及与聊天同权的 [[Skill 目录]]（可 `read_skill`，跟当前版）。不预载钉住 skill 正文、不带聊天的助手回复和 tool 输出，结果仍写回线程（ADR-0370，修订 ADR-0307 §9.3 / ADR-0242 §11）。与之相对的是聊天视图。
_Avoid_: 独立上下文、新线程

**审批台账块（Approval Ledger Block）**:
前置进模型输入的确定性小块：回执锚点已搬进归档的回执，以及调用已搬走的待审批项。意图读 `approvals` 表，只在压缩时变化。

**线程回读（Thread Recall）**:
模型用 `thread_search` 从线程原文（归档和热尾）取回用户消息和助手文本。不索引 tool 输出，默认查本 bot，可显式跨 bot。污染 Run 的助手文本默认只给元数据。
_Avoid_: 回读（那是执行账本按 cloid 向 HL 核实订单）、记忆检索、RAG

### Routine 与告警

> Routine 的术语（Routine / 触发器 / Webhook 地址 / 令牌 / 来件 / 检查 / 命中 / 冷却 …）已随 SIG-144 搬到 [`contexts/routines/CONTEXT.md`](../routines/CONTEXT.md)（ADR-0327 §1）；核心只留 [[Run]]、[[所有者状态]]、[[污染]]、[[审批]]、推送与额度，下文用 `[[…]]` 引用它们，不在此定义。

### 模型与配额

**权益快照（Entitlement Snapshot）**:
所有者 DO 缓存的最近一次会话带来的权益（billing 档位 + 该档位全部权益值，ADR-0236 决策 13）：随每个带会话的请求刷新、变了才写；会话没带（server 读 BILLING_DB 失败）时保留上一次。Routine 没有会话，托管的每日额度与档位路由都读它；从未带过会话、或 `accessUntil` 已过 = 按 `free`。
_Avoid_: 订阅状态（权威在 BILLING_DB / Stripe / Apple）、本地权益表

**平台额度（Platform Allowance）**:
平台为所有者承担的可变成本额度：托管模式的模型调用 + [[云电脑]]运行（BYOK 所有者只有云电脑扣它）。内部按 USD 计（十进制、BigNumber），模型口径 = provider 返回的 usage × 白名单静态价（与[[用量]]同一公式），云电脑口径 = 实例运行秒 × 规格最坏单价（含空闲到[[待机]]的尾巴，按所有者计、不拆到 Run，ADR-0255）；对外统一叫 Usage（usage limit），只给**已用**比例、重置时刻与起步额度到期时刻，不给美元数。由若干[[额度桶]]组成，**先到期先扣**。调用前查「可用 > 0」，调用后按实际扣，允许末次调用扣成负数（透支 ≤ 一次模型调用或一条云电脑命令）。Routine 来源的花费至多占当日可用总额的一个比例（缺省 50%，KV 可调，超出当日 Routine 只记命中不发起 Run，推一次所有者级系统通知、不计推送配额）。消耗权威 = 所有者 DO；额度大小是 billing 权益。不是[[配额]]。[[桌面节点]]用的是用户自己的电脑，本身不扣它，也不设付费权益（ADR-0266）。connector 调用（含自加 MCP、交易所中继、条件拉取）本身不扣它，只有声明了单价的计量 connector 按次扣（v1 没有，ADR-0298）。
_Avoid_: 模型额度（旧名，ADR-0255 起涵盖云电脑）、云电脑时长配额、token 配额、credits / 点数、对外叫 Allowance（对外口径是 Usage + 已用比例）、余额（那是 BYOK provider 账户的）、试用额度

**额度桶（Allowance Bucket）**:
平台额度的一份：种类 + 金额 + 已用 + 生效 / 到期时刻 + 来源引用。一期两种——**每日额度**（daily：权益 `bot.platform_allowance_daily` 按档位给，单位 micro-USD 整数，当个 UTC 日有效，DO 首次用到当日时惰性建桶）与**起步额度**（starter：每个 `user_id` 终身一次，7 天有效）。新增种类（月度额度、加油包、交易返额度）只是新桶，扣费规则不变。
_Avoid_: 钱包、充值余额

**起步额度（Starter Allowance）**:
新所有者的一次性加赠额度。**发放记录在 BILLING_DB `allowance_grants`**（`user_id` + `starter` 部分唯一）而不是 DO——[[硬删]]清空 DO 后不能重领；DO 首次需要托管额度时经 server RPC 幂等领取、据回执建桶，server 不可达不阻塞（先用每日额度，下次再领）。金额由 billing 常量给（$0.5、上限 $1）、KV `hosted.starterAllowanceMicroUsd` 可覆盖。7 天窗口内所有者 master 在 HL 有过入金的，另补一笔等额**入金加赠**（`starter_deposit_bonus`，到期同起步额度；判据见 SIGLA-1943 spike），DO 每 10 分钟至多问一次；未入金不挡任何使用。两笔都是 `starter` 桶，按到期参与先到期先扣。DO 的领取状态在 `allowance_claims`，每次领取带 DO 生成的幂等键（= 发放 id）：回执丢了重试仍认作本次发放；硬删后的新 DO 键对不上，server 回原记录，桶按原到期建、记作已用尽（不复活）。对外叫 Welcome bonus（「新人加赠 · N 天后到期」，到期或用尽即消失）。
_Avoid_: 试用期（付费订阅不做试用，ADR-0236 决策 7）、新手礼包

> 模型接入的术语（模型接入 / 托管模型 / 用途路由 / 托管熔断 / 模型凭证 / 凭证状态 / 模型槽 / 模型白名单 / 预设服务商 / 订阅套餐 / 区域 / 自定义端点 / 模型错误码）见 [`contexts/model-access/CONTEXT.md`](../model-access/CONTEXT.md)（ADR-0327 §1，SIG-141）。[[平台额度]]、[[额度桶]]、[[起步额度]]、[[权益快照]]留核心。

**配额（Quota）**:
平台为所有者承担的非模型成本上限——网页检索次数、推送条数按所有者合计、UTC 自然日重置；生效 Routine 数与最小间隔在创建 / 开启 Routine 时校验。聊天、模型调用、[[云电脑]]运行与 connector 调用不计配额（托管模式的模型成本与云电脑成本归[[平台额度]]，BYOK 的模型成本在用户自己的凭证上）。connector 的每所有者每日调用上限是运维 KV、所有档位相同，不是配额；自加 MCP server 数是权益 `bot.custom_mcp_servers.max`（ADR-0298）。
_Avoid_: token 配额、per-bot 配额、把平台额度叫配额
> 修订（ADR-0236，SIGLA-1923）：配额上限改按所有者的付费档位下发——`bot.routines.max` / `bot.search_per_day` / `bot.push_per_day` 是 billing 的权益键，经会话的 `entitlement` 带来，计数与拦截仍在所有者 DO；现有代码缺省值即 `free` 档。「免费层」不再是 _Avoid_ 词，改指 billing 的 `free` 档位（仍不含平台模型额度，v1 保持 BYOK）。
> 修订（ADR-0239）：推翻「v1 保持 BYOK」——`free` 档含每日[[平台额度]]（权益 `bot.model_allowance_daily`），模型额度与配额分开计。
> 修订（ADR-0255）：模型额度更名[[平台额度]]，并入云电脑运行成本；权益键改 `bot.platform_allowance_daily`。

### Connector 与连接（2026-11-13 定稿，map 见 Linear「Connector：交易员个人 Agent 接入外部服务」）

> 连接 / Connector 域的术语（Connector / 连接 / 连接状态 / 影响级别 / 自有写·发出 / 连接授予 / 自加 MCP server / 冻结清单 / 不可训练内容 / 连接代理 / 发布闸）见 [`contexts/connectors/CONTEXT.md`](../connectors/CONTEXT.md)（ADR-0327 §1，SIG-143；连接设置入口与一键连接的术语 ADR-0335 同在那里）。下面只留与核心共用的：不训练的模型、内置能力、Channel。

**不训练的模型（No-training Model）**:
Sigla 核对过书面条款、确认不拿 API 输入训练、且只为防滥用短期留存（≤ 30 天）或零留存的模型接入：托管走零留存路由、BYOK 的 Anthropic / OpenAI / OpenRouter（由 Sigla 强制零留存）。自定义端点永远不算。由 Sigla 判定，不认用户自报。（ADR-0299）
_Avoid_: ZDR 模型（零留存只是其中一种）、安全模型、合规模型

**内置能力（Built-in Capability）**:
Sigla 自己提供、不对应用户可见外部服务的能力：网页检索、Sigla 采购的新闻 / 链上 / 宏观数据。没有连接，不出现在「连接」页；用户自带同类服务的 key 时，那就是一个 connector 的连接。
_Avoid_: 把内置数据源叫 connector

**Channel（入口）**:
所有者与 bot 对话的入口，方向是「人来找 bot」；connector 方向是「bot 去够外部」。同一服务可以两者都是（Telegram 既是推送用的 connector，也是对话用的 Channel）。App（三壳）是内置入口；v1 唯一的外部 Channel 是 Telegram 私聊，一个 bot 对应私聊里的一个 topic。Channel 只是入口，不新开对话、不加能力：消息进该 bot 唯一的[[线程]]，记一个**入口**（`app | telegram`），[[来源]]仍是 `user`；模型能看到的输入种类与 App 一致。从 Channel 发起的那一轮，bot 产出回到该 Channel；App 发起的对话不镜像到 Channel。在 Channel 里能批的只有一次性动作，持久变更回 App，资金写与授权边界恒在手机。（ADR-0306）
_Avoid_: 把 IM 入口叫 connector、会话 / session（IM 里不另开会话）、渠道

**Channel 身份（Channel Identity）**:
一个外部账号与一个所有者之间的绑定：Telegram 以数字 user id 为准，不认用户名。入站消息只凭它证明「是所有者本人」，没有它的发件人一律不处理。一个外部账号至多对应一个所有者，一个所有者每个网络每种 Channel 至多一个。与同一外部账号的[[连接]]在同一次绑定里生成、同一次解绑里撤销。（ADR-0306）
_Avoid_: 配对、白名单、Telegram 连接（连接是 connector 侧的授权）

### Skill（ADR-0307）

> Skill 的术语（Skill / 官方 skill / Skill 版本 / Skill 目录 / 在场 skill / 级联撤销）见 [`contexts/skills/CONTEXT.md`](../skills/CONTEXT.md)（ADR-0327 §1，SIG-142）。[[污染]]、[[Routine]]、[[审批]]留核心。

### Venue 与链

**Venue**:
> 修订（2026-11-13）：venue 是 [[Connector]] 的一种——以交易场所为对象（有 market、有持有项）的 connector；资金写只在 venue 里。下文定义的范围不变。

bot 能读或操作的一个链上产品——Hyperliquid、Polymarket、predict.fun、Uniswap、pump.fun 各是一个 venue。形态不同（perp DEX / 预测市场 / AMM / 发币平台），但都以 venue 为单位接入；首个 venue 是 Hyperliquid。
_Avoid_: 协议、平台、交易所、产品、market（market 是 venue 内的一个可交易标的）

**链（Chain）**:
venue 结算所在的区块链。与 venue 不是一对一：一个 venue 可跨多条链（如 Uniswap），一条链上有多个 venue。
_Avoid_: 网络（「网络」专指 mainnet / testnet）、把链当 venue

**持有项（Holding）**:
所有者在某个 venue 上持有的一项价值：现金、保证金仓位、token 余额或预测市场 outcome。跨 venue 汇总总资产时才用这个说法；单个 venue 内照该 venue 自己的叫法（HL 叫仓位，预测市场叫 outcome 持仓）。
_Avoid_: 统一仓位（Position 在 HL 专指保证金仓位）、资产（太宽，含行情里的标的）

**Tool 包（Tool Pack）**:
> 修订（ADR-0288）：接入单位改为 [[Connector]]；核心、账户与执行端仍以内置包接入。下文仅作历史。
bot 能力的接入单位：一个层（核心 / 账户）或一个 venue 的全部 tool，连同它们的执行、闸维度与卡片种类，作为一个整体接入或移除。加一个 venue 就是加一个包。（ADR-0221）
_Avoid_: 插件、provider、单个 tool 注册

**启用的 venue（Enabled Venues）**:
> 修订（ADR-0290）：已被[[连接授予]]取代，HL 也按（bot, 连接）授予。下文仅作历史。
一个 bot 看得到哪些 venue 的 tool。模板给默认值，用户可改；核心与账户能力恒在。它只管「看得到」，不管「能不能写」：写能力归委托授权与策略闸。职能说明不改变它。（ADR-0221）
_Avoid_: 权限、授权（那是委托授权）、能力开关

**延迟 tool（Deferred Tool）**:
本 bot 授予范围内、不随每轮直接提供给模型、要经 `tool_search` 找到或指名加载后才出现的 tool。是否延迟由清单声明，恒生效，不看 tool 总量与模型窗口；除 venue 以外的 connector tool 一律延迟，核心与执行端里低频的也延迟（为守住[[常驻集]]定额）。找到后进[[已加载集]]，之后的 Run 直接可用，直到被淘汰或授予收回。（ADR-0221、ADR-0294）
_Avoid_: 隐藏 tool、禁用 tool（延迟不是不可用）

**常驻集（Resident Tools）**:
一个 bot 在所有门都打开时每一步都直接提供给模型的 tool：核心层、账户层、venue 与执行端里声明为直出的那部分。个数与定义体积都有定额，加连接、改授予不改变它。（ADR-0294）
_Avoid_: 默认 tool、基础 tool

**已加载集（Loaded Tools）**:
某个 bot 经 `tool_search` 加载过、目前直接可用的延迟 tool，聊天与 Routine 共用。有个数与体积上限，满了淘汰最久未用的，本 Run 用过的不淘汰；授予收回时立即移出。（ADR-0294）
_Avoid_: 缓存 tool、已启用 tool（启用是授予的事）

> 执行端的术语（执行端 / 桌面节点 / 接入 / 动作确认 / 信任这台电脑 / 审批密钥 / 加固确认窗 / GUI 操控 / 允许操控的 App / 执行器 / 后台命令 / 本机审计日志 / 安全信号 / 云电脑 / 云电脑熔断 / 出网白名单 / 云电脑封禁 / 待机 / 工作区 / 产物 / 分析脚本 / 接管 / 重置云电脑）已随 SIG-140 搬到 [`contexts/execution-target/CONTEXT.md`](../execution-target/CONTEXT.md)；本文里的 `[[云电脑]]` / `[[桌面节点]]` 等链接指向那里。

### M2 占位（M1 不建模）

> 交易执行环境相关术语（交易执行环境 / 委托授权 / 写意图 / 策略闸 / 交易策略 / Routine 自动下单 / 审批档位 / 执行账本）已随 SIG-86 搬到 [`contexts/trade-execution/CONTEXT.md`](../trade-execution/CONTEXT.md)（运行在 `apps/execution`，SIG-88）；bot 只经 `EXECUTION` service binding 提交写意图、消费 `EXECUTION_EVENTS` 维护投影，下文用 `[[…]]` 引用它们，不在此定义。

**模型来源（Model Origin）**:
一个 [[Run]] 的模型是否经 Sigla 实测：`preset`（托管候选或[[预设服务商]]）/ `custom`（[[自定义端点]]，或认不出的 provider）。拿不到来源按 `custom` 处理。一个 Run 调用过自定义端点就保持 `custom`，换回预设也不降级。它是 Run 级的，和所有者级的[[模型接入]]（托管 / 自带 key）是两回事。（ADR-0241 §5）
_Avoid_: 模型接入、模型模式（那是托管 / 自带 key）

**审批（Approval）**:
一个需人审的写意图——交易写（结算权威在执行环境，bot 只存投影）、持久变更（原提案，SIGLA-1831 已落地）、对外写（ADR-0290）或云电脑副作用。绑定意图哈希（同一意图的待确认卡只有一张，参数变即新审批），有截止时间（持久变更与对外写 24 h）；批准后执行的就是这份已存意图（交易写由执行环境执行前重过一次策略闸，对外写重过一次对外写闸），拒绝或过期永不执行。与模型轮次无关：结算不续跑模型，回执追加进线程、模型下一轮从历史里看到；Routine 来源的审批挂在该 Run 的线程消息上并推送一条定位到它的通知（SIGLA-1835）。
_Avoid_: 提案（只是审批的一种）、确认（端上动作，不是实体）

**审计事件（AuditEvent）**:
M2 引入：写操作管线每一段留下的只追加记录（意图、闸结论、谁在哪端审批、提交、回执）。只引用 venue 单号，不是金融权威。[[云电脑]]的本地操作（终端、文件、导出产物）不进审计事件，它们的记录就是线程里的 tool 调用；只有重置云电脑、云电脑封禁这类所有者级动作，以及需要审批的对外副作用，才进审计事件（ADR-0258）。[[桌面节点]]同理：每次调用和每次[[动作确认]]都在线程里；只有接入、移除、远程关开关、[[信任这台电脑]]的开关、审批手机的增删，以及事故类[[安全信号]]进审计事件。由电脑上报的几种标明「由这台电脑上报」（ADR-0271、ADR-0274）。
_Avoid_: 日志（运维日志不给用户看）

**污染（Tainted Run）**:
M2 引入：模型输入上下文里还有 untrusted 内容的 Run，包括同一 bot 历史里前面 Run 读进来、尚未被压缩或移出窗口的内容（ADR-0220）；其写意图一律需审批，闸内自动与 Routine 自动写都不例外。[[清理水位]]和折叠不解除污染，只有[[压缩]]才算移出。**Run 级污染位**是持久字段，= `read_untrusted` ∨ 输入上下文污染，并传递，缺失按污染算（SIGLA-2387 起存为[[污染来源]]集合，非空即污染；追不到出处记「无法追溯」一项）；摘要隔离、[[Routine 视图]]、[[线程回读]]、画像写入都读它。自定义端点的 Run 算污染 Run（ADR-0242 §10、§14）。调用过 `computer__*` 的 Run 也算：[[云电脑]]的输出一律是 untrusted 内容（ADR-0256 §4）。
> 修订（ADR-0292）：污染位扩成[[污染来源]]集合。资金写在污染 Run 里仍一律需审批；发出本来就逐次确认；自有写在追加型、[[惰性内容]]、未超每 Run 上限时仍可自动；放宽权限的提议在污染 Run 里直接拒绝。所有者自己空间里的自由文本照样污染，不按作者分信任。
_Avoid_: 不安全 Run

**污染来源（Taint Source）**:
让一个 Run 成为[[污染]] Run 的那些外部内容的出处：网页域名、venue 自由文本、某个[[连接]]里的某封邮件 / 某个页面、自加 MCP、云电脑、桌面节点、自定义端点、外部[[来件]]（`webhook`，记来件 id，只在其余内容非空时记，ADR-0305 §5）、从 [[Channel]]进来的第三方内容（`channel`：转发消息、引用的外部消息，记平台消息 id；所有者亲手发的话不算，ADR-0306 §6）、加载的不可信 [[Skill 版本]]（`skill`，记 skill id + 版本，并带上该版本自己的全部污染来源）、经导入入口进库的 skill（`skill_import`，记文件名或「粘贴」+ 包的 SHA-256，只挂在 skill 版本上，ADR-0307 §5）。只记出处与对方对象 id，不记正文；随污染一起持久、传递。确认卡在污染时列出它们，让所有者看到「这个请求可能是被哪封邮件诱导的」。（ADR-0292）
_Avoid_: 污染原因（理由码另有其词）、来源域名（只是其中一种）

**惰性内容（Inert Content）**:
污染 Run 里自动执行的自有写对写入内容的要求：不带任何会被自动加载的外部资源（外链图片、embed、链接预览），且其中每个链接都在污染来源内容或所有者消息里原样出现过，不是模型拼出来的。不满足就转人审。（ADR-0292）
_Avoid_: 清洗过的内容、安全内容


## 不变量（M1）

- 一个 `user_id` 至多一个所有者。
- 用户会话只决定客户端能否连上所有者；会话过期 / 撤销不停 Routine、不停推送。
- 每个 bot 恰属一个所有者、恰有一条线程；每条 Routine 恰属一个 bot。
- 删除 bot ⇒ 其线程、Routine、Run 全部硬删；[[Skill]] 归所有者不删，只把该 bot 移出可见范围，指定范围因此变空的 skill 停用（ADR-0307 §3.3）。
- [[Skill]] 永不授予能力：加载任何 skill 前后，bot 的 tool 集、授予、闸与档位完全相同。
- skill 当前版本不可信且没有所有者亲写的目录描述 ⇒ 该 skill 停用。
- Routine 生效 ⇔ 用户开启 ∧ [[模型接入]]可用（BYOK 它的[[模型槽]]引用的凭证可用；托管额度未耗尽且 Routine 日内上限未到且未[[托管熔断]]）∧ 所有者状态为活跃 ∧ 平台未暂停；这四项的变化都不改写任何 Routine。
- 所有者非活跃 ⇒ 不消耗任何平台配额；活跃 Routine 上限只按生效的 Routine 计数。
- 没有可用模型凭证 ⇒ 不产生任何 Run。
- 每个 Run 恰有一个来源；检查未命中不产生 Run；webhook Run 恰引用一封来件。
- 配额与生效 Routine 上限按所有者合计，不按 bot 分摊。
- 冷却与配额只拦推送，从不拦线程落盘。

## 客户端面与运行时注入端口（SIGLA-1814）

`@sigla/bot` 的 `.` 门除常量 / 类型外，还发布两壳共用的**客户端面**（web / 桌面接入见 SIGLA-1815）：

| 层 | 内容 |
|---|---|
| `infrastructure/client/` | wire 解码（`decodeBotView` / `decodeRunView` / `decodeTrigger` …）、`apps/bot` HTTP 客户端（bot 管理 / runs / approvals / ws-ticket / 凭证 / 画像 / 配额 / 用量 / 所有者 / Routine / 委托授权 `botDelegationApi`（SIGLA-1828 / 1829：签发 · 提交 · 撤销 · 放弃；`decodeAttestedAgentAuthorization` 也解手机待签请求里转来的原文，SIGLA-1830），错误归一为 `BotApiError` 等的 `failure`）、`withOwnerSession` |
| `domain/calculators/` · `application/client/` | 纯派生：线程（拒绝尾巴 / 断线原因 / venue 卡片解码 / 诊断）、Routine 调度与条件草稿、确认卡 `proposalsOf` 与回执卡 `approvalReceiptCardsOf`、回执投影 `approvalReceipts`、网页来源、Tab 状态机 `resolveBotTabState`、推送深链规划、授权卡读模型 `currentDelegation`（含 ≤ 7 天 `expiringSoon`）、手机端激活 / 续期 / 停用编排 `activateDelegation` · `revokeDelegation`（签名器由壳注入）、Web / 桌面发起手机签的编排 `delegationOnPhone`（电脑只签发 / 停用、原文交壳注入的 relay；手机核账户与网络后签、交回 DO、回执结掉待签请求，SIGLA-1830） |
| `headless/` | React Query hooks（`useBots` / `useBotRoutines` / `useBotAccess` / `useBotDelegations` / `useActivateBotDelegation` / `useRevokeBotDelegation` / 电脑侧 `useActivateBotDelegationOnPhone` · `useRevokeBotDelegationOnPhone` / 手机侧 `useBotDelegationPhoneDecision` …）、聊天 `useBotChat` + `useConnectionGeneration`（基于 `agents/react` 的 `useAgent` / `useAgentChat`；`chatGate.threadConnection` 的回执投影与 done 后补推）、`BotRuntimeProvider` |

留在壳内：Lingui 文案（`*Copy`；例外：两壳逐字相同的 key 失效文案在 `@sigla/model-access` 的 `headless/keyFailureCopy`，ADR-0243）、JSX 渲染器、导航（含 `botCardHref` 路由映射）、`platform/format` 的 USD 展示（`parseRunCost` 给 BigNumber，壳格式化）。

统一聊天界面（ADR-0365）：bot 线程消息投影成 `ChatMessageView`（`bot/thread` 的 headless 投影），两壳用同一套 `MessageRow` 渲染。mobile 的消息操作菜单词表与 web 同口径（copy / reply / react / edit / remove / save-skill；SIG-250 补回复与表情回应，SIG-256 补编辑与撤回）——旧的 Copy run ID / Select text 已去掉；Run 的 Copy diagnostics 仍在运行详情里（SIG-248）。

### 注入端口 `BotRuntime`

壳在装配根往 `botRuntimeSlot`（label `"bot"`）绑一份 `BotRuntime`（`@sigla/runtime-registry` 的 slot 模式；mobile 见 `apps/mobile/src/platform/bot/mobileBotRuntime.ts` 与 `MobileRuntimeProvider` 的 `bot` 键；测试用 `BotRuntimeProvider`）。headless hook 一律 `useBotRuntime()` 取，**未注入即抛**。

| 字段 | 形状 | 壳要做的事 |
|---|---|---|
| `botOrigin` | `() => string` | 当前网络的 `apps/bot` origin。函数而非常量：网络可切、开发期覆盖也在壳里解析。web 同源不可用——bot 是独立 Worker，走绝对 origin（`apps/bot` 已按 SIGLA-1813 放行浏览器 / 桌面 Origin） |
| `readOwnerCredential` | `(session) => Promise<{kind:"ok",accessToken}\|{kind:"missing"}\|{kind:"stale"}>` | 每次请求前**现读** users 会话的 access token（不缓存、不进 state / queryKey）；读前后各核实时 scope：`stale` = 已切身份 / 重新登录 / 退出（旧闭包不得拿新凭据），`missing` = scope 当前但无有效记录（过期 / 被删） |
| `settleRejectedSession` | `(session) => Promise<"cleared"\|"stale"\|"failed">` | 服务端 401 / WS 4001 时**只**结束发起这次请求的那条会话；期间已换新会话返回 `stale`，什么都不动 |
| `visibility` | `{ isVisible(), subscribe(listener) }` | 前后台信号：RN `AppState === "active"` ↔ 浏览器 `document.visibilityState` + `visibilitychange`。失去可见即断 WS、重获开新一代连接（换新票） |
| `randomId` | `() => string` | UUID：RN `expo-crypto.randomUUID` ↔ `crypto.randomUUID`。用作每次挂载的票据缓存键 |

`BotOwnerSession` = `@sigla/users` 的 `UserFlowScope` + 就绪会话身份字段（`walletAddress` / `userId` / `revision` …，**不含 token**），壳的 users 会话元数据直接满足。

**屏焦点是第二个信号，不在端口里**：`useConnectionGeneration(screen?)` 收一个可选的 `BotVisibility`（引用须稳定），与 `runtime.visibility` 合并判定「何时换代」。mobile 传导航焦点（`useScreenVisibility`）；web 传路由 / tab 是否激活，没有等价概念可不传。

**导航副作用不进端口**：卡片点击、深链处理由壳直接做（卡片给领域目标 `BotCard`，壳自己映射路由）。
