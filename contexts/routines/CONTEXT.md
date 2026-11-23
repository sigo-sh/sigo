# Routines Context

Routine（ADR-0327 §1）：归属某个 bot 的例行工作——触发器（定时 / 条件 / webhook）+ 一段要 bot 去做的事 + 一个模型槽——以及条件检查节拍、webhook 入件、Routine 视图输入（有界窄视图的各段取舍与截断）、给模型的 `propose_routine*` / `list_routines` tool 包，与两壳的 Routine 管理 hook。拥有这些的领域、用例、自有表与客户端。**Run、审批、污染账本、线程、所有者状态、模板常量留核心 `@sigla/bot`；Routine 的交易授权与预算在交易执行环境**；本 context 经端口问宿主事实。

## 现状（SIG-144 起）

按 [ADR-0327](../../docs/adr/0327-bot-agent-layering-capability-contexts-and-composition-root.md)（SIG-136 逐文件清单，已随 SIG-148 删除）从 `@sigla/bot` 搬出，是 SIG-51 序列里继 `execution-target`、`model-access`、`skills`、`connectors` 之后的第五个能力 context。

- 分层：`domain/entities/`（Routine 实体）、`domain/calculators/`（排程 / 条件评估 / 检查节拍 / webhook 判定 / 生效式 / Routine 视图的纯函数）、`domain/value-objects/routine/`（触发器、条件、webhook 投递与信号、命中、协议与词表、宿主 / connector / skill 的事实形状）、`domain/tools/`（`propose_routine*` / `list_routines` 契约与 `ROUTINES_TOOL_PACK`）、`application/`（`RoutineService` / `ConditionCheckService` / `WebhookIntakeService` 与端口）、`infrastructure/`（仓储、`routine_` 迁移集、webhook 令牌密封、客户端 API 与线上解码）、`headless/`（Routine 管理 hook，经 `routinesRuntimeSlot` 取所有者会话）。
- 门：`.`（两壳：类型、hook、runtime slot）/ `/shell`（两壳与核心的非渲染代码：纯函数、词表、线上解码、HTTP API）/ `/server`（Worker 壳与核心服务端：`/shell` 的超集 + 用例、仓储、迁移集、tool 包、端口类型）/ `/testing`（webhook 测试夹具）。
- 存储：自有迁移集 `ROUTINES_MIGRATIONS`（命名空间 `routines`、表前缀 `routine_`：`routine_routines` / `routine_condition_states` / `routine_webhook_tokens` / `routine_webhook_deliveries` / `routine_webhook_dedupe` / `routine_webhook_daily_accepts` / `routine_webhook_day_notices`），物理上仍在所有者 DO（与线程 / Run 同事务写）。与核心的外键改应用层约束：删 bot 由核心调 `RoutineRepository.removeBot`，删 Routine 后 Run 上的 `routine_id` 置空由宿主端口 `detachRoutine` 做；webhook 来件「Run 还在不在」经宿主端口 `runExists` 判，不跨命名空间 JOIN。
- 端口（`application/ports.ts`，规则一 / 规则三）：`RoutineHost`（Bot 名单 / 所有者状态 / Run 记录；核心 `createRoutineHost` 实现）、`ConnectorConditionReader`（连接事实；核心 `createConnectorConditionReader` 实现，邮件 / 日程读数形状由 routines 的 `connectorFacts` 声明）、`MarketConditionReader`（K 线 / funding / 仓位强平距离 / 保证金率；核心 `createMarketConditionReader` 用 trade-execution 的 HL 读与 perps / portfolio 公式实现，routines 不依赖交易 context）、`RoutineTradeGrants`（Routine 交易授权现值与撤销，`apps/bot` 用执行环境 RPC 实现）、`RoutineAlarms` / `CheckTicks`（定时与节拍，`apps/bot` 用 Agents SDK Scheduler 实现）；派活被拒用 routines 自己的 `RunRejectedError`，`apps/bot` 把核心的拒绝桥接过来。本包不 import 核心 / connectors / skills / 交易 context。不再经端口读 skill 引用（ADR-0370：Routine 无 `skillRefs`）。
- 组合：`apps/bot` 的 `toolPacks.ts` 用 `insertRoutinesTools` 把本包的 tool 并回核心包原位（`propose_routine*` 紧跟画像退役、`list_routines` 紧跟连接授予提议），给模型的定义序与 `tool_search` 分组名逐字不变。模板实例化是跨 Bot / connectors / skills / routines 的编排，住核心 `TemplateInstantiationService`，Routine 那一半调 `RoutineService.instantiateTemplateRoutine`。
- 残余（后续票清）：核心的 `Run.hits` / `RunDelivery` / `proposalModel` 的 Routine 卡、`PushService`、`OwnerDatabase` 仍 import 本包（依赖方向闸收尾批改走端口）；两壳的 Routine 自动下单授权写口由壳用交易执行环境 hook 实现并传给 `useCreateRoutine` / `useUpdateRoutine`。

