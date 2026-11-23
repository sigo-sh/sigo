# Context Map — Sigla

本仓库是多 bounded-context 的。本文是**词汇表的目录页**：列出有哪些 context、各自的语言住在哪、它们之间怎么说话。

- 架构现状（目录 codemap / 铁律 / 依赖方向 / 非目标）→ [`ARCHITECTURE.md`](./ARCHITECTURE.md)
- 决策论证（为什么这么切）→ [`docs/adr/`](./docs/adr/)，核心 [0007](./docs/adr/0007-bounded-context-per-package-vertical-slice.md) / [0009](./docs/adr/0009-downstream-client-tactical-ddd.md) / [0102](./docs/adr/0102-directory-four-buckets-and-slicing-constitution.md)
- 仓库级术语（品牌 / 身份）→ [`CONTEXT.md`](./CONTEXT.md)

> 🔒 本文只放**语言与关系**。目录布局、分层规则、实现手法、迁移进度都不属于这里——它们各有归宿，见上面三条。

## Contexts

每个 context 一个 `@sigla/*` 包，业务术语住在各自的 `CONTEXT.md`。

- [account](./contexts/account/CONTEXT.md) — 上游 Supplier：Master/Agent Wallet、账户来源（mobile `AccountSource` 二元 + 能力谓词；ADR-0182）、Builder Fee 授权、Enable Trading 状态机。向所有交易 context 发布 `TradingSigner` 契约
- [users](./contexts/users/CONTEXT.md) — Mobile 非金融用户身份：钱包证明登录、稳定 user_id、公开资料、用户名与隐私偏好；旧关注实现待 SIGLA-1927 迁出。apps/server 经 /server 门消费（ADR-0189）。
- [social](./contexts/social/CONTEXT.md) — 社交图、群组、频道消息、活动通知、举报与治理审计（ADR-0235）。
- [trade-execution](./contexts/trade-execution/CONTEXT.md) — 交易执行环境（ADR-0320）：委托授权、交易策略与 kill switch、策略闸、执行账本、Routine 交易授权。bot / strategy 只能向它提交写意图；放宽类设置只住这里。跑在独立 Worker `apps/execution`（SIG-88），委托 key 只在那里
- [execution-target](./contexts/execution-target/CONTEXT.md) — 执行端（ADR-0261 / ADR-0327）：云电脑（独立 DO `BotComputer`）与桌面节点——领域、tool 包、桌面审批签名验证、沙箱档位与 `xt_` 自有表。不签名、不动资金，输出恒 untrusted；自 SIG-140 从 bot 搬出
- [skills](./contexts/skills/CONTEXT.md) — Skill（ADR-0307 / ADR-0327 §1）：内容与不可变版本、官方 skill、导入导出、信任与级联撤销、`read_skill` / `save_skill` tool 包、库管理 hook 与自有表（`skill_` 前缀）；Run / 审批 / 污染账本留 bot
- [connectors](./contexts/connectors/CONTEXT.md) — 连接与外部服务 Connector（ADR-0288 / 0290 / 0293 / 0295 / ADR-0327 §1）：连接 / 授予 / 授权草稿、Gmail · Calendar · Drive · Notion · Telegram connector 与自加 MCP、`external_write` 执行与审批种类声明、connector 留存、连接管理 hook 与自有表（`conn_` 前缀）；审批 / 审计 / Run 留 bot
- [routines](./contexts/routines/CONTEXT.md) — Routine（ADR-0327 §1）：定时 / 条件 / webhook 触发器、条件检查节拍、webhook 入件与令牌、生效式、Routine 视图输入、`propose_routine*` / `list_routines` tool 包、Routine 管理 hook 与自有表（`routine_` 前缀）；Run / 审批 / 线程 / 模板留 bot，交易授权在执行环境
- [model-access](./contexts/model-access/CONTEXT.md) — 模型接入（ADR-0327 §1）：托管模型（用途路由 / 不训练路由 / 熔断判定）与自带 key（凭证信封 / 模型槽 / provider 目录与白名单）、模型错误分类、provider 客户端与自有表（`model_` 前缀）；平台额度留 bot
- [notifications](./contexts/notifications/CONTEXT.md) — 推送域 Supplier：推送意图 / 种类 / 车道、设备与订阅、投递状态机、fills 窗口、锁屏文案（ADR-0330 §1）。生产方只经 `/contract` 组意图
- [billing](./contexts/billing/CONTEXT.md) — 订阅与计费：档位、权益、付费订阅、营收账本、加密预付与通道事件（ADR-0236）。Sigla 自己的营收账本，不是金融状态权威。
- [wallet](./contexts/wallet/CONTEXT.md) — mobile 本地钱包：本地钱包聚合、密钥金库 port、备份状态（资金入口硬门）、签名策略档、设备安全门。account 的上游 Supplier，不知道 HL 与 agent 语义（ADR-0177）
- [perps](./contexts/perps/CONTEXT.md) — 永续交易：下单 / 持仓 / 杠杆 / 保证金 / 资金费率。cross-margin 健康度归此
- [spot](./contexts/spot/CONTEXT.md) — 现货交易。与 perps 并列，自带独立市场实体，精度规则不复用
- [lending](./contexts/lending/CONTEXT.md) — HL Borrow/Lend 的 reserve、账户 supply/borrow、APY/LTV/health
- [vaults](./contexts/vaults/CONTEXT.md) — 把 USDC 资本委托给交易策略
- [staking](./contexts/staking/CONTEXT.md) — 把 HYPE 委托给验证人做网络安全（DPoS）。与 vaults 语言 disjoint
- [funds](./contexts/funds/CONTEXT.md) — 出入金：Universal Deposit/Withdraw Flow。非典型 context，领域在编排外部基建
- [outcome](./contexts/outcome/CONTEXT.md) — HL HIP-4 结果市场：全额抵押、`settleFraction` 结算、无杠杆无清算
- [prediction](./contexts/prediction/CONTEXT.md) — Polymarket 预测市场。**唯一非-HL 交易 context**，判官 [docs.polymarket.com](https://docs.polymarket.com)
- [portfolio](./contexts/portfolio/CONTEXT.md) — 总览。**不是对等 context**，是纯读投影 / Conformist 视图
- [leaderboard](./contexts/leaderboard/CONTEXT.md) — HL 全局交易者表现的只读投影
- [referrals](./contexts/referrals/CONTEXT.md) — HL 推荐返佣：推荐码状态机、累计返佣与 Referrals/Legacy Reward History 表的只读投影（ADR-0172）
- [strategy](./contexts/strategy/CONTEXT.md) — 策略脚本：所有者名下的自动交易脚本、不可变版本、运行配置、回测与模拟 / 实盘部署，以及只服务它们的行情归档。运行时不调用模型（与 Bot 的 Routine 以此分界，ADR-0224）；部署单元是独立 Worker `apps/strategy`（ADR-0227）
- [bot](./contexts/bot/CONTEXT.md) — Sigla Bot：所有者名下多个 AI 队友的线程、Run、Routine（定时 / 条件触发）、推送，以及所有者级模型接入（托管默认 / 自带 key，ADR-0239、ADR-0241）/ 画像 / 配额。能下单（委托 key + 策略闸）；web、桌面、mobile 三端都装配

技术核 [`packages/shared-kernel`](./packages/shared-kernel/CONTEXT.md) 不是业务 context——它是无状态的跨 context 基座（Money/BigNumber、NetworkConfig、HL SDK ACL、协议 VO）；只被交易面消费的机制（下单票 / chase / TWAP / 滑点）归 `packages/trading-kernel`（ADR-0113、ADR-0323）。同理 [`packages/conversation-store`](./packages/conversation-store/CONTEXT.md) 是 bot 与 social 共用的会话 store（协议 / 状态机 / 注册表 / `ConversationSummary` 契约，无领域不变量，ADR-0237）。[`packages/chat-kernel`](./packages/chat-kernel/CONTEXT.md) 是三种会话共用的统一消息视图（`ChatMessageView` / `RichText` / entity / 操作词表 / `ChatThreadModel`，无领域不变量，ADR-0365）：bot 与 social 各自投影，两壳统一界面只认它。

## bot 分层（ADR-0327 / ADR-0363）

bot 拆成核心 `@sigla/bot`、5 个能力 context、3 个 packages；`apps/bot` 是唯一组合根（注册全部 tool 包、实现跨 context 端口、组合迁移集）。依赖方向由 `pnpm arch:agent-layering` 机检（`arch:audit` 内），违反即红。

| 单元 | 允许依赖（`@sigla/shared-kernel` 恒可依赖） |
|---|---|
| `packages/approval-protocol` · `packages/do-sqlite` | 无 |
| `packages/agent-tooling` | approval-protocol |
| `packages/agent-harness` | agent-tooling、approval-protocol |
| `contexts/model-access` · `skills` · `routines` | agent-tooling、do-sqlite、runtime-registry、users |
| `contexts/connectors` · `execution-target` | 同上 + approval-protocol |
| `contexts/bot`（核心） | agent-tooling、agent-harness、approval-protocol、do-sqlite、users、conversation-store、chat-kernel、durable-work、notifications、observability、runtime-registry |
| `contexts/trade-execution` · `strategy` | 不得依赖 bot 核心 / 五个能力 context / agent-harness |

三条推论：能力 context 互不依赖也不依赖核心（要的事实声明成本 context 的端口，由 `apps/bot` 实现）；核心不含其他能力的 tool 定义；任何非 trade-execution 的 bot 单元不依赖交易 context。核心 → 能力的存量导入已清零（SIG-234），闸严格零豁免；下面「bot → X」= `apps/bot`（组合根）与两壳对能力 context 的消费，核心只在测试里引能力包（devDependencies）。

## Relationships

- **social → users** — Conformist，只经 users 的 /server 门取 PublicUserCard，禁止 USER_DB SQL。
- **social ⊥ bot** — 消息与 Bot 线程各自拥有，Bot 产出通过卡片分享；二者只经 `packages/conversation-store` 的契约相遇（连接器 / 副本端口 / `ConversationSummary` 各自实现，壳的 `useConversationList()` 合并排序，ADR-0237），以及各自投影到 `packages/chat-kernel` 的统一消息视图（ADR-0365）。
- **billing → users** — 只引 `user_id`；加密付款人取 `users.wallet_address` 经 users 的 /server 门，禁止 USER_DB SQL。
- **billing → bot / strategy / social** — Customer-Supplier（billing 是 Supplier）。经 SessionRpc 下发档位与 `version`（契约是 users 门的 `SessionEntitlement`），执行方自己计数与拦截，不依赖 billing 包。
- **social → strategy** — 仅消费未来已发布快照的 Published Language（SIGLA-1928），不读私有 StrategyOwner DO。
- **account → 所有交易 context** — Customer-Supplier。下游只拿 `TradingSigner` 契约，签名细节（cloid / nonce / vaultAddress / builder 注入）由 account 独占，在类型层强制。
- **perps / spot / vaults / staking / outcome / lending → portfolio** — Conformist。portfolio 只消费各 context published 的账户切片读模型做 Σ 聚合；不反向依赖、不重解码 `webData2`、不重建别人的持仓。lending 供的是 Earn Interest 读模型（Portfolio Interest 视图，ADR-0165 §4）；staking 供的是 `StakingSummary`（staking 账户 HYPE 数量，Total Equity 的第四个分量，ADR-0170）。
  例外：HL `/info type:portfolio` 是 HL 自己预聚合的账户级历史，portfolio 可直接读。
- **wallet → account** — Customer-Supplier（wallet 是 Supplier）。account 经 `MasterSignerProvider` 消费 wallet 发布的确认档签名器，`AgentSource` 的 mobile 持久层注 wallet 的静默档 key；wallet 只发布中性的签名器与 key 句柄，「谁是 master、谁是 agent」的 HL 语义由 account 独占。wallet 不依赖任何 context（ADR-0177）。
- **funds → account** — 借 master wallet 签 `withdraw3`。
- **prediction → shared-kernel** — 只借 Money/BigNumber。借身份时 `prediction → account`（account 只提供中性 `SigningWallet`，Polymarket 的 L2 签名协议由 prediction 自持）。
- **prediction ⊥ outcome** — 两套预测产品并存，协议与结算互斥，各自独立 VO/entity，**禁互引**。
- **prediction ⊥ funds** — per-venue funding。funds 的「充值走统一 Modal」只辖 HL；两个 venue 的充值在领域上无共性。prediction 也不做 portfolio 的 Supplier，Polymarket 持仓 prediction-local。
- **portfolio ⊥ leaderboard** — 单账户历史 vs 全局排行，disjoint，禁互引。
- **referrals ⊥ account** — referral 只读面不借 account 判「能不能看」；写路径（SIGLA-1388）才需 master 钱包在场，与 staking 三个写 action 同构（user-signed EIP-712，不经 agent）。
- **perps / spot / portfolio → bot** — Conformist。bot 的 HL 读 tool / 检查（运行在 `apps/bot` Worker）只经 `@sigla/perps/server` · `@sigla/spot/server` · `@sigla/portfolio/server` 三道 `/server` 门读 published 能力（SIGLA-1651 开门），不重写行情 / 账户逻辑、不存 HL 金融状态为权威（ADR-0083）；HL 读 tool 清单（spec §6.1）之外不再加门。M1 bot 不签名，不消费 `TradingSigner`。
- **strategy → shared-kernel** — 只借 HL 价格 / 数量取整与 builder fee 费率（`@sigla/shared-kernel/server`）；行情归档归 strategy 自有、只服务回测与部署，不是全局 market store（spec §6）。M2 实盘时 strategy 经 Bot 写管线下单（ADR-0231 待办），不消费 `TradingSigner`。
- **perps → strategy** — Conformist。回测的强平判断只经 `@sigla/perps/server` 借保证金分档、维持保证金与强平价公式（与 App 同一份，SIGLA-1874），不重写；不读 perps 的 HL 读 repository（行情只读自有归档）。
- **bot → trade-execution** — Customer-Supplier，单向（trade-execution 是 Supplier）。运行时经 `EXECUTION` service binding（`TradeExecutionPort`）提交写意图，只申报污染 / 入口 / 模型来源这类收紧类 claims；交易审批的结算权威在 trade-execution，bot 消费 Queue `EXECUTION_EVENTS` 维护投影。代码只经 `.` / `/server` 取契约类型与 HL 读 tool 包；trade-execution 不 import bot（ADR-0320 §2 / §4 / §5，SIG-88）。
- **bot → execution-target** — Customer-Supplier，单向（execution-target 是 Supplier）。bot 经 `.` / `/shell` / `/server` 取云电脑与桌面节点的卡片 / 视图类型、tool 包、事实扩展、仓储与迁移集；execution-target 不 import bot，要核心的事实（额度、审批投影、线程）一律经注入的依赖 / 端口（ADR-0327 规则一）。
- **bot → skills** — Customer-Supplier，单向（skills 是 Supplier）。bot 经 `/shell`（纯函数 / schema）/ `/server`（用例、仓储、迁移集、tool 包）取 skill 值与服务；skills 不 import bot，它要的宿主事实（Bot 名单、审计落点、Run 加载记录、Run / 审批读口）经 `SkillHostPort` 等端口（`apps/bot` 的 `OwnerStores` 实现并注入）。
- **bot → connectors** — Customer-Supplier，单向（connectors 是 Supplier）。bot 经 `/shell`（纯函数 / wire 解码 / 读数类型）/ `/server`（清单、用例、仓储、迁移集、事实扩展与审批种类声明）取 connector 值与服务；connectors 不 import bot，它要的宿主事实（Bot 名单、审计落点、审批读面与建卡 / 放行、给模型的即时输出）经 `ConnectorBotDirectoryPort` / `ConnectorAuditPort` / `ExternalWriteApprovalPort` 等端口（`apps/bot` 实现并注入）。`execution-target → connectors`（连接代理）与 `routines → connectors`（邮件 / 日程读数）后续经端口。
- **bot → routines** — Customer-Supplier，单向（routines 是 Supplier）。bot 经 `/shell`（纯函数 / 词表 / 线上解码）/ `/server`（用例、仓储、迁移集、tool 包、端口类型）取 Routine 值与服务；routines 不 import bot，它要的宿主事实（Bot 名单、所有者状态、Run 记录、连接事实、市场读）声明成自己的端口（`RoutineHost` / `ConnectorConditionReader` / `MarketConditionReader`），由核心与 `apps/bot` 实现并注入；Routine 条件的市场读经端口、不依赖 perps / spot / portfolio（ADR-0327 规则三）。
- **bot → model-access** — Customer-Supplier，单向（model-access 是 Supplier）。bot 经 `.` / `/shell` / `/copy` / `/server` 取凭证 / 槽 / 目录类型与 hook、路由纯函数、仓储与迁移集、provider 客户端；model-access 不 import bot，它要的平台额度事实经 `HostedAllowancePort`（核心 `PlatformAllowanceService` 实现，`apps/bot` 注入）。
- **trade-execution → strategy** — Conformist。只依赖 `@sigla/strategy/server` 发布的实盘写请求 / 结果类型；strategy 的实盘写经 Worker 间 RPC 提交，不 import 本包（ADR-0320 §1）。
- **trade-execution → account** — 无代码依赖。委托授权由 master 在手机签（account / wallet 的签名契约），trade-execution 只持授权实体与 attestation 形状（`AGENT_AUTHORIZATION_DOMAIN`）。
- **bot / strategy / social / users / trade-execution → notifications** — Customer-Supplier（notifications 是 Supplier，Open Host Service + Published Language）。推送意图信封、各种类载荷 schema、种类 → 车道只由 notifications 的 `/contract` 发布，生产方只经它组意图，不自定义推送形状；notifications 不 import 任何生产方，推送文案要的会话预览 / 群名经 notifications 定义的端口、由 `apps/server` 壳用 social 的 `/server` 门适配（ADR-0330 §1）。
- **notifications → users** — Conformist，只经 users 的门取 locale / 用户卡，禁止 USER_DB SQL（ADR-0330 §1）。
- **所有 context → shared-kernel** — 单向。shared-kernel 不依赖任何 context。

**context 之间只经由上面这些关系通信**：published 读模型（Conformist）+ Supplier 契约。横向 internals 互引是架构错误；不存在内部 domain-event 总线（「事件」的本质是 WS 流）。
