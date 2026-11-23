# Trade Execution Context

交易执行环境（ADR-0320）：所有者名下一切「会动钱的写」的领域——委托授权、交易策略与 kill switch、策略闸、执行账本、Routine 交易授权、实盘部署名册。bot 与 strategy 只能向它提交写意图；放宽类设置只住这里，调用方只申报只会收紧结论的事实（ADR-0320 §2）。

## 现状（SIG-88 起）

按 [`docs/architecture/trade-execution-boundary.md`](../../docs/architecture/trade-execution-boundary.md)（SIG-78）分批迁。SIG-86 落 `domain/`；SIG-87 落 `application/`（写管线 venue 无关骨架、交易策略、委托授权用例）、`infrastructure/`（委托 key 托管 / attestation、自有表的仓储与迁移集）与 `venues/hl/`（HL 写管线、执行网关、读口、HL 读写 tool 包、HL 写协议与卡片形状）。SIG-88 拆进自己的 Worker `apps/execution`（`ExecutionOwner` DO，`TradeExecutionEnvironment` 是用例总装）：委托 key 只在那里，审批结算权威、写审计、来源 claims 快照随之落在本命名空间。

- 分层：`domain/` 只认 venue 无关的写意图形状；`application/write/core/WritePipeline.ts` 是 venue 无关的六段骨架，`venues/hl/write/core/HlWritePipeline.ts` 给 HL 钩子（单号派生、`gateHlWrite` 分派、日亏读 HL `portfolio`）并加 HL 读口与执行网关。
- 写意图端口（`application/port/TradeExecutionPort.ts`，ADR-0320 §2 D3）：`request`（`origin` 判别联合 user / routine / strategy_deployment，`claims` 只收收紧类事实）/ `readiness` / `approvals`（投影对账）/ `routineGrants`（Routine 交易授权现值，已花按执行账本现算）/ `revokeRoutineGrant`（bot 删 Routine / 改 webhook 时撤）。Routine 交易授权（SIG-91）住 `te_routine_trade_grants`：开与调高只在手机会话经 execution HTTP，`claims` 里没有预算字段。端口上没有执行 / 回读。
- 写管线内部端口（`application/write/core/writePorts.ts`）：`WriteOriginClaimsReader` 由 `storedClaimsReader` 读 `te_run_claims` 快照实现（批准 / 执行时用建卡那一刻、或同一 Run 最近一次报来的事实）；`VenueWriteApprovals` 由 `ExecutionApprovals`（`ApprovalLifecycle` + 本 context 的种类声明，资金写只认手机批准）满足；`WriteAuditLog` 由 `te_audit_events` 满足。
- 外发事件（`domain/value-objects/executionEvents.ts`）：`approval.changed` / `kill_switch.changed` / `delegation.expiring`，经 DO 事务 outbox 投 Queue `EXECUTION_EVENTS`。
- 存储：自有迁移集 `TRADE_EXECUTION_MIGRATIONS`（命名空间 `trade_execution`、表前缀 `te_`：委托 / 所有者 DEK / pending removal 巡检 / 交易策略 / 执行账本 / 审批 / 审计 / claims 快照 / 节拍标记），`ExecutionOwner` 独占这份库。执行账本与审批不挂 `bot_id` 外键（删 bot 不删账本）。Routine 预算已花按 `te_approvals.routine_id` 现算。
- 门：`.`（两壳：线上契约、HL 写协议与读卡形状、纯函数）/ `/server`（Worker 壳：`.` 的超集 + 用例类与 deps 类型、端口、仓储与迁移集、HL 适配器与 tool 包）/ `/testing`（HL 的 `/info` + `/exchange` 预录替身、写管线主缝的 `FakeHl`、手机签名替身、委托服务主缝夹具——要调用方给库，不带 node:sqlite）。
- 客户端（SIG-89）：两壳的委托 / 交易策略 / kill switch / 交易审批结算 hook 住 `.` 门（`headless/hooks`），经 `tradeExecutionRuntimeSlot` 注入 `executionOrigin()` 与所有者会话读取口，直连 `apps/execution`（web 构建期 `SIGLA_DEV_BACKEND` 成组注入 / 生产按网络常量，CSP `connect-src` 含 execution 域；mobile `siglaExecutionOrigin()`）。审批卡按 `ApprovalRef.authority` 选基址：venue 写的即时输出带 `authority: "execution"`，线程索引（bot 的 `approvalIndexOf`）记下，bot 的 `useAnswerApproval` 据此分派到 `useExecutionApprovalAnswer`，其余归 bot。`.` 门与 `/server` 共用的线上契约类型在 `contract.ts`（Worker 可达面不含 hook / runtime-registry）。
- 还在 bot 的：venue 写确认卡读模型（`*ApprovalModel` / `venueWriteCardBase`，依赖 bot 的线程投影原语 `proposalModel`，搬走要先把投影原语抽成独立包，另票）；交易审批的投影（`bot_approvals.authority = execution`，按 `approval.changed` 推进）；Routine 交易授权（SIG-91）。写管线主缝集成测仍在 bot（`contexts/bot/src/application/write/`）：它们测「bot 申报的来源事实 + 本包写管线 + `ExecutionApprovals`」这一组合。