## Ownership

拥有：Routine 实体与触发器 / 条件 / webhook 的词表与校验、定时与条件检查的判定、webhook 入件用例与令牌、Routine 生效式、Routine 视图输入、`propose_routine*` / `list_routines`、`routine_` 表、Routine 管理 hook。

不拥有：Run / 审批 / 审计 / 污染账本的落盘、所有者状态与 Bot 名单、模板常量与实例化编排、Routine 的交易授权（执行环境）、连接与授予、skill 本体。

## Language

**Routine**:
归属某个 bot 的例行工作：一个[[触发器]] + 一段要 bot 去做的事 + 一个[[模型槽]]。用户只表达「开 / 关」；Routine 是否**生效** = 用户开着 ∧ 所有者的[[模型接入]]可用（托管：额度未耗尽、Routine 日内上限未到、未[[托管熔断]]；BYOK：它声明的[[模型槽]]引用的凭证可用）∧ [[所有者状态]]为活跃 ∧ 平台未暂停 ∧ 它的 connector 条件引用的[[连接]]对所属 bot 的[[连接授予]]不是「关」（ADR-0297），任一条件不满足期间自动不跑、恢复后自动生效，无需改写 Routine。每条 Routine 另有「允许使用云电脑」开关（默认关，确认卡上明示），开着才能用[[云电脑]]；它和「允许自动下单」可以同时开，但用了云电脑的那次触发下单转审批（ADR-0259）。每条 Routine 还可以绑定一台[[桌面节点]]（「允许使用你的电脑」，默认关，确认卡上明示），只用这一台；webhook 触发的 Routine 不能绑定，触发器改成 webhook 即解除绑定、改回不恢复（ADR-0305 §9）；那台电脑已[[信任这台电脑]]就直接做，否则每一步推到手机做[[动作确认]]；用了电脑的那次触发下单同样转审批（ADR-0267、ADR-0274）。webhook 触发的 Routine 同一时刻至多一个 Run，[[来件]]按到达顺序排队（ADR-0305 §7）。Routine **不**结构化引用 [[Skill]]：无 `skillRefs`、不钉版本；Run 与聊天同权挂 Skill 目录、可 `read_skill`、跟当前版；task 里点名 skill 只是提示，不是绑定（ADR-0370，修订 ADR-0307 §9）。「允许自动下单」默认关、须显式开（ADR-0218 §5 前四条；无在场 skill 钉版条件，ADR-0370）。
**与策略脚本的分界只看运行时是否调用模型**：Routine 每次触发都由模型临场判断；运行时只执行脚本、不调用模型的确定性交易规则是**策略脚本**，归所有者、不属于任何 bot，住 strategy context（[`contexts/strategy/CONTEXT.md`](../strategy/CONTEXT.md)，ADR-0224）。bot 接到「自动交易」类需求时按这条分流：规则写得死的落策略脚本，要看新闻 / 情绪等临场判断的落 Routine。bot 经核心包里的 strategy tool 读写策略脚本（ADR-0231）。
_Avoid_: cron job、定时任务（只是触发器的一种）、告警规则（告警是条件 Routine 的命中，不是另一种东西）、`paused` / `suspended` 存储态、策略 / 策略脚本（运行时不调模型的确定性规则，归 strategy context，ADR-0224）、把确定性交易规则建成 Routine

