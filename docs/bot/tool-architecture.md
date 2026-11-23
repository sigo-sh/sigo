# Sigla Bot Tool 架构

地图：[Sigla Bot Tool 架构：web3 通用 tool 层 spec 待决策清零](https://linear.app/forsigner/issue/SIGLA-1803)。每章由一张决策票结出；未结的章节只列问题。

## 1. 分层与命名

> 修订（[ADR-0288](../adr/0288-connector-manifest-native-or-mcp-runtime-in-owner-do.md)，Connector 协议与运行时；[SIGLA-2386](https://linear.app/forsigner/issue/SIGLA-2386) 已落）：`venue` 层改为 `connector` 层，venue 是 connector 的一种；MCP 只是 connector 的一种实现方式，全部 connector tool 在 `BotOwner` DO 内执行。

决策：[ADR-0216](../adr/0216-bot-tool-layers-and-venue-namespaces.md)（[Tool 分层模型](https://linear.app/forsigner/issue/SIGLA-1806)）。

- 四层 `core | account | connector | execution`：**核心**（不碰 venue 账户：检索 / 画像 / Routine / 提醒 / 线程回读 `thread_search` / `tool_search` / `propose_*`）· **账户**（跨 venue 只读汇总）· **connector**（`<connectorId>__*`，外部服务的读写都在这；HL = 官方目录 venue connector `hl`）· **执行端**（`execution`：云电脑 `computer__*` 与桌面节点 `desktop__*`，见 §7；ADR-0261 §1）。
- 无跨 venue 通用写原语，无 umbrella tool。
- 命名 `<connectorId>__<verb>_<noun>`（装配期断言）；所有者自加 MCP 为 `mcp_<slug>__<tool>`（ADR-0288 §4）；核心层与账户层无前缀。
- 每个 tool 在事实表声明 `layer` / `connector`（connector 层必填，= 所属清单 id）。
- 执行端层永不签名，意图回 Worker 走 venue 写 tool。

## 2. 签名与托管

决策：[ADR-0217](../adr/0217-bot-venue-delegation-custody-model.md)（[签名与托管模型](https://linear.app/forsigner/issue/SIGLA-1807)）。HL 实例细节见 ADR-0188 §2.3 / §2.4。

- 只托管协议层提不了现、转不出资产的委托 key；永不托管 master 私钥或全权 key。
- 无原生委托的 venue（Uniswap / pump.fun，查实无委托的 predict.fun）：bot 只造交易，每笔手机主钱包签；其 Routine 不能自动写。
- 委托授权（Delegation）venue 无关：`ownerId / venue / network / 被代理账户 / 委托 key 地址 / 协议 scope / validUntil / 状态`，状态机 `requested → submitted → active → revoking → revoked | expired`。
- 签名不抽象：venue 执行适配器在 Worker 内用该 venue context `/server` 门的签名器；tool 拿不到 key 与签名器，签名只在写管线执行阶段。
- 存储：KEK / attestation key 在 Secrets Store；每所有者一 DEK、每（所有者, venue, 网络）一把委托 key，密文在所有者 DO SQLite。
- 建立只由 master 在手机签（Web / 桌面走手机待签请求）；范围 = 协议给的，细化归策略闸；期限 min(协议上限, 90 天) 滚动；续签换 key；撤销以销毁 key 为生效点；kill switch 不碰链。
- 云电脑不持任何 key / 会话 token。
- HL：一所有者一把 `sigla-bot`，占一个 named 槽（满额走 ADR-0208 顶替）；只代理 master，不代 subaccount / vault。

## 3. 写操作管线

决策：[ADR-0218](../adr/0218-bot-write-action-pipeline.md)（[写操作管线](https://linear.app/forsigner/issue/SIGLA-1808)）。

- 单入口六段：`WriteIntent` → 报价归一 `PricedIntent`（服务端现读行情，BigNumber；读不到即拒）→ 策略闸（纯函数，`allow / needs_approval / deny` + 理由码）→ 审批 → 执行（执行适配器 + 执行账本）→ `AuditEvent`。tool 只构造意图。
- `intentHash` = 规范化经济参数哈希；审批绑它，参数变即新意图。
- 两档：每笔确认（默认）/ 闸内自动；无「全自动」，宽额度靠调闸（只在手机）。档位归所有者，bot / Routine 覆盖只能更严。不可关底线：kill switch、日亏上限、action 预算、venue 禁用动作。`scheduleCancel` 心跳已移出底线（[SIGLA-1833](https://linear.app/forsigner/issue/SIGLA-1833) spike：HL 要求账户累计成交 $1,000,000 才能设，且到点撤账户**全部**挂单含手动单与 TP/SL，见 ADR-0218 2026-10-31 修订）。
- `Approval` 自建、与模型轮次解耦：kind `venue_write` / `persistent_change`（原 `propose_*`）/ `computer_effect`（留位）；tool 立即回 `awaiting_approval`；批准后执行已存意图，执行前用现价重跑闸；回执卡追加进线程，不自动续模型；拒绝 / 过期永不执行。
- 确认端：有委托授权的 venue 任一端应用内确认；无委托 venue 批准即生成手机待签请求；授权 / 调高闸 / 解除 kill switch 只在手机。
- 闸维度：核心（单笔 / 日累计 notional、日亏、日 / 分钟 action 预算、市场白名单、价格保护、kill switch）+ venue 声明（HL 杠杆、reduce-only、禁用动作）。生效策略逐维取最严。
- Routine 自动写四条件：venue 有 active 委托授权 ∧ 闸内自动档 ∧ Routine 显式开「允许自动下单」并带预算 ∧ Run 未污染；否则进 inbox + 推送。实现（[SIGLA-1835](https://linear.app/forsigner/issue/SIGLA-1835)）：
  - 缺一项各有理由码：`delegation_inactive` / `per_trade_confirmation` / `routine_not_opted_in`（或 `routine_budget_exhausted`）/ `tainted_context` / `custom_endpoint`（对话里有自定义端点的回复，ADR-0241 §5）。Routine 来源没 active 授权也照样按部署网络报价、建审批（用户开了授权再批）；聊天来源仍直接拒。
  - **inbox** = 该 Run 线程消息上的确认卡（任一端可答）+ 一条定位到它的推送（模板 `routine_approval`，原因 `needs_review` / `budget_exhausted` / `custom_endpoint`（端点优先于预算，SIGLA-1997）；锁屏不带币种 / 金额；计每日配额、尊重静音、不走 Routine 冷却；有效期 = 审批 deadline 30 min）。不另建跨 bot 的待办列表。
  - **Routine 预算**：用户在 Routine 设置面（两壳）显式打开并填总额（[$10, $10,000,000]）；模型提的 Routine 恒不开。只花策略放行（闸内自动执行）的单，口径同当日累计 notional（提交时报价、HL 拒的不计、未知按成交）；自开启 / 改预算那一刻重新起算；余额不够下一笔即停自动写、转人审并推送。所有者的闸照常生效，预算只会更严。开它三端都可以（档位切闸内自动本身只在手机）。
- 幂等：写 tool `recovery: "report"`；执行账本（DO SQLite，key = cloid，`pending → submitted → settled | unresolved`，语义同 ADR-0215）；重启按 cloid 回读，不重发；每（venue, 网络）串行签名队列。
- 污染降级：模型输入上下文里有 untrusted 包装内容（含历史里前面 Run 读进来的）⇒ 本 Run 写意图一律人审（ADR-0220 §4 修订）。
- 默认数值（[SIGLA-1833](https://linear.app/forsigner/issue/SIGLA-1833) 定稿，单一来源 `contexts/trade-execution/src/domain/entities/tradingPolicy.ts`）：

  | 维度 | 默认 | 平台上限（用户调不过） | 档位里的作用 |
  |---|---|---|---|
  | 档位 | 每笔确认 | — | 切闸内自动只在手机，先过风险确认 |
  | 单笔 notional | $100 | [$10, $1,000,000] | 闸内自动档越过转人审；每笔确认档只作卡上标注 |
  | 当日累计 notional（UTC 日，bot 已提交且未被拒的单） | $1,000 | [$10, $10,000,000] | 同上 |
  | 日亏上限（底线） | $200 | [$1, $10,000,000]，不可删 | 账户近 24 h 盈亏（HL `portfolio` day，含手动交易与未实现）≤ −上限即拒开仓，reduce-only 放行；读不到盈亏也拒开仓 |
  | 每日 action 预算（底线） | 100 | [1, 1000] | 按 bot 每次 L1 提交计（被拒也扣），UTC 日重置 |
  | 每分钟 action 上限（底线） | 10 | [1, 10] | 滚动 60 s |
  | 价格保护 | 5% | [0.5%, 20%] | 限价对 mark 不利偏离 / 批准时 mark 漂移超过即拒；市价单 = mark ± 3% IOC 恒在内 |
  | 杠杆上限 | 不设（HL 自身上限） | [1, 100] | 开仓时当前杠杆超过即拒 |
  | 市场白名单 | 不限 | ≤ 50 个 | 匹配 perp coin / spot 基础币或 `BASE/USDC` |
  | 审批 deadline | 聊天来源 5 min · Routine 来源 30 min · 持久变更 24 h | — | 过期不执行 |

  kill switch：拉下三端都能、即拒全部新写意图（含批准已挂的确认卡），不碰链上已挂单；解除只在手机。闸内自动档下污染上下文仍转人审；Routine 来源按四条件判（下条）。bot 级覆盖暂无入口：生效策略 = 所有者策略。

## 4. 统一读模型

决策：[ADR-0219](../adr/0219-bot-tool-output-venue-native-dto-shared-envelope.md)（[跨 venue 统一读模型](https://linear.app/forsigner/issue/SIGLA-1809)）。

- venue tool 出参用 venue 原生 DTO；不统一 `Position` / `Order` / `Fill` / `Quote` / `Market`。统一 `Market` 实体禁令不变，本层只是防腐 DTO。
- 数值：十进制字符串、人类单位（wei / lamports / 定点整数在防腐层换算，写入参同理）；价格 / 数量保留 venue 原生精度，`…Usd` 2 位，`…Pct` 4 位；字段带单位后缀，非 USD 数量配 `asset`；`null` = 读不到 / 不适用。
- 外壳 `{ asOf, connector, connection?, network, truncated?, cards }`（ADR-0288 §11 把 `venue` 泛化为 `connector`；`connection` 为所有者起的连接别名，多连接时才带，当前预留）；超限显式 `truncated: { shown, total }`。
- 第三方文本三级信任（[ADR-0220](../adr/0220-bot-venue-third-party-text-trust-tiers.md)，[venue 第三方文本是否污染 Run](https://linear.app/forsigner/issue/SIGLA-1819)）：(a) 数值 / 枚举 / ID / 地址可信；(b) 短标识（`name` / `symbol`）白名单清洗，不通过降 (c)；(c) 自由文本（`fullName`、题面、币描述、ERC-20 `name`）nonce 包装并污染。tool 在 schema 声明字段级别，外壳构建器统一执行；列表 / 概要默认不带 (c)，自由文本按需取，污染看实际输出。确认卡显示「读过第三方文本」，闸理由码 `tainted_context`。
- 标识用 venue 原生 ID（字段名照 venue），可原样回填同 venue 写 tool；无全局 instrument ID。
- 公共错误码 `unknown_instrument` / `invalid_input` / `connector_rate_limited` / `connector_unavailable` / `internal`（ADR-0288 §11 改名），connector 只能追加；`connection_unavailable` 随连接实现时加。
- `get_account_overview` 改名 `hl__get_account`；账户层 `get_portfolio` 是唯一跨 venue 形状：每（venue, network, 地址）一行 + `holdings[]`（`kind ∈ cash | margin_position | token | outcome`，公共核 `{ venue, kind, asset, amount, valueUsd, unrealizedPnlUsd? }` + `detailTool`）；读不到价格 `valueUsd = null`，稳定币不默认 1:1。是否进 MVP 归 §6。

## 5. 注册、发现与懒加载

> 修订（[ADR-0288](../adr/0288-connector-manifest-native-or-mcp-runtime-in-owner-do.md)，Connector 协议与运行时；[SIGLA-2386](https://linear.app/forsigner/issue/SIGLA-2386) 已落）：注册单位由 Tool 包改为 Connector 清单，核心 / 账户 / 执行端保持内置包；MCP 只是 connector 的一种实现方式，全部 connector tool 在 `BotOwner` DO 内执行。

决策：[ADR-0221](../adr/0221-bot-tool-packs-registry-and-deferred-loading.md)（[Tool 注册、发现与懒加载](https://linear.app/forsigner/issue/SIGLA-1810)）。

- 注册单位两种（ADR-0288 §2）：connector 层是 **Connector 清单** `{ id, kind: venue | service | mcp, source: catalog | owner, implementation: native | mcp, auth: none | oauth2 | api_key | delegation, egress, tools, cardKinds, policyDimensions? }`（`contexts/bot/src/domain/connectors/connectorManifest.ts`）；核心 / 账户 / 执行端是**内置包** `{ id, layer, tools }`（`BuiltinToolPack`）。`apps/bot` 装配时列清单与包、不列 tool，注册序即 tool 定义序（prompt 缓存前缀，`toolDefinitions.snapshot.test.ts` 钉住）。
- 契约（名字、description、入出参 zod、事实表）单一来源：connector 在 `contexts/bot/src/domain/connectors/<id>/`（HL 清单 `HL_CONNECTOR` 在 `connectors/hl/hlConnector.ts`），内置包在 `domain/tools/<pack>/`；执行在 `application/<id>/`，venue connector 只经各 venue context 的 `/server` 门读与签；venue context 不开 `/bot` 门。
- 事实表补全：`effect`（`read | venue_write | persistent_change | computer_local | computer_effect | desktop_action | external_write`；`computer_local` 不建 Approval，ADR-0257 §2；`desktop_action` 也不建 Approval、授权归执行器的动作确认，ADR-0274 §11；`external_write` 对外写、须带 `externalWriteClass: own | send`，审批归 SIGLA-2367，接上前注册表拒派 Approval kind）· `recovery`（由 effect 推导）· `concurrency`（`parallel | serial` 按（venue, network））· `networks` · `exposure`（`direct | deferred`）· `sources`（`user | routine`）· `taintSource` · `cardKinds` · 写 tool 的 `policyDimensions`。装配期断言：名字唯一合法、前缀与层一致、目录 connector 名为 `<connectorId>__<verb>_<noun>`、非 read 不得 rerun、kind 已登记；资金写只在 `kind: venue` 且非 `mcp` 实现、非 `source: owner` 的清单；对外写必有 `externalWriteClass`、其余不得有；清单的 card kind 在 `<id>.` 命名空间、tool 的 card kind / 闸维度不出清单声明。不过即启动失败。
- 每个（bot, 连接）一条**连接授予** `off | read | write`（ADR-0290 §3，SIGLA-2390 取代原「启用的 venue」白名单）：门控 connector 层——off 整组不可见、read 只暴露只读 tool、write 读写都暴露（HL 的 write 只表示能造交易意图）；新 bot 的 HL 默认由模板给（`write`），其余连接默认 `read`；核心 / 账户层恒开；职能说明不参与门控；写能力归委托授权与策略闸；Routine 不能扩集。
- 暴露与延迟加载（[ADR-0294](../adr/0294-connector-tool-exposure-fixed-resident-budget-and-namespaced-search.md) §1–§6、§8 由 [SIGLA-2388](https://linear.app/forsigner/issue/SIGLA-2388)、§7 由 [SIGLA-2389](https://linear.app/forsigner/issue/SIGLA-2389) 落地；取代 ADR-0221 §5）：
  - `exposure` 声明恒生效，不看模型窗口：`deferred` 只在加载后出现；本 Run 可加载的延迟集非空才挂 `tool_search`（来源 `user | routine | desktop_command`）。
  - **常驻集定额**（装配期断言，不过即 Worker 启动失败）：全部 `direct` tool + 按名单写满 6000 字符计的 `tool_search` ≤ 30 个且定义合计 ≤ 12k token（4 字符 ≈ 1 token）；官方清单单个 tool ≤ 1k token；venue 以外的 connector（官方与自加 MCP）一律 `deferred`。现状 20 个 / ≈ 11.8k：hl 7 个、核心 8 个（网页 2、`save_profile_entry`、`propose_routine`、`propose_routine_update`、`list_routines`、`list_strategies`、`thread_search`）、云电脑 1 个（`exec`）、桌面 3 个（`browser_read` / `read_file` / `run`）+ `tool_search`；其余降为 `deferred`（降哪些按行为 eval 定：`propose_routine_update` 一延迟就被误存成画像，故留常驻）。加 direct tool 前先确认定额。
  - `tool_search` 的 description 按注册项分组内联门内（授予的 venue / connector、开着的执行端）可加载的全名，组头 `<id> (<显示名>)`，自加 MCP 用所有者备注不用 server description；同一授予下逐字不变（`toolDefinitions.snapshot.test.ts` 钉住）。名单 > 6000 字符时先折自加 MCP 组、再折官方 connector 与执行端组（按组内 tool 数从多到少），折成「N tools, load with names: ["<id>__*"]」；核心 / 账户 / venue 组不折。
  - 入参 `query | names` 二选一：`query` BM25 top-8，官方命中附 schema 并加载，自加 MCP 只回名字（`mcpCandidates`、不加载；索引只用名字 + 所有者备注）；`names` 全名或 `<id>__*` 整组通配，精确加载，一次 ≤ 20 个、超出按清单序截断并说明。每 Run 至多 KV `quota.toolSearchPerRun` 次（缺省 5），不占 tool 预算。
  - **已加载集**按 bot 持久化（`bot_loaded_tools`，聊天与 Routine 共用），≤ 30 个且 ≤ 12k token；满了按 `last_used_at`（没调用过的按 `loaded_at`）淘汰最久未用的，本 Run 调用过的与本次刚加载的不淘汰，都不能淘汰仍放不下就不加载并告诉模型。淘汰与授予下调（关掉 venue）移出都写审计 `tool_unloaded`（`reason: lru | grant_reduced`）。
  - 不做 `tool_call` 代理、Code Mode。
  - **传输**（§7，[SIGLA-2389](https://linear.app/forsigner/issue/SIGLA-2389)，spike [connector-native-defer](../spikes/connector-native-defer/FINDINGS.md)）：harness 拿各传输的并集作 `activeTools`，每个故障切换候选按自己的接入协议裁剪（`toolTransportModel`）。Anthropic Messages 走原生延迟：本 Run 可加载的全部带 `deferLoading` 随请求发，普通段 = 直出 + `tool_search` + **Run 开始时**的已加载集（Run 中途新加载的留在延迟段，靠 `tool_search` 结果里的 `tool_reference` 交给模型，tools 段逐字节不变；下一个 Run 再升普通段，前缀在 Run 边界失效一次），并开请求级自动缓存（`cache_control`）；历史里的 `tool_reference` 只指本请求发了延迟定义且仍在已加载集的（指向 tools 里没有的名字整个请求 400）；带引用的 `tool_result` 只放引用（混进文字也 400），结果文本挪进紧随其后的 user 文字。OpenAI（client 执行 `tool_search` 没能实测）与 DeepSeek / OpenRouter / Kimi / GLM / OpenCode Go / 自定义端点走 `activeTools`。可加载但没加载的 tool 被调用（原生路径下 provider 不拦）由 `beforeToolCall` 拒（`tool_not_loaded`，不执行不落盘）。自加 MCP 的污染在 `tool_search` 返回结果那一刻登记（结果里每个所有者 MCP tool 一条 `mcp` 来源），与传输无关。
- 卡片按带命名空间的 `kind` 渲染（`hl.position` / `core.source` …），解码器在 `contexts/bot` 的 `.` 门，壳维护 `kind → 组件` 与兜底卡；kind 只做加法；审批卡由 `Approval` 驱动。执行端层的卡片外壳带 `executionTarget`（`{ kind: "computer" } | { kind: "desktop", nodeId, name }`），两壳在卡头统一标「在 <名字> 上」（ADR-0261 §8）。
- 哪些 HL tool 直出归 §6。

## 6. HL MVP 首批 tool 清单

决策：[HL MVP 首批 tool 清单](https://linear.app/forsigner/issue/SIGLA-1811)。判官：[exchange endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint) · [info endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint) · [info / perpetuals](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals) · [info / spot](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/spot)。

**原则**：tool 按工作流合并，不按 endpoint 一对一包装（Anthropic《Writing tools for agents》：少而全、每个 tool 覆盖一个完整意图；Codex / Claude Code 同取向）。不照搬 GOAT / AgentKit 一 endpoint 一 tool 的做法——tool 数量翻倍，选错率随之上升。tool 多少不是取舍标准（§5 已有 deferred + `tool_search`）；不进 MVP 的唯一理由是写管线还定不了它的语义。

**范围**：HL 主 perp DEX + spot。HIP-3 builder DEX、outcome（split / merge）、vault、staking 不进 MVP；入参不暴露 `dex`，以后加参即可。

**网络**：由 bot 绑定的委托授权决定，不是模型入参；读 tool 跟写 tool 走同一网络（不再写死 mainnet）。

### 6.1 读（`effect: read`，`concurrency: parallel`，`sources: user | routine`）

| tool | HL info type | 范围 | 要点 | exposure | card kind |
|---|---|---|---|---|---|
| `hl__get_markets` | `metaAndAssetCtxs` · `spotMetaAndAssetCtxs` | perp / spot（`marketType`） | `coins?` 或 top-N `sortBy` / `limit`；spot 价格按 `ctx.coin` 配对，不按下标 | direct | `hl.markets` |
| `hl__get_market` | 同上 + `fundingHistory` · `l2Book` · `activeAssetData` | perp / spot | 单市场深读；`bookDepth?`（`nSigFigs`）带盘口；有账户时附 `you: { leverage, marginMode, maxTradeSzs, availableToTrade }`（仅 perp）；spot 的 funding 字段为 `null` | direct | `hl.market` |
| `hl__get_candles` | `candleSnapshot` | perp / spot | `interval`、`limit ≤ 200` | deferred | `hl.candles` |
| `hl__get_account` | `clearinghouseState` · `spotClearinghouseState` | 账户 | 权益 / 保证金 / 可提 / 全部 perp 仓位 / spot 余额 | direct | `hl.account` |
| `hl__get_orders` | `frontendOpenOrders` · `historicalOrders` · `orderStatus` | perp / spot | `status: open \| history`（默认 open），`oid? \| cloid?` 查单笔；含 TP/SL、trigger、trailing、进行中的 TWAP | direct | `hl.orders` |
| `hl__get_trade_history` | `userFillsByTime` · `userFunding` · `userTwapSliceFills` | perp / spot | `days ≤ 30`；默认按 coin 聚合，`detail: "fills"` 出逐笔（REST 取，不用 WS 快照） | deferred | `hl.fills` |
| `hl__get_portfolio_performance` | `portfolio` | 账户 | `range: day \| week \| month \| allTime` | deferred | `hl.performance` |
| `hl__get_trader` | `clearinghouseState` · `userFills` · `portfolio` | 任意地址 | 入参 `address`，读公开持仓 + 近期成交汇总 + 区间盈亏；不碰所有者密钥 | deferred | — |
| `hl__get_leaderboard` | stats `leaderboard`（经 server 缓存） | 公开榜单 | `window: day \| week \| month \| allTime`、`metric: pnl \| roi \| volume`、`limit ≤ 20`；无币种维度；公开交易表现的 Sigla 身份经 server 叠加 | deferred | `hl.traders` |

- spot token `name` 属 ADR-0220 (b) 级：白名单清洗，清洗不过降为 (c)。HL 读面里只有公开榜单名 / 用户名是 (c) 级自由文本（`hl__get_leaderboard`），其余读 tool 默认不会污染上下文。
- 账户层 `get_portfolio` 不进 MVP：只有一个 venue 时它和 `hl__get_account` 重复；第二个 venue 接入时再上。

### 6.2 写（`effect: venue_write`，`recovery: report`，`concurrency: serial`（hl, network））

| tool | HL action | 入参要点 | sources | exposure | policyDimensions |
|---|---|---|---|---|---|
| `hl__place_order` | `order`（grouping `na`；带 tp/sl 时 `normalTpsl`） | `coin, marketType, side`，`size \| notionalUsd` 二选一（报价阶段换算）；`orderType: market \| limit`，`limitPx?`，`tif?: Gtc \| Alo \| Ioc`；perp 专属：`reduceOnly?`、`tp? / sl?`。市价单 = 服务端按价格保护定限价的 IOC | user / routine | direct | notional、隐含杠杆、市场白名单、价格保护、reduce-only |
| `hl__cancel_orders` | `cancel` / `twapCancel`（cloid 建意图时解析成 oid，不发 `cancelByCloid`） | `orders: [{coin, oid \| cloid \| twapId}]` 或 `{coin?, marketType?, all: true}`；`all` 在报价阶段展开成 oid / twapId 快照，算进 `intentHash` | user / routine | direct | action 预算（按 L1 action 数计） |
| `hl__close_position` | `order`（reduceOnly IOC） | `coin, fraction?`（默认 1 = 全平），只限 perp；批准时按现仓位 × 比例重算、以确认卡数量封顶 | user / routine | direct | 价格保护（不受市场白名单约束） |
| `hl__modify_order` | `batchModify`（1 笔也用，单笔 `modify` 成功不回新 oid；**永不带 `always_place`**） | `orders: [{oid \| cloid, limitPx? / size? / triggerPx?}]`；整批一个 `intentHash`，批一次；新单 oid 换新、沿用原 cloid（无则派生）；新价会立即成交 / 触发即拒；trailing / TWAP 不可改，整仓 TP/SL 只改 triggerPx；回执逐笔（改成 / 改前已不在 / 被拒原单仍在 / **被拒且原单已被撤** / 未知） | user / routine | deferred | 同 place_order（单笔按改后新单、当日累计 / Routine 预算按相对原单的增量） |
| `hl__set_position_tpsl` | `order`（`positionTpsl` + trigger，size 0 跟随整仓，腿带 cloid）· `trailingStop` · 替换时 `cancel` | `coin, tp?: {triggerPx}`、`sl?: {triggerPx} \| {trailing: {pct \| px}, activationPx?}`（至少一个）；trailing 按 reduce-only、执行那一刻 \|仓位\| 全量，到点市价成交；只限 perp；替换该币现有整仓 TP（给 tp 时）/ 整仓 SL + reduce-only trailing（给 sl 时），先下新的、新的挂上了再撤旧的 | user / routine | deferred | 价格保护（触发价会立即成交 / 激活价已越过即拒，批准时 `price_moved`） |
| `hl__adjust_isolated_margin` | `updateIsolatedMargin`（`targetLeverage` 也换算成它，不用 `topUpIsolatedOnlyMargin`） | `coin`，`amountUsd`（带符号：正 = 加、负 = 减）或 `targetLeverage` 二选一；只限逐仓 perp 仓位；`targetLeverage` 换算 Δ = \|szi\| × mark ÷ 目标 − marginUsed，批准时按现价重算 | user / routine | deferred | 减保证金后的强平距离（< 10% 闸内自动档转人审；加保证金只过底线） |
| `hl__place_twap` | `twapOrder`（kernel 直发，无 cloid、无 builder） | `coin, marketType, side, size \| notionalUsd, minutes`（5 – 10080），`randomize?`、`reduceOnly?`（只限 perp，spot 带了 HL 拒）；总额 ≥ $100（perp / spot / reduce-only 都是）；spot 建意图时查余额；子单间隔 ≥ 30s、单片滑点上限 3%（HL 固定） | user / routine | deferred | 总额按批准时一次计入单笔 / 日累计 notional、`minutes` 范围、市场白名单、日亏、杠杆上限（开仓） |
| `hl__place_orders` | `order`（grouping `na`，一个 action 多笔、每笔各带 cloid = approvalId + 序号派生；builder 照常注入） | `orders: [...]` 2 – 10 笔（KV `computer.placeOrdersMax` 可调，硬顶 20），每笔字段同 `hl__place_order`、**不带 tp / sl**；同网络 / 账户 / `marketType`（混 perp + spot HL 整批拒，[SIGLA-2194](../spikes/hl-mixed-perp-spot-order/FINDINGS.md)，建意图即 `invalid_input`）；整批一个意图（`intentHash` 笔序敏感）、一张表格卡、整批批准 / 拒绝；批准时整批重报 + 重跑闸，任一笔不过整批 `failed`、一笔不发；执行账本每笔一行（schema v38）；回执逐笔（挂上 / 成交 / 被拒 / 未知），可能部分成功；整个 action 被拒时 HL 只回 1 条 `statuses`，逐笔落同一拒因 | user / routine | deferred | 每笔同 place_order；当日累计 notional / Routine 预算按合计、action 预算按笔数；整批取最严 |
| `hl__set_leverage` | `updateLeverage` | `coin, leverage`（整数）, `marginMode: cross \| isolated`；有仓位时不能换模式（HL 拒，建意图即拒）；超过该币 `maxLeverage` 建意图即拒 | **只 user** | deferred | HL 杠杆上限 ∧ 所有者杠杆上限 |

- 档位统一按 §3：默认每笔确认，可选闸内自动。撤单 / 平仓 / reduce-only 不设审批豁免（撤掉止损单也算撤单，不一定减险）；污染上下文下一律人审。
- `set_leverage` 不给 Routine：它改的是账户级设置，会影响用户手动下单。补保证金可以给 Routine（「保证金率低于 X 就自动补」）。
- TWAP 没有价格，会跑很久：价格保护交给 HL 自带的单片 3%。kill switch 不碰链（§3），按下后已经在跑的 TWAP 会继续执行，跟挂着的限价单一样。
- `trailingStop` 的 `activationPx`（[SIGLA-1837](https://linear.app/forsigner/issue/SIGLA-1837) spike，[FINDINGS](../spikes/hl-modify-trailing-tpsl/FINDINGS.md)；判官 [Place a trailing stop order](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-a-trailing-stop-order) 只给了字段）：方向由 `isBuy` 定、与下单时 mark 无关——卖（平多）= mark ≥ activationPx 才开始追踪，买（平空）= mark ≤ activationPx；下单时已满足即立即激活（与 `null` 等价），所以本层要求它在盈利一侧、越过的让模型省略。reduce-only trailing 的 `sz` 不能为 0、不跟仓位变、方向也不校验，trailing 不能 modify。positionTpsl 重复下不替换（并存）。modify 不带 `always_place` 时 GTC 变 ALO，新单被拒（越过盘口 / 保证金不足）时原单已被撤掉；带了则在原单已成交 / 已撤时照样下新单。spot **能**跑 TWAP（[SIGLA-1838](https://linear.app/forsigner/issue/SIGLA-1838) spike，[FINDINGS](../spikes/hl-twap-margin-leverage/FINDINGS.md)：testnet PURR/USDC 受理并成交子单，与 App 现货 TWAP 一致）；spot 带 `reduceOnly` HL 拒（`Reduce-only is invalid for spot trading.`）；$100 下限 reduce-only 也适用；spot 卖出 HL 下单时不查余额。`topUpIsolatedOnlyMargin` 对普通币的逐仓仓位回 `Invalid leverage value`，所以目标杠杆换算成 `updateIsolatedMargin` 金额。HL 允许用 trailing 开空，本层不暴露这个用法。
- 所有写 tool 入参是人类单位十进制串，执行适配器负责换算成 HL wire（5 位有效数字价格、`szDecimals`），换算全程 BigNumber。builder code 由执行适配器注入，不是入参。`modify` / `batchModify` / `trailingStop` 协议没有 builder 字段：改后的新单与 trailing 不带 builder fee（[SIGLA-1837](../spikes/hl-modify-trailing-tpsl/FINDINGS.md)）。
- 回执由 `Approval` 驱动（§3），不另起 card kind。HL 拒单码映射成可操作的错误提示（如 `insufficient_margin` 附可开量），venue 错误码只做加法（§4）。

### 6.3 MVP 不上 / 永不做

- **MVP 不上**（以后加 tool 即可，不动架构）：HIP-3 / outcome / vault / staking 读写。
- **永不成为 tool**：`scheduleCancel`（撤账户全部挂单，且要累计成交 $1M 才可设；不作 tool 也不作底线，见 §3）；`noop` / `reserveRequestWeight`（执行层内部用）；`withdraw3` / `usdSend` / `spotSend` / `sendAsset` / `usdClassTransfer` / `approveAgent` / `approveBuilderFee`（user-signed，agent key 签不了，ADR-0188 S1）；`vaultTransfer` / `agentSendAsset`（venue 禁用动作，ADR-0218）。

### 6.4 现存 tool 迁移

`get_market_overview → hl__get_markets` · `get_market_detail → hl__get_market` · `get_candles → hl__get_candles` · `get_account_overview → hl__get_account` · `get_open_orders → hl__get_orders` · `get_trade_history → hl__get_trade_history` · `get_portfolio_performance → hl__get_portfolio_performance`。都扩到 spot、跟随 bot 网络。已完成（SIGLA-1821 ~ 1824）：旧名与旧 kind（`market` / `position` / `order`）全部下线，历史线程里的旧卡走兜底卡。核心层 `web_search` / `fetch_url` / `propose_routine` / `propose_profile_update` / `tool_search` 不在本节。

## 7. 云电脑

规格独立成文：[`docs/bot/computer.md`](./computer.md)（地图 [Bot 云电脑（Computer）系统设计](https://linear.app/forsigner/issue/SIGLA-2154)，ADR-0254 ~ 0260）。首刀 5 个工具 `computer__exec` / `read_file` / `write_file` / `edit_file` / `export_artifact`，全部直出；批量下单 `hl__place_orders` 随云电脑意图回传新增（ADR-0260 §3），见 §6.2（SIGLA-2209）。