## Ownership

拥有：委托授权实体与签发请求（`AGENT_AUTHORIZATION_DOMAIN`，与手机金库对拍）、交易策略与 kill switch（档位、闸维度、平台硬顶）、策略闸与 webhook 信号闸、Routine 交易授权与预算、当日用量、策略部署覆盖层、执行账本实体、venue 封闭集合、写意图来源标注。

不拥有：线程 / Run / Routine 本体 / 审批卡的 bot 侧投影 / 模型凭证（bot）、策略脚本与回测（strategy）、Master / Agent Wallet 与手机签名（account / wallet）、tool 协议原语（污染来源、untrusted 包装、connector 读外壳，`@sigla/agent-tooling`）、KEK 钥匙圈原语（`@sigla/shared-kernel/server`）。

## Language

**交易执行环境（Trade Execution Environment）**:
所有者的交易能力——委托 key、nonce 流、交易策略与 kill switch、策略闸、执行账本、交易审批、实盘部署名册、Routine 交易授权。每所有者一份，归 `contexts/trade-execution`、跑在 `apps/execution`；委托 key 只在那个 Worker 里。bot 与 strategy 只能向它提交写意图：放宽类设置只住它那里，调用方只申报污染、入口这类只会收紧结论的事实（ADR-0320 §2）。没有委托授权时它照样存在，写意图一律落「需授权」。
_Avoid_: 执行环境（旧称，与[[执行端]]只差一字）、把交易执行环境等同于所有者

**委托授权（Delegation）**:
M2 引入：所有者在某个 venue、某个网络上授予 bot 的代签权——一把服务端托管的委托 key，协议层结构上提不了现、转不出资产，有期限、可撤销。由 master 在手机上签发生效，销毁 key 即失效。一个[[交易执行环境]]可持多份，每个（venue, 网络）至多一份。没有原生委托的 venue 不存在委托授权，bot 对它只能造交易、由用户逐笔签。（ADR-0217）到期前 7 天推一次续期提醒；strategy 报过依赖它的实盘部署数（26 小时内、大于 0）时，提醒里注明这个数（SIGLA-2152）。
_Avoid_: Signer / 签名器（指 master 签名器，归 account）、钱包（委托 key 不持资产）、托管钱包、agent wallet（HL 专名，只在 HL 实例里用）

**写意图（WriteIntent）**:
M2 引入：写 tool 产出的结构化意图，按 venue 分类型，金融值为十进制字符串；是写操作管线唯一入口的输入。经济参数规范化后的哈希（意图哈希）是它的身份，参数一变即另一个意图。（ADR-0218）
_Avoid_: ToolIntent（旧名）、订单（意图未必执行）