**触发器（Trigger）**:
Routine 何时被唤起，三种形态：**定时**（按时间表）、**条件**（按间隔做一次[[检查]]，命中才继续）与 **webhook**（外部方向这条 Routine 的[[Webhook 地址]]发来一封[[来件]]即唤起，没有检查与待命，ADR-0305）。同一 Routine 只有一个触发器；要「定时 + webhook」就建两条 Routine。webhook 是唯一的推型触发器，令牌不进触发器的规范形。connector 里发生的事（日程临近、收到邮件）不是触发器，而是条件触发器里的条件，靠检查拉取、不靠推送（ADR-0297）。
_Avoid_: schedule（SDK 词，只对应定时一种）、watcher、事件触发器（connector 事件是条件）

**Webhook 地址（Webhook URL）**:
某条 Routine 专属、可被外部系统（TradingView alert、自建脚本、n8n）调用的地址，在 hooks 专用主机名上，形如 `/v1/<令牌>`；令牌在路径里，持有即可唤起。**按需生成**：Routine 建好时没有地址，所有者在任一已登录端的 Routine 设置里生成，完整地址只在生成那一次展示，之后只显示掩码；重新生成即作废旧地址、无宽限期；撤销后回到没有地址的状态；触发器改离 webhook 或删 Routine 即作废。地址永不进入对话：bot 建 Routine 不签发地址，用户粘进聊天的地址入库前即被隐藏。（ADR-0305 §2、§3、§10）
_Avoid_: endpoint（实现词）、回调地址（那是出站）

**Webhook 令牌（Webhook Token）**:
Webhook 地址里那段持有即可唤起这条 Routine 的秘密，v1 唯一的入站凭据，不验来源签名。平台只存哈希，只在生成那一次展示；找回 = 重新生成。（ADR-0305 §3）
_Avoid_: API key、签名密钥、查看令牌（不存在这个操作）

**来件（Webhook Delivery）**:
一次打到[[Webhook 地址]]的入站请求及其载荷。来件 = [[信号字段]] + 其余内容；其余内容是 untrusted 内容，非空即让 Run [[污染]]，校验不过的字段降为其余内容照跑、不拒收。来件永远不算所有者批准，只作为外部数据块进 Run，不渲染成用户发言。每封来件有一个结局（已接受 / 排队中 / 重复 / 过期 / 不生效 / 过大 / 令牌失效 / 繁忙 / 超出日量）；被接受的来件恰对应一个来源为 `routine` 的 Run，重投返回同一个 Run，排队超过 5 分钟的丢弃、记为过期。被拒的也留记录，供设置页投递记录排查，不进模型上下文。（ADR-0305 §2、§4、§5、§11）
_Avoid_: 投递（「推送」专用）、事件、命中（专指检查判定成立）、请求 / request（实现词）

**信号字段（Signal Fields）**:
来件里平台固定的那组结构化字段：去重键 `id`、时间 `time`、标的 `ticker`、方向 `action`（buy / sell / close）、价格 `price`、数量 `size`（无单位，只给模型参考）、周期 `interval`，外加至多 16 个附加数值。只含枚举、十进制和白名单短标识，地位同条件命中，不让 Run 污染；不开放用户自定义。（ADR-0305 §4）
_Avoid_: schema、模板字段、自定义字段

**检查（Check）**:
条件触发器的一次确定性判定，只读数据、不调模型；未命中即结束，不产生 Run、不落线程。检查永远不唤醒[[云电脑]]（ADR-0259 §5）。connector 条件的读取也在检查里做，同一拍里同一[[连接]]只读一次（ADR-0297）。所有者每个间隔档（5 / 15 / 30 / 60 min）一个**检查节拍**，起点按 `user_id` 错开、错过即跳过；同一拍里该档的条件 Routine 共用一次读取。检查失败（限流 / 上游）不产生 Run，只记 Routine 的失败原因与连续失败次数、按间隔指数退避，连续 3 次起线程提示一次「检查暂时不可用」（不推送），恢复即消失。
_Avoid_: 巡检（产品词，指整条风控巡检 Routine）、LLM 判断

**条件（Condition）**:
条件触发器里的一项结构化判定：种类（M1 封闭集合：价格穿越 / 强平距离 / 保证金率 / funding 费率 / 仓位异动；connector 条件：日程临近 / 收到邮件，ADR-0297）+ 参数，数值存十进制字符串。connector 条件引用一个[[连接]]，参数只用结构化字段与短标识（时间、发件地址、DKIM 结果），不收标题 / 主题关键词；命中交给 Run 的也只有这些字段，所以命中本身不让 Run [[污染]]。收到邮件必须带发件人白名单。一个条件触发器带 1~5 个条件，任一成立即命中；库里不存自由文本条件，对话产生的条件须经用户确认才落库（SIGLA-1644）。策略脚本里的「条件」（`contexts/strategy`）与此同义，区别只在成立之后：那边交给规则直接执行动作，不叫醒模型。
_Avoid_: 规则 / rule、告警规则、表达式、自然语言条件

**待命（Armed）**:
条件的运行状态：待命中的条件成立才算命中，命中后退出待命；指标退回阈值另一侧并越过内置回差（各种类的 domain 常量：价格 1%、其余相对阈值 10%，用户不可调）才重新待命。故持续成立只命中一次，按穿越而非按状态触发。新建 / 编辑条件即回到待命，且首次检查只定**基线**（记下价格窗口起点与仓位快照、不算命中）——恢复 / 唤醒后同理；仓位异动是事件型，与上次快照比、每次变化都算，不需要回差。
_Avoid_: 启用（那是用户对 Routine 的开关）、去重、静默（那是[[冷却]]）

**命中（Hit）**:
一次检查判定成立；命中才发起一个来源为 `routine` 的 Run，由模型写解读，结果落线程。「告警」即条件 Routine 的命中。
_Avoid_: 触发（与[[触发器]]撞词）、事件

**冷却（Cooldown）**:
同一条 Routine 推送后的一段静默期（M1 为 1 小时）；冷却期内的命中照常产生 Run 落线程，只是**不推送**。冷却只管推送，不管运行。webhook Run 的结局推送里，动钱的（已执行 / 该动没动）不受冷却，其余照冷却（ADR-0305 §8）。
_Avoid_: 节流 / rate limit、去重

**推送（Push）**:
把线程里的一条 bot 产出通知到所有者的设备上；它是线程消息的一次投递，不是独立记录。webhook Run 在结束时推一条结局，中途转了审批就只推审批、不再推结局（ADR-0305 §8）。被冷却或配额拦下、或 bot 已[[静音通知]]的产出仍在线程里，只是没推送。
_Avoid_: 通知中心、inbox、告警（告警是命中，推送是投递）

**静音通知（Notifications muted）**:
单个 bot 的推送开关，默认不静音，用户随时可改（SIGLA-1679）。静音的 bot 照常运行，命中照常产生 Run 落线程，只是**不推送**；被静音拦下的命中不计每日推送配额、也不让 Routine 进[[冷却]]。只管该 bot 的命中推送，所有者级系统通知（凭证失效 / 休眠 / 硬删预告）不受影响。
_Avoid_: 免打扰、屏蔽、停用（那是[[所有者状态]]）