**策略闸（Policy Gate）**:
M2 引入：对写意图按生效策略、当日用量与污染标记给出放行 / 需审批 / 拒绝之一，附理由。生效策略 = 所有者策略与 bot、Routine 覆盖逐维取最严。底线（kill switch、日亏上限、每日 / 每分钟 action 预算、venue 禁用动作）没有开关：日亏按账户近 24 h 盈亏（含手动交易）算、只拦开仓；action 预算按 bot 每次 L1 提交计（被拒也扣，扣的是 master 地址额度）。（SIGLA-1833）输入含本次 [[Run]] 的[[模型来源]]：不是 `preset` 一律需审批，无视闸内自动档与 Routine 的「允许自动下单」；模型上下文里还有[[自定义端点]] Run 的输出时同样处理（跨 Run 规则，ADR-0241 §5）。

**交易策略（Trading Policy）**:
所有者级的一份设置：档位 + 闸维度（单笔 / 当日累计 notional、日亏上限、每日 / 每分钟 action 预算、市场白名单、价格保护、杠杆上限）+ kill switch，名下 bot 共用。调松（切闸内自动、调高额度、扩白名单）与解除 kill switch 只在手机会话；收紧与拉下三端都可以。kill switch 拉下即拒全部新写意图（含已挂确认卡的批准），不碰链上已挂单。（SIGLA-1833）唯一例外是[[策略部署来源的写]]里的只减仓写（撤单、reduce-only 下单、仓位止盈止损 / 追踪止损），拉闸那一刻 Bot 通知 strategy 暂停全部实盘部署（SIGLA-2051）。
_Avoid_: 风控设置、自治设置（档位只是其中一维）
_Avoid_: 风控（泛指）、白名单（只是其中一维）、策略脚本（自动交易的脚本，归 strategy context，ADR-0224）

**Routine 自动下单（Routine Auto-trade）**:
Routine 来源的交易写只在四条件同时成立时由策略放行直接执行：该 venue 有 active 委托授权、所有者在闸内自动档、该 Routine 由用户显式打开「允许自动下单」并带预算、本 Run 没读过第三方文本（未[[污染]]）。缺一即转审批并推送。不再要求[[在场 skill]]钉住可信版本（`unpinned_skill` 已废，ADR-0370 修订 ADR-0218 §5 / ADR-0307 §6.4）；不可信 skill 仍经污染挡自动写。预算是该 Routine 自打开 / 改预算起自动执行的累计 notional 上限，用完即停自动写；人审批准的单不花它。（SIGLA-1835）webhook 触发的 Run 另需写意图与[[来件]]的[[信号字段]]一致——方向一致、标的一致、信号价偏离不超价格保护——由策略闸确定性判，且只限 HL；webhook Routine 的开关只在手机打开，触发器改成 webhook 即清掉（ADR-0305 §6）。
_Avoid_: 全自动 Routine、Routine 自治、策略脚本（运行时不调模型，部署照脚本执行，ADR-0224）

**审批档位（Approval Tier）**:
M2 引入：所有者对 venue 写的自治设置，只两档——每笔确认（默认）/ 闸内自动。没有「全自动」档。bot、Routine 只能更严。
_Avoid_: 全自动、自治等级

**执行账本（Execution Ledger）**:
M2 引入：所有者名下每一次写尝试的记录，以 venue 客户端单号为身份，经提交到结案或未决。未决的尝试永不重发，只回读核实。（ADR-0218，语义同 ADR-0215）
_Avoid_: 审计（账本管幂等，审计管留痕）

## Relationships

- **bot → trade-execution**：Customer-Supplier，单向。bot 经 `EXECUTION` service binding 提交写意图（`TradeExecutionPort`），消费 `EXECUTION_EVENTS` 维护交易审批投影；`/server` 门只取契约类型与 HL 读 tool 包。trade-execution 不 import bot。`ModelOrigin` / `RunEntry` / `SkillInContext` 这类调用方申报的 claims 字段类型在本 context 定义（`writeClaims.ts`），bot 侧有编译期对拍。
- **trade-execution → strategy**：Conformist。本 context 只依赖 `@sigla/strategy/server` 发布的实盘写请求 / 结果类型（`LiveWriteRequest` 等）；strategy 的实盘写运行时经 Worker 间 RPC 向执行环境提交，不 import 本包（ADR-0320 §1）。
- **account**：委托授权的签发由 master 在手机签（account / wallet），本 context 只持授权实体与 attestation 形状。
