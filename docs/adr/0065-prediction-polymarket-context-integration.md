---
status: proposed
date: 2026-07-16
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 新建 `contexts/prediction`：接入 Polymarket builder，Sigla 的第一个非-HL 集成

## Status

proposed（2026-07-16，`/wayfinder` 规划会话定案；规划地图 `.scratch/prediction-polymarket/`，9 张 ticket 关 8 张，findings/01-03 + 各 ticket resolution 为凭证）。**Phase 1 = read-only 浏览面**（PRD `.scratch/prediction-polymarket/PRD.md`）；**Phase 2 = 真实下单**（写路径 seam 已在本 ADR 定向，实现前置闸 = ticket 09 spike）。

**不改动 [ADR-0008](./0008-shared-ws-transport-per-context-decode.md)（HL WS 单连接，措辞本就限定 Hyperliquid）；本 ADR 为 Polymarket 建平行且独立的 transport。** 与 [ADR-0007](./0007-bounded-contexts-and-three-bucket-layout.md)（三桶判据）、[ADR-0009](./0009-downstream-client-tactical-ddd.md)（战术 DDD）、[ADR-0013](./0013-read-identity-vs-write-capability.md)（读身份 vs 写能力）、[ADR-0049](./0049-headless-kernel-single-dot-gate.md)（headless 单门）、[ADR-0053](./0053-shell-directory-structure-role-buckets.md)（web 五桶）一致。

## 背景

Sigla 迄今是 **Hyperliquid 下游第三方客户端**——协议/撮合/链全跑在 HL，`shared-kernel`（hl-acl / `HyperliquidTransport`）与 `account`（master/agent + approveAgent）通体围绕 HL 建。现要给 `apps/web` 增加 **prediction 功能，接入 Polymarket builder**，成为 Polymarket 的第三方客户端（赚 builder 费率分成）。

这带来两个结构性新问题：

1. **Polymarket 不是 Hyperliquid**：跑在 **Polygon (chainId 137) + Conditional Token Framework (CTF, ERC1155) + USDC→pUSD**，自有 CLOB / Gamma / WS / Relayer / Bridge API 与 EIP-712 签名体系。这是本仓库**第一个非-HL 集成**——CLAUDE.md「业务语义以 HL 官方文档为准」硬规则在此**改判官为 [docs.polymarket.com](https://docs.polymarket.com)**。
2. **仓库已有 `contexts/outcome`（HL HIP-4 预测市场）**，与 Polymarket 在「预测市场」语义高度重叠但底层协议互斥（HIP-4 `#coin`/allMids/HL L1 vs CTF opaque conditionId/ERC1155/UMA oracle）。

## 决策

### 1. 新建 `contexts/prediction`，与 `contexts/outcome` 并存、完全独立

按 ADR-0007 三桶判据（bounded context vs 横向复用包），Polymarket 是一个独立业务面 → 新建业务 context `contexts/prediction`（`@sigla/prediction`），垂直切片 `domain/application/infrastructure/headless` + `.` 单门（ADR-0049）。

- **完全另起一套 VO/entity，不共用 domain 原语，不碰 `contexts/outcome`**（禁 context↔context 横向互引）。理由：HIP-4 与 CTF 线格式互斥到连价格精度原语都分道（HL 5-sig-fig vs Polymarket decimal-tick），强行共用 = leaky。
- **唯一共享底座 = `@sigla/shared-kernel` 的 Money/BigNumber**（venue 中立）。
- 两个预测产品在 UI 上并存（见决策 5 路由 + 决策 7 导航）。

### 2. 读模型：三层实体 `PredictionEvent → PredictionMarket → OutcomeToken`

镜像 Gamma 官方词汇（ADR-0009 归一化投影，模板 `contexts/perps/.../Position.ts`）：

- **`PredictionEvent`**（id = Gamma event id，URL = slug）= 卡片/容器，聚合 `markets[]`；边界归一化 title/thumb/vol/liq/endDate/negRisk。
- **`PredictionMarket`**（id = conditionId）= **唯一可交易单元，恒为 binary Yes/No 盘**，持 `[OutcomeToken, OutcomeToken]`。
- **`OutcomeToken`**（id = clobTokenId，ERC1155 大整数字符串）= Yes/No 侧，`price` ∈ 0..1。

**关键**：Polymarket **无原生多结果市场**——设计稿的多选卡 = 一个 event 聚合 **N 个独立 binary market**（每候选自己的 market + `groupItemTitle`）。多选卡遍历 `markets[]` 渲染，binary 卡 = 单 market Yes/No，**同一形状按 `markets.length` 分**。

- `clobTokenIds`/`outcomes`/`outcomePrices` 是 **stringified-JSON**（Polymarket quirk）→ ACL 边界 `JSON.parse` + 索引对齐一次。
- price↔cents / No = 1−Yes / shares×$1 (toWin) / spread → domain calculator；vol/liq/price → 边界归一化投影。
- **金融算术全程 BigNumber**（`safeBN` at ACL，取 Gamma 的 **string** vol 而非 `*Num` float），仅 UI 格式化舍入。
- **⚠️ verification item**（实现期核，勿假定）：`outcomes[0]` 是否恒 = Yes（反序会静默买反侧，同 `OutcomeSide` 坑）。

### 3. 非-HL transport：context 私有、独立自建、per-socket

- **读取（REST：Gamma 发现 + CLOB `/book` `/prices-history`）**：走 `ky` + React Query（[ADR-0011](./0011-http-ky-and-react-query.md)），禁 axios、不走 HL SDK。落 `contexts/prediction` 的 infrastructure adapter + headless hook。三个读面全公共免鉴权（Gamma / CLOB / Data-API）→ **Phase-1 读模型零鉴权依赖**。
- **实时（WS）**：`PolymarketTransport` 落 **`contexts/prediction/infrastructure`，context 私有**（三桶判据：Polymarket 唯一消费方 = prediction，非横向复用 → 不进 packages/；对比 hl-acl 进 shared-kernel 是因多 context 消费 HL）。
- **独立自建，不与 `HyperliquidTransport` 共享代码**：HL 那个包在 SDK `SubscriptionClient` 外、Polymarket 是裸 WS（自管 `assets_ids` 订阅帧 + 10s PING），抽中性原语会 leaky 且要动正在跑的 HL 实时链路（blast radius 大）。**镜像**其 refcount + 重连 + 重订阅**模式**即可。
- **形态**：Phase-1 只对 public market socket 做按 clobTokenId 的 refcount fan-out；**per-socket**——market / user（需 L2）/ sports 是三条鉴权与帧格式不同的独立 socket，各自实例随 phase 到来加，**不**造统一多路复用器。
- ADR-0008 的「唯一 HyperliquidTransport」措辞限定 HL，Polymarket WS 在其射程外 → 无铁律冲突，无探针拦（已核 arch-*.mjs 无 WS 垄断探针）。

### 4. 依赖方向

- `prediction → shared-kernel`（借 Money/BigNumber）；`apps/web → prediction`（消费 `.` 门）。
- **`prediction ↔ outcome` 禁互引**（决策 1）。
- **Phase-1 不依赖 `account`**（读取全公共、零身份）。Phase-2 借身份原语 = `prediction → account`（见决策 6）。
- **Polymarket 持仓 prediction-local**：只在 prediction 自家「My Predictions」面板呈现，**不并进 Sigla 统一 portfolio**——portfolio 保持「HL 清算所状态的 Conformist 纯投影」纯度，`prediction` **不做 portfolio Supplier**。将来若要统一视图，应是 `prediction ← portfolio`（portfolio 显式读 prediction published 投影，与其它 context 同向），而非现在绑。

### 5. 路由：专属 `/prediction/{eventSlug}`

- 独立 page 区块 `apps/web/src/pages/prediction/`（ADR-0053 五桶：有路由指向即自成一块），直用 Gamma 服务端 `slug`，77 位 clobTokenId 在交易面惰性解析、不进路径。
- **不塞进现有 `/trade/{id}`**：`resolveTradeSurface` 是 HL 中心（`classifyMarket` 只认 HL perp/spot、`isOutcomeSlug` 认 HL HIP-4），塞非-HL 面进去 = 耦合 + Gamma slug 与 HL coin/outcome slug 碰撞。

### 6. 身份/签名 seam（Phase-2 定向）

Phase-1 完全匿名；本节定 Phase-2 写路径的架构 seam（机制细节卡在 ticket 09 spike）：

- **身份来源 = 复用 Sigla 的 Privy 登录**：同一 EOA 作 Polymarket owner/signer（一次登录两 venue；Privy embedded EOA 链无关，同地址 Polygon 可用）。
- **签名能力落点 = prediction 自持 `PolymarketSigner`**：L2 API key 派生（`ClobAuthDomain` EIP-712 + HMAC）、deposit-wallet 地址解析、POLY_1271 订单签名**全在 prediction**。`account` 只提供**中性已认证钱包** `SigningWallet`（现成 `createViemAgentWallet` / `createLocalWalletSource` adapter），保持 HL 聚焦、不学 Polymarket 协议。对称参照：`TradingSigner`(HL) 住 account 因 HL = account 领域；Polymarket = prediction 领域（ADR-0013：account read-identity + 中性签名原语，prediction 自 venue write-capability）。
- **签名路径 = deposit wallet（type 3 / POLY_1271）为目标**：relayer gasless（免 MATIC）+ 与 polymarket.com 账户/入金桥互通。**退路阶梯**（spike 证伪时）：① external EOA 作 owner（仍 type 3）② 最坏裸 EOA type-0。
- **L2 key 生命周期**：`PolymarketSigner` 派生 L2 三元组，会话内缓存、需持久走安全存储（勿明文）；壳只注入已认证钱包。

### 7. builderCode 归因与费率

- **归因恒开**：builderCode 恒挂——CLOB 下单进 order `builderCode` 字段（`bytes32`，上链）、Bridge 走 `X-Builder-Code` header。已注册（Unverified tier，builderCode 存 secret / env `VITE_POLYMARKET_BUILDER_CODE`）。Phase-1 read-only 无订单 → 不消费。
- **费率 = env 可配模型，具体数字留 Phase-2 launch 商业决策**（`VITE_POLYMARKET_BUILDER_FEE_BPS`）；起手建议低/零（builder fee 是用户在 platform fee 之上**额外付**，收狠则比直连 polymarket.com 贵 → 先冲量、把定价权留给有量之后）。约束：taker ≤ 100bps / maker ≤ 50bps / builder 拿 100%。
- **⚠️ 与 HL builder fee 区分**：这是 Polymarket 的**直接费率分成**（用户额外付），不是 HL 那种从协议费里切——勿被「builder fee」这个 HL 词误导。
- Tier：launch 走 Unverified（免审批即可收费），量起来申 Verified（leaderboard + weekly USDC/grants + 更高 relayer 限额）。

### 8. 分期：Phase 1 read-only / Phase 2 trade

**整体规划、分期实现**——架构（本 ADR）一次画全含写路径；实现分期：

- **Phase 1 = read-only 浏览面**（PRD 主体）：先独立验证「非-HL 数据链（Gamma+CLOB+WS）」这条仓库从未走过的路。全只读、零身份、零下单。
- **Phase 2 = 真实下单**：EIP-712 签名 + builderCode 挂单；前置闸 = ticket 09 spike（Privy-owner 可行性）。
- **入金**（Polygon USDC→pUSD Bridge）：架构承认（decision 6 deposit wallet = bridge target），实现属 Phase 2 之后。

### 9. 刻意不做 / carve-out

- **不改 `contexts/outcome`**（HL HIP-4 并存原样）。
- **不接 `apps/mobile`**（本 effort 壳范围只 web；mobile 将来另开）。
- **不为 Polymarket 建 packages/ 第二 ACL**（单一消费方，YAGNI）。
- **不把 Polymarket 持仓并进统一 portfolio**（决策 4）。
- Phase-1 **不铺** bespoke 面（Crypto 5m 短周期 / Sports 赛程板 / Esports / Weather）+ 通用分类过滤 + Discuss 评论 + 账户级视图（全 Phase-1 后毕业）。

## Consequences

- ✅ **回答了原始问题**：该新建 `contexts/prediction`（不同协议/链/结算的干净边界）。
- ✅ **CLAUDE.md 需要一条 addendum**：宪法「协议/撮合/链全跑 HL」「WS 单连接在 shared-kernel/hl-acl」两条在 Polymarket 这块的 carve-out（判官 = Polymarket 官方文档；Polymarket 有 context 私有的独立 transport）。落地 Phase-1 时补。
- ⚠️ **Phase-2 签名压在 ticket 09 spike 上**：Privy embedded EOA 能否作 Polymarket deposit-wallet owner 文档未答，须 testnet 实测；证伪则走退路阶梯（决策 6）。
- ⚠️ **verification item**：`outcomes[0]` 是否恒 Yes（决策 2），实现期核。
- **测试**：读模型归一化（stringified-JSON 解析 + 多结果聚合）宜 unit 层；`PolymarketTransport` refcount fan-out 走 `*.integration.test.ts` + FakeSubscriptionClient 同款（ADR-0051）。
- **provenance**：完整调研在 `.scratch/prediction-polymarket/findings/01-03`，决策推导在同目录 tickets 的 `## Resolution`。

## Addendum（2026-07-16，domain-modeling grill；实测真实 Gamma/CLOB 响应）

Phase-1 落码前的一场 `/grill-with-docs` + `/domain-modeling` 会话，打真实 Gamma `GET /events` 响应（60 事件 / 2268 market 采样）核了决策 2 挂的两个 ⚠️ verification item，并把领域模型钉进 [`contexts/prediction/CONTEXT.md`](../../contexts/prediction/CONTEXT.md)。修正与补充如下：

### A. verification item 结案：`outcomes[0]` **非**恒 Yes

- **stringified-JSON 确认**（决策 2 的 quirk 属实）：`outcomes` / `outcomePrices` / `clobTokenIds` 全是 string 包 JSON 数组（`'["Yes", "No"]'`），ACL 边界 `JSON.parse` + 索引对齐无误。
- **但「`outcomes[0]` 恒 = Yes」证伪**：2268 个 market 中 2214（97.6%）是 `["Yes","No"]`（Yes 恒 index 0），**54 个不是**——`["Over","Under"]` / `["Odd","Even"]` / 队 vs 队 `["队A","队B"]`；且非-Yes/No 的**两侧顺序不稳定**（同一对队伍两种顺序都出现）。
- ⇒ **修正决策 2**：domain 层**无特权 Yes 侧**，`PredictionMarket` = 两个**任意 label** 的 `OutcomeToken`；`yesToken`/`noToken` **按 label 定位、绝不靠 index**（`isYesNo` = 两 label 恰 `{Yes,No}` 时才有 Yes/No 语义）。反序静默买反侧的坑由 by-label 定位根除。

### B. 异构体育/电竞事件 → Phase-1 trending 过滤经典 Yes/No

- 实测一个体育 event（WNBA）含 30 个 market，混 moneyline（`[队,队]`，`groupItemTitle=null`）+ totals（`[Over,Under]`）+ 球员 prop（`[Yes,No]`）三种 side 形态；这类高 vol 事件必进 Trending。
- **`PredictionEvent.kind` 分流**：`binary`（1 个 Yes/No market）/ `multi`（≥2 且**全** Yes/No）/ `unsupported`（其余）。**Phase-1 trending 只渲 binary + multi，`unsupported` 过滤**（记 count、不静默截断），体育/电竞 bespoke 面 defer（呼应决策 9）。发现查询顺带 `exclude_tag_id` 体育省流量，但结构判据 `all isYesNo` 才是权威闸。
- **不归一化**（决策 2 延续、实测坐实）：multi 卡各行 Yes 价和 ≠ 100%（World Cup Winner 实测），按实显示。

### C. Phase-1 `src/domain` 尺度：精简读模型 + 全量分期地图

领域模型**为消费方增量长**（守 CLAUDE.md YAGNI + perps 增量先例：Position/Order/OrderBook/Fill 逐个补、Ticker/Trade 延后）。官方三-API 的域名词现均**零 Phase-1 read-only 消费方** → Phase-1 只落有真实消费方的读模型，其余留位标 phase：

| 官方域（api-reference） | 官方归属 | Phase-1 消费方 | 落点 phase |
|---|---|---|---|
| **Event / Market / OutcomeToken** | Gamma events/markets | ✅ Trending + 详情 | **Phase-1**（`domain/entities`） |
| **分类判据 + `complementPrice`/`priceToCents`/`impliedOdds`** | 派生 | ✅ 卡片/赔率面板 | **Phase-1**（`domain/calculators`） |
| **Orderbook（midpoint 价）** | CLOB `/midpoint` | ✅ 只喂 `OutcomeToken.price` | **Phase-1**（infra 投影，非深度实体） |
| **Orderbook（深度 ladder / `/book`）** | CLOB `/book` | ✗（详情面 Phase-1 只价） | Phase-2（交易面） |
| **Order**（下单/撤单） | CLOB create/cancel | ✗ 写·L2+EIP712 | Phase-2（`domain/order` + `PredictionOrderSession` 聚合） |
| **Trade**（用户成交 / 公开 tape） | Data API / CLOB | ✗ | Phase-2（用户）/ 未定（公开 tape 无面） |
| **Position**（My Predictions） | Data API positions | ✗ 需身份 | Phase-2（prediction-local，决策 4，不并 portfolio） |
| **Profile**（public profiles） | Gamma profiles | ✗ 账户级视图 out-of-scope | defer（Phase-1 后） |
| **Rewards**（maker/builder） | CLOB/Data | ✗ | Phase-2+ |
| **Comments**（Discuss） | Gamma comments | ✗ PRD 明确 defer | defer（Phase-1 后） |
| **toWin / cost / sharesFromAmount / notional** | 派生 | ✗ 无下单意图 | Phase-2（写端 calculator） |

**write-path 聚合**：ADR-0009「每交易 context 一个真聚合」→ 未来 `PredictionOrderSession`（Phase-2）；Phase-1 只出读投影 + 三个只读 calculator，**不建聚合**。

> ⚠️ 注：`docs/design-system/mockups/Sigla/pc/positions-panel.jsx` 是 **HL 永续**持仓表（被 Portfolio 复用），**非** Polymarket 域产物；Polymarket 的 Position 面 = Phase-2「My Predictions」。

### D. findings/03 的 status

`findings/03-model-mapping.md` 是 `proposal（不锁架构）`，其「outcomes[0] 恒 Yes」为**待核臆测、已被本 Addendum 证伪**；三层模型骨架、stringified-JSON 边界、不归一化边界仍成立。权威读模型语言以 `contexts/prediction/CONTEXT.md` + 本 Addendum 为准。

### E. 「取 string vol 而非 `*Num` float」限定 market 级——event 级无 string 版可取

决策 2 写的是「取 Gamma 的 **string** vol 而非 `*Num` float」。落 `PredictionEvent.volume`（累计成交额，票 02）时打真实响应核，发现该措辞**只在 market 级成立**：

- **market 级**：`volume`（string）与 `volumeNum`（number）**两版并存** ⇒ 决策 2 的择一有意义，取 string。
- **event 级**：`volume` / `volume24hr` / `liquidity` **均返 JSON number**，`volumeNum` / `liquidityNum` **根本不返**（2026-07-16 实测 `GET /events?order=volume24hr`：`volume: 4274556030.2701364`）⇒ **没有 string 版可取**，择一命题在此层不存在。
- ⇒ **限定决策 2**：event 级按兄弟字段既有做法（`volume24hr` / `liquidity` 自 Phase-1 即如此）收 `number | string` 交 `safeBN` 归一。线上就给 float，精度在我们碰到它之前已定，**这不是我们能选的**——决策 2 的防精度损失意图在 event 级无施力点。
- **不改口径去凑**：不用「Σ 各腿 market 级 string volume」替代——event 总额 ≠ 各腿之和（腿间可重叠/neg-risk），换来的精度是**另一个数**，属杜撰。

## Addendum 2（2026-07-16，`/grill-with-docs`：Phase-2 写路径采纳 `@polymarket/clob-client-v2`）

一场 `/grill-with-docs` 会话核了 Polymarket 官方 SDK 文档，**决定 Phase-2 写路径采纳官方 `@polymarket/clob-client-v2`（TS）**，并据 v1→v2 的实测差异**修正决策 6 的签名机制与决策 7 的费率模型**。核心判据：Polymarket 下单的难点全在**协议签名**（EIP-712 order struct 精确对齐链上 Exchange domain / L1-L2 两层鉴权 / signature-type 矩阵 / tick·neg-risk 舍入 / Exchange 地址按 neg-risk 分叉），与本仓库为何用 HL SDK（把 HL EIP-712/action-hashing 收进 `shared-kernel/hl-acl`）**同构**——venue 协议适配交官方维护、不手搓，parity 风险直接是钱。

### E-1. 采纳范围：**仅写路径**，读维持 ky（**不改决策 3**）

- **SDK 严格封在 `contexts/prediction/infrastructure/clob`，只服务 authed 写**（下单/撤单/L2 鉴权），`PredictionOrderSession`（Phase-2 聚合，ADR-0009）经 context 私有 port 驱动，**绝不越 `.` headless 门**（ADR-0049）。
- **读路径不动**：Gamma 发现面（Trending/详情主体）**SDK 够不着**（`clob-client-v2` 是 CLOB-only，Gamma 是独立 API）；剩余公共 CLOB GET（`prices-history`/`book`/`midpoint`）是**无鉴权 GET**，最佳实践就是薄 `ky` + React Query 吃缓存/去重（ADR-0011 全仓非-HL HTTP 钦定 idiom）。⇒ 读面单一 ky idiom，SDK 不背公共 GET。

### E-2. 修正决策 6：签名**委派 SDK**，不手搓；`account` vend 中性 viem WalletClient

- **决策 6 原表述偏"prediction 自搓 EIP-712/L2/POLY_1271"**——**改判为委派 `clob-client-v2`**：`createOrDeriveApiKey()`（L1 EIP-712 派生 API key → L2 HMAC）+ `createAndPostOrder()`（create-sign-post 一步）由 SDK 全包。`PolymarketSigner` 降为**薄 adapter** = 喂 SDK 一个 viem `WalletClient` + 持 ephemeral creds，**不再自持协议签名逻辑**。
- **签名对象 = viem `WalletClient`**（SDK 构造签名：`new ClobClient({ host, chain: 137, signer: walletClient, creds })`），对齐 monorepo 既有 viem 底座（`account`/`funds`/两壳，viem 早是钦定 EVM 库）。
- **seam（守 ADR-0013）**：`account` 增一个中性出口 `createViemWalletClient(provider, address)` vend 裸 viem `WalletClient`（Privy EIP-1193 provider→viem 的构造知识本就独占在 account，`createViemAgentWallet` 同处），**与 HL `TradingSigner` 路径同构**；`prediction` 拿来喂 SDK，只管 venue，**不碰 Privy**。account=中性身份/wallet，prediction=venue 写能力——对称守住。
- **L2 creds 生命周期 = ephemeral 内存**：每 session 首单前 `createOrDeriveApiKey` derive、**只存内存、不落盘**——web localStorage 存 HMAC secret = XSS 泄漏面，直接规避；守既有「app 不存登录/私钥」纪律。代价（冷启动首单多一次 Privy L1 签名）在"本就要弹签名下单"流程里几乎不可感；mobile 将来若有摩擦痛点再单独升 Keychain（YAGNI）。

### E-3. 修正决策 7：V2 删 `feeRateBps`，builder 归因走 SDK `builderCode` 参数

- ⚠️ **V2 签名 order struct 已删 `feeRateBps`**（v1 心智作废）：改为**链上撮合时收费，maker 付零、只 taker 付**。⇒ 决策 7 的"taker≤100bps/maker≤50bps 内嵌费率"+ `VITE_POLYMARKET_BUILDER_FEE_BPS` 内嵌模型**过时作废**。（此即手搓的致命处——order struct v1→v2 变了，SDK 帮你跟。）
- ✅ **builder 归因 = SDK `builderCode` 参数**（`createAndPostOrder` 直接挂，值取自 `polymarket.com/settings?tab=builder`）——"挂 builderCode 的每单自动归 builder profile，零额外配置"；`getBuilderTrades()` 开箱给归因报表。⇒ 决策 7 的商业根因（赚 builder fee）吃 SDK **直接免费兑现**，不碰 relayer。builderCode 存 secret/env `VITE_POLYMARKET_BUILDER_CODE`（沿用）。

### E-4. 落地时点 + 冒烟 + 边界

- **文档现在定、代码 Phase-2 落、实测并进 ticket 09 spike**（不现在写码、不动 ky 读）：spike 顺带验「Privy→viem `WalletClient` 喂 SDK → `createOrDeriveApiKey` + 一笔挂 `builderCode` 的 type-3 小单成交 + `getBuilderTrades` 见归因」。SDK 不改变 spike 的核心未知（Privy embedded EOA 能否作 deposit-wallet owner，属 Polymarket proxy-factory 问题），但把订单签名机制收敛为 SDK 调用、缩小 spike 面。
- ⚠️ **Polymarket 无活 CLOB testnet**（跑在 Polygon mainnet，Mumbai 已弃）⇒ 该写路径的冒烟须**真钱小额在 mainnet 上验**——不同于 HL 有 testnet 的现状约束（CLAUDE.md「签名活路径须 testnet QA」在 Polymarket 这块 carve-out 为 mainnet 真钱冒烟）。
- **out-of-scope（非本次采纳）**：`@polymarket/builder-relayer-client`（新用户 deposit-wallet 创建 + gasless 批）属**入金/bridge 阶段**（决策 6 deposit-wallet = bridge target，实现属 Phase-2 之后），到入金阶段单独评，不随本次 `clob-client-v2` 引入。

> 判官源：[Order Attribution](https://docs.polymarket.com/developers/builders/order-attribution) · [Clients & SDKs](https://docs.polymarket.com/api-reference/clients-sdks) · [Create Order](https://docs.polymarket.com/developers/CLOB/orders/create-order)。`feeRateBps` 移除 + `builderCode` 参数 + `getBuilderTrades` 为 v2 实测事实，落地期以官方 doc/SDK 类型为最终判官。
## Addendum 3（2026-07-16，`/grill-with-docs` + `/domain-modeling`：Phase-2a 下单票据草稿面）

> 本 Addendum 衔接 **Addendum 2**（写路径采纳 `@polymarket/clob-client-v2`）：那里定的是**怎么提交**（SDK / 签名 / builderCode），这里定的是**提交之前的那一半**（草稿 / 估算 / 意图 seam）。

一场 `/grill-with-docs` 会话照 `docs/design-system/mockups/Sigla/pc/prediction-ticket.jsx` 设计稿核了 Polymarket 官方下单规则，定下**下单票据先落 Phase-2a（草稿面）、提交口留 seam** 的切法。判官 = docs.polymarket.com。

### F-1. 范围：Phase-2a = 面板 + 草稿内核，**停在提交 seam**

详情页的 `ReadOnlyOddsPanel`（Phase-1 占位，其注释即写明「替代 Phase-2 下单票据的视觉位」）换成真票据：真实 tick / 真实两侧价 / 真实估算 / outcome 行可选侧。**仍零身份、零提交、零签名**——`PredictionOrderIntent` 即 Phase-2b 的提交 seam（照 perps `vars 即下单意图 → submit(vars)` 先例）。

**不建聚合**（对齐 Addendum C）：Phase-2a 无写不变量可守，`PredictionOrderSession` 随提交路径一起生；现在建 = 空壳仪式、易长成名不副实的神对象。落码 = `domain/calculators/orderMath`（纯派生）+ `headless/useOrderDraft`（状态机）+ `headless/useTickSize`，JSX 全在 `apps/web`（ADR-0049）。

### F-2. ⚠️ 设计稿的三处数字与官方规则冲突——**以官方为准，稿只作视觉/交互权威**

mockup 喂的是静态假数据，故这三处在稿里不会暴露，但落到真市场每条都直接是钱：

| mockup | 官方规则 | 我们怎么做 |
|---|---|---|
| 限价 ±1¢ 整数步进 + `1..99` 钳位 | **tick 是 per-market 运行时值**，取值含 `0.1/0.01/0.001/0.0001`，**且实测存在 `0.0025`**（World Cup to-advance / moneyline / spreads / totals）——连官方 SDK 的 `TickSize` 联合类型都没覆盖。官方：「always fetch the tick size rather than assuming a value」、用旧 tick「your orders will be rejected」 | `GET /tick-size` 运行时取（ky + React Query，守 Addendum E-1「读面单一 ky idiom」）；步进 = ±1 tick；**禁字面量联合/常量表**；拿不到 tick → 判限价不合法，**绝不回退硬编码 0.01** |
| 「Market」= 另一种价（`price = marketCents`、`total = shares × price`） | **market 不是独立订单类型**：GTC/GTD = limit、**FOK/FAK = market**；且 **buy 按 USDC 金额（`amount`）、sell 按 shares**，limit 按 shares（`size`）——三种语义 | 单位随 `orderType × side` 翻转；market 的反向量走 midpoint **估算并明标估算**（真实成交吃 ladder，需 `/book` = Phase-2 交易面，本次不拉） |
| `no.cents = 100 − yes` 补数 | 每条腿的 No 是**独立 token 有独立真实价** | 两侧均取真实 token 价（延续 CONTEXT.md §不归一化 / §isYesNo：靠 index / 靠补数猜侧 = 静默买反侧） |

另修稿里两个 UI 谎言：**Expiration 是没有任何选项的死 chevron** → 只在 limit 渲、钉死 GTC「Never」纯文本（GTD 的三条约束——`expiration` = UTC 秒 vs v2 `timestamp` = 毫秒、须至少 3 分钟后、实际提前 1 分钟过期——在无提交时无从验证，随 Phase-2b 上）；**票据的 `outcomes/outcomeIdx/onOutcome` 是稿里从未渲染的 vestigial prop** → 砍（选中态归页面）。`sellNonce` 那个 `useEffect` 外部触发 hack 一并砍。

### F-3. 刻意的缺席（**别当成漏做**）

Sell 禁用（卖需持仓，Position 面 = Phase-2）· 无 Max（Max 唯一语义是买入力，无身份时是假数字）· CTA 不提交 · **无费用行**（v2 费只 taker 付、撮合时收，但 `fd.e` exponent 在费公式中的位置官方**未写明**，且成交前 maker/taker 身份不可知 ⇒ 现在渲任何费用数字都含臆测，与官方 UI 一致地只留 Total / To win）。

### F-4. 「一个面板复用六处」的落法：**单组件 + label-agnostic props，只接真实消费方**

稿里 `PCPredictionTicket` 被 6 个面消费（prediction-detail / -5m / -weather / sports-surface / weather-surface / esports-page），但**其中 5 个面的领域模型都还不存在**（全是 `unsupported` kind 的异构体育/电竞，Phase-1 明文从 Trending 过滤、bespoke 面 defer）。故：props 契约照稿的归一化 descriptor 形状（它本就是面板自己的 props，不是额外抽象层），`sides` 保持 **label-agnostic**（能接将来的 `Over/Under`、队 vs 队，配色靠调用方给的 `tone`、**不从 label 猜**），但**只接 event 详情页这一个真实消费方**——不为不存在的面预造 adapter（守 YAGNI）。

### F-5. 领域投影变更：一行 = 一条腿，行自带两侧

`DetailOutcomeRow` 从「单侧（只 Yes）」改为「一条 market 腿 + `yes`/`no` 两侧真实 token」，`EventDetailView` 的 `headlineName`/`yes`/`no` 收敛为 `headline`（恒 = `outcomes[0]`）。**根因**：multi 事件若面板只能钉在 headline，用户就只能买夺冠热门那一条腿，其余候选全下不了单 = 功能洞。binary 随之从「Yes 一行 / No 一行」收为**唯一一行 + 行内两侧按钮**（与稿一致）。

### F-6. 文档未写明 → 记为 spike 项（**不拍脑袋**）

Phase-2b 接提交前须实测回填，逐条已在代码注释标注：

1. **价格合法区间的开闭 / min-max tick 边界**——官方只说 "priced between $0.00 and $1.00"。现取保守 `[tick, 1 − tick]`（0/1 是退化价：白送 / 零回报），**标记为有据的保守取值、非文档事实**。
2. **shares/size 的小数位与舍入规则**——完全未写明。现不臆造协议规则：按用户所敲原样收，仅换算时作展示舍入。
3. **`mos`（最小下单量）的单位**（shares vs USDC）、以及 market buy 按 `amount` 下单时 mos 如何校验。
4. **neg-risk 是否真有价格/舍入差异**（官方只提 Exchange 地址分叉；「特殊舍入」在文档中无依据）。
5. **`fd.e` 在费公式中的确切位置**；`fd.r` / rate 表 / `tbf`(bps) 三者关系。
6. **`0.0025` tick 是否被 v2 SDK 接受**（它打破了 SDK 自己的 `TickSize` 类型）。

> 判官源：[Orders overview](https://docs.polymarket.com/trading/orders/overview)（GTC/GTD/FOK/FAK + buy-in-dollars / sell-in-shares）· [Get tick size](https://docs.polymarket.com/api-reference/market-data/get-tick-size) · [Market-makers trading](https://docs.polymarket.com/developers/market-makers/trading)（0.0025 tick）· [Fees](https://docs.polymarket.com/trading/fees) · [v2 migration](https://docs.polymarket.com/v2-migration)。

---

## Addendum 4（2026-07-16，`/grill-with-docs`：⚠️ CLOB 盘口档位序**与官方文档相反**——实测推翻文档）

Phase-2 盘口面 grill 的 spike 意外挖出一个**已在生产的静默 bug**，根因是官方文档在档位序上写错、本仓 findings/01 §3.1 照抄、解码器据此取首档。修复：`fix/prediction-book-level-ordering`。

### G-1. 事实：bids 升序 / asks 降序，**最优价在末档**

官方 [get-order-book](https://docs.polymarket.com/api-reference/market-data/get-order-book) 原文称 "bids sorted by price **descending** / asks **ascending**"。**该表述与线上实现相反。**

2026-07-16 实测（World Cup / Spain，`tick_size=0.001`），REST `GET /book` 与 WS `book` 帧**同序、且均与文档相反**：

```
bids: 0.001, 0.002, … 0.579, 0.580, 0.581   ← 升序，最优买 = 末档
asks: 0.999, 0.998, … 0.584, 0.583, 0.582   ← 降序，最优卖 = 末档
```

⇒ **两侧最优价一律 `levels.at(-1)`**。交叉验证：官方前端同刻显示 Buy Yes 58.2¢ / Buy No 41.9¢，与实测 bestAsk=0.582 / (1−bestBid)=0.419 吻合。

### G-2. 为什么它能潜伏到今天——三层掩护（**这才是可复用的教训**）

1. **守卫吃掉了症状**：取 `[0]` 得 bestBid=0.001 / bestAsk=0.999 → 价差 0.998 → 触发 `observedProbability` 的 10¢ 守卫 → 因 `book` 帧不带成交价而返回 `null`。**无异常、无错值，只有退化**。
2. **另一条帧路独腿撑住了功能**：`price_change` 帧读的是帧**自带的** `best_bid`/`best_ask` 字段（不经数组下标），一直正确 ⇒ 实时价「基本能用」，掩盖了 `book` 帧路全废。线上真实表现：**每成交一笔（`book` 全量帧必至），实时概率闪回一次陈旧 REST 快照**，直到下一个 `price_change` 救回。
3. **单测与实现共谋**：fixture 照文档的错序编造（bids 降序），与实现共享**同一个错误前提** ⇒ 恒绿。测试覆盖率在此处是**反指标**——它证明的是「实现符合我们的误解」。

### G-3. 立场：**官方文档不是此处的判官，实测是**

CLAUDE.md「业务语义一切以官方文档为准」在此**碰到边界**：文档与线上实现冲突时，**跑着的实现才是真相**（用户的钱按实现走，不按文档走）。这不推翻那条硬规则的射程——它防的是「凭训练记忆/CEX 经验类比」，而**实测恰是它钦定的兜底**（「文档没写明的边界 → 写 spike 实测」，此处推广为「文档写错的边界」同样以 spike 为准）。

⇒ 沉淀纪律：**协议读端的数组序 / 首末档语义，一律 spike 实测后落码，不采信文档表述**。相关物证与复现见 `.scratch/prediction-polymarket/findings/01-read-api.md` §3.1 / §3.1.1；反向回改的守卫写在 `marketFrame.bestPrice()` 注释里。

## Addendum 5（2026-07-17，Phase-2 盘口面落地：**设计稿的三处语义是逆向失误，以官方实测为准**）

盘口面（`PredictionOrderBook` + `/book` ACL + WS 维护 + 壳视图）落地时实测确认的语义。**Addendum 4（档位序）不在此重复**——本条只补盘口语义。术语见 [`contexts/prediction/CONTEXT.md` §PredictionOrderBook](../../contexts/prediction/CONTEXT.md)。

### H-1. 三处语义（每条附实测数字）

| # | 语义 | 实测证据 |
|---|---|---|
| 1 | **TOTAL = 从最优价起【累计】notional**（Σ price×shares），非本档金额 | 官方前端 asks 侧连续三档：`58.2¢ 19,453.04 $11,321.67` / `58.3¢ 31,828.37 $29,877.61` / `58.4¢ 13,138.51 $37,550.50`。**逐档差恰为该档 `price×shares`** ⇒ 累计。若按本档金额算，第二档应是 $18,555.94，与显示的 $29,877.61 对不上 |
| 2 | **深度条分母 = 该侧【全量】notional**，且**两侧各自独立** | 官方 CSS 变量 `--total-ask-value` = **16,669,019.89**，而当时显示行 TOTAL 最大仅 **2,832,207.25** —— **差一个量级** ⇒ 分母不是显示切片之和。且 `--total-bid-value`（**7,167,597.90**）与之不同 ⇒ 两侧不共享 max。另加 **2% 底宽**保证小档可见 |
| 3 | **粒度 = 原始 tick，不聚合** | 实测 tick `0.001` 的市场逐档渲染 `58.3¢`；tick 实测存在 `0.0025`（Addendum 3）⇒ **价格显示精度必须从 tick 派生，不写死** |

⇒ **投影必须先在完整 ladder 上求该侧总量、再切 top-N 档，顺序不可颠倒**（先切再求和 = 分母错成切片之和）。

### H-2. ⚠️ 设计稿那三处是**逆向失误**，不是设计决策

`docs/design-system/mockups/Sigla/pc/prediction-detail-weather.jsx` 的 `WXDBook` 算的是：本档 `px×sh`（TOTAL）、本档 `sh/maxSh`（条宽）、**两侧共享 `maxSh`**。三处都与官方相反。

**为什么它骗过了第一轮审阅**——**它用错公式生成了配套的假数据，所以整幅图自洽**：随机 `sh` 喂进「本档比」得到参差锯齿，看上去像个正常盘口，没有任何内部矛盾可供发现。⇒ **稿的自洽性不能当语义正确的证据**；能证伪它的只有官方实测数字（H-1）。

### H-3. ADR-0061 两轴分治在本面的落法

- **结构照稿**：行高 / 三列列宽 / 滚动区 / 圆角 / 语义色（卖档跌色、买档涨色）/ Last-Spread 分隔条。
- **语义照官方**：H-1 三条。
- ⚠️ **预期后果，验收时别当回归**：真数据 + 累计公式 ⇒ 深度条是**单调平滑的楔形**（累计量单调不减）。稿上那种**参差锯齿**是「随机假数据 × 错误公式」的产物，**真实数据下不可能出现**。看到楔形是对的。

### H-4. `price_change` 是 **market 级**帧

一条 `price_change` 帧的 `price_changes[]` 可**同时携带同一 market 两侧 token 的变更**——实测只订 Yes 也会收到 `asset_id` = No 的 change ⇒ **解码必须按 `asset_id` 分组**，否则会把对侧的挂撤单落进本侧 ladder。

### H-5. Last 的数据源：**REST 的 `last_trade_price` 方向不可知，只认 WS 帧**

- ❌ **REST `/book.last_trade_price` 不可用**：两侧 token 恒返回**同一个未归一的值**，且该值按「当时被成交的那个 token」计价。实测 Argentina：**Yes 盘口纹丝不动**的情况下该字段从 `0.584`（彼时 No 的 ask）跳到 `0.417`（Yes 的 ask）⇒ 单看该字段无法判断它属于哪一侧，**连「取补数」都无从谈起**（补的对象方向未知）。⇒ ACL **刻意不映射该字段**，别加回来。
- ✅ **WS `last_trade_price` 帧带 `asset_id` ⇒ 计价方向自证**。本侧帧直接用；对侧帧取补数 `1−p`（同一笔成交 YES@p ≡ NO@1−p，CTF 精确）。
- **必须同时看两侧、取较新的那笔**：实测**某一侧可能长时间零成交帧**（12 分钟观测 Spain：YES 9 条 / NO **0** 条，而 NO 侧 `book` 帧收到 10 条 ⇒ channel 是通的、不是订阅漏了）。但**不能因此认定「成交恒记在 Yes」**——findings/04 §2.2 的 Argentina 样本恰恰指向 No 侧成交会发生。⇒ 取两侧较新 + 对侧补数是**唯一对两种情形都成立**的做法。
- **官方对照坐实**：同刻官方 Yes tab `Last: 58.4¢` / No tab `Last: 41.6¢` —— **精确互补**，与本仓实现语义一致。
- **代价**：冷启动无 Last（首笔 WS 成交帧之前显 `—`）。接受——REST 那个字段救不了场。

证据：`.scratch/prediction-polymarket/findings/04-orderbook-last-trade-price.md`（含 12 分钟观测脚本 + 原始日志 + 官方对比复现步骤）。

### H-6. REST 首帧不是可选项（架构约束，别「优化」掉）

`book` 帧只在「订阅时 `initial_dump` / 成交后」触发，而详情页各行两侧 token **早被实时概率订上** ⇒ 盘口挂 handler 时命中既有 channel、transport **一个字节都不发**、拿不到 `initial_dump`。**冷启动只能由 REST `/book` 给**（tick 也顺带白拿，省一次 `/tick-size`）。

配套的**双向竞态守卫**（两半缺一不可）：
1. 早于当前 ladder 时刻的 delta 丢弃（domain `applyPriceChanges` 自带）；
2. **迟到的快照不得覆盖更新的 ladder**（feed 层补）；
3. **播种前的 delta 一律丢**——落在空 ladder 上会凭空造出一本残缺假账，且其时刻**新于**随后到达的 REST 首帧 ⇒ 第 2 条守卫会反过来把真首帧当陈旧丢弃，面板永久停在假账上（**实现时真发生过**，浏览器实测现象 = 展开只显 1 卖 1 买）。判据取「已有快照」而非「非加载态」——REST 失败态同样没 base。

REST 与 WS 时间戳**同一时钟同一单位**（13 位 ms 串，实测坐实）⇒ 可直接比大小。

---

## Addendum 6（2026-07-17，`/grill-with-docs` + `/domain-modeling`：Phase-2c「My Predictions」只读账户面）

一场 `/grill-with-docs` 会话照 `docs/design-system/mockups/Sigla/pc/prediction-mine.jsx` 核了 Polymarket Data API，并跑了一次**实测闸**（凭证 [`FINDINGS-data-api-semantics.md`](../../.scratch/prediction-my-predictions/FINDINGS-data-api-semantics.md)：500 持仓 / 2000 activity / 链上 `eth_getCode`）。判官 = docs.polymarket.com + 实测。定下 **Phase-2c = 只读账户面，停在 L2 鉴权墙前**。

### I-1. 范围：Phase-2c = 只读持仓查看器，**零鉴权、零写路径**

决策 4 的 Position 面（「My Predictions」，prediction-local、**不并 portfolio**）兑现为一个**只读**面：Data API 全公开免鉴权，只认一个地址参数 ⇒ **本面不引入任何鉴权、不碰写路径**。

⚠️ **诚实定性**：Phase-2b 未落地 ⇒ Sigla 用户在 Polymarket 上下不了单 ⇒ **本面对当前真实用户结构性恒空**。它是为 Phase-2b 铺的管道，价值在那天兑现；**今天的可验证性由 dev 地址覆盖提供**（I-2）。这不是遗漏，是刻意接受的排期代价。

### I-2. 地址 = **seam，不押注 ticket 09**（本 Addendum 最核心的决策）

**实测推翻了一个前置的问法**（FINDINGS §3）：`user` 参数**接受任意地址**，返回的就是该地址持有的 ERC1155 outcome token——EOA 完全可用（vitalik 的纯 EOA 亦可查出持仓）。**不存在「必须传 proxy」这回事。**

⇒ 「EOA 还是 proxy」是个**错误的问题**。真问题是「**用户的 token 存在哪个地址**」，而那取决于 signature type（type 0 = EOA 自持 / type 3 = deposit wallet 自持）——**正是 ticket 09 的裁决对象**。

因此：

- **地址解析收敛为一个 seam** = `usePredictionIdentity()`（prediction 自持，对齐决策 6「deposit-wallet 地址解析全在 prediction」）。当前返回 `useMasterAddress()`（EOA），**正确性压在 ticket 09**，代码内注释标明。
- **术语用中性词 `PredictionAccount`**，**刻意不叫 `depositWallet` / `proxyWallet`**：前者把 ticket 09 的赌注焊进词汇（走退路② = 裸 EOA 时根本没有 deposit wallet），后者与官方 type-1 `POLY_PROXY` 仅差大小写、必被误读。
- **dev 覆盖 `VITE_POLYMARKET_DEBUG_ADDRESS`** 是**常驻设施非一次性 hack**：本面 90% 的正确性（ACL 边界 / 读模型 / 派生）不依赖「谁的地址」，用真实 whale 地址即可**今天就验到真数字**；否则整个 ACL 的正确性要压到 Phase-2b 才暴露。

> 🔴 **`proxyWallet` 响应字段是个谎**：实测三次 `echoed == queried`（含 `0x…0001`）⇒ 它只是**查询参数的纯回显**，不是服务端告知的任何事实，**更不代表该地址是 proxy**。ACL 边界**必须**改名为 `PredictionAccount`。

### I-3. 「凡要 L2 鉴权的，本轮全缺席」——一条判据，三处应用

Data API 公开免鉴权；用户挂单与余额在 **CLOB L2 鉴权墙**后（五个 `POLY_*` HMAC 头，且 `/balance-allowance` **无 `user` 参数**、地址从 API key 反推 ⇒ **结构上服务不了任意地址**）。⇒ 划一条干净的线：

| 缺席项 | 为什么 | 何时点亮 |
|---|---|---|
| **Cash 卡** | 无任何公开余额路由；`/balance-allowance` 要 L2 且不收 `user`。**链上也非坦途**——实测 whale proxy 的 USDC `balanceOf` = **0**（500 持仓却不留闲置 USDC）⇒ 不存在「查 balanceOf 就是 Cash」的口径 | Phase-2b（L2 鉴权就位后可读本人） |
| **Orders tab** | 用户挂单只有 CLOB `GET /data/orders`（L2）。且稿子空状态文案「Place one from any market to get started」**当前是句谎话**——Phase-2a 的 CTA 明文不提交 | Phase-2b |
| **Deposit & Withdrawal tab** | `/activity` 的 `DEPOSIT`/`WITHDRAWAL` 是**合法 enum**（`BOGUS_TYPE`→400、它们→200+空），但 **30+ 地址扫描 0 命中**（FINDINGS §5）。是「只对 deposit-wallet 流记账」还是「已废弃」**无法证伪** | 待 ticket 09 出真 deposit wallet 后**复验** |

**判据**：一个当前无论如何填不满的槽，渲出来就是对用户的承诺违约。渲 `—` 比不渲更坏——它承诺「将来会有」，而我们说不清何时。（沿 `PredictionPage` 的 `ActivityState` 既有教条：该 docblock 就是来杀「fallback 到假设计数据」的。）

⇒ **本轮交付 2 个 tab**（Positions / History），而非稿子的 4 个。

### I-4. 统计卡：**稿子的 4 张有 2 张不可能、1 张是重复**

| 稿子 | 裁决 |
|---|---|
| Portfolio | ❌ **砍**：官方无「持仓+现金」合计口径，`/value` 返回的就是持仓市值 ⇒ 照做 = 同一个数印两遍 |
| Today's PnL | ❌ **砍**：`/v1/leaderboard?timePeriod=DAY` 的 `pnl` 官方只写「Profit and loss for this trader」（含不含未实现 / 滚动 24h 还是 UTC 零点，**全未定义**），且**全 spec 无地址维度净值时间序列** ⇒ **% 无分母** |
| Position Value | ✅ `Σ currentValue` |
| Cash | ❌ 见 I-3 |

**替换为三张实测坐实的**：`Position Value`（`Σ currentValue`）/ `Unrealized PnL`（`Σ cashPnl`，%= `Σ cashPnl ÷ Σ initialValue`）/ `Realized PnL`（`Σ realizedPnl`）。

**为什么敢改稿**：沿 Addendum 5 立的判例——**稿子是视觉与功能范围的权威，但对场馆语义的假设与官方现实冲突时，官方赢**。Cash 不是「还没做」，是画稿的人不知道那条边界。

**市值只认 `Σ currentValue`、不调 `/value`**：一个数一个源。`/value` 是第二真相源，迟早与行内数打架（同 I-5 的判据）。

### I-5. `curPrice` = **裸中价** ⇒ 禁 WS 本地重算（实测坐实既有教条）

实测 6 个 asset 同时比对 CLOB `/midpoint` `/last-trade-price` `/price?side=`：**6/6 精确命中 midpoint，0/6 命中 last-trade**（FINDINGS §2）。

⇒ `curPrice` 与 `/prices-history` 的 `p` **是同一个量族**，§`p` 那条教条在本面**同样成立**：`currentValue` / `cashPnl` 全部**按中价标记** ⇒ **禁止拿 WS 成交帧本地重算市值**，否则「中价口径的盈亏」与「成交价口径的市值」拼成一行互相矛盾的数。

**实时性走定时重拉**（React Query `refetchInterval`，起手 15s；`/positions` 限流 150 req/10s，毫无压力）。

> 刻意不选「WS 只驱动当前价一列、市值仍走 API」——那**最危险**：同一行里价格实时跳、市值是 15s 前的快照，用户会自然拿这个价乘 shares 然后发现对不上我们印的 Value。**两个数各自都对，摆在一起就在撒谎。**

### I-6. 取数：显式全量，**拒绝一切静默截断**

- **`sizeThreshold=0` 必传**：官方默认 **1**，**静默隐藏** <1 share 的碎仓。（⚠️ 此条**文档声明、本次未实测**——未找到 <1 share 样本，见 FINDINGS §未决 4。）
- **`limit=500` 续拉至不满为止**：实测主 whale **恰好返回 500** ⇒ 「满页」与「被截断」不可区分是 offset/limit 的固有盲区。撞 `offset` 顶（10000）**响亮报出**，不假装那是全部。
- **含 `redeemable` 行、不给兑付动作**：那是用户真实拥有的钱，滤掉 = 赢钱的用户发现仓位凭空消失（最坏的一类 bug：不报错、数字自洽、就是少了）。兑付是链上写操作 ⇒ Phase-2b 之后。⚠️ **`redeemable` 本次 0 样本、形状未验证**，落码前须补。
- **不接 `/closed-positions`**：字段集不同（无 `currentValue`/`cashPnl`）⇒ 硬塞同表要造两种形状的联合读模型 = 为不存在的需求造抽象。已结算痕迹在 History 的 `REDEEM` 行里本就有。
- **History 源用 `/activity` 而非 `/trades`**：后者 `takerOnly` **默认 true**，**静默隐藏 maker 成交**，且无 SPLIT/MERGE/REDEEM。
- **筛选要诚实就必须握全集**：官方**无按盈亏筛选的服务端参数** ⇒ All/Profit/Loss 与四卡 `Σ` 聚合都要求全量在手。分页会让筛选与统计**同时**失真。

### I-7. 数值语义：实测钉死（官方零描述）

官方 OpenAPI 对这些字段是**裸类型零描述**。500 行全量验证（FINDINGS §1）：

| 等式 | 违反 | 结论 |
|---|---|---|
| `currentValue == size × curPrice` | 0/500 | 恒等 |
| `cashPnl == currentValue − initialValue` | 0/500 | **`cashPnl` = 纯未实现**，不含已实现 |
| `percentPnl == 100 × cashPnl ÷ initialValue` | 0/499（余为 4dp 舍入） | 🔴 **单位是百分数不是分数** |
| `initialValue == size × avgPrice` | **346/500** | 🔴 **`avgPrice` 是 4dp 展示值，禁反算成本**；`initialValue` 权威 |
| `size == totalBought` | 23/500 | `totalBought` 累计买入 / `size` 当前持有 |

**全部数值是 JSON float** ⇒ ACL 边界一律 `safeBN` 归一（同 Addendum E：精度在我们碰到它之前已定，这不是我们能选的）。

### I-8. `/activity` 每 type 字段形状**极不均质**（实测，官方未写明）

- `REDEEM` / `MERGE`：**无 `outcome` / `price` / `asset`**（只有 `conditionId` + `outcomeIndex`）⇒ 稿子的 Price 列对它们必然空、无法显示 Yes/No、无法定位 token。`REDEEM` 有 **18/153 行 `size`=`usdcSize`=0**（输家侧兑付 $0，**合法行非脏数据**）。
- `REWARD` / `MAKER_REBATE` / `TAKER_REBATE`：**连 `title` / `conditionId` 都没有** ⇒ **账户级入账、无市场**，稿子那套「缩略图 + 市场名 + outcome」的行**根本套不上**。
- `SPLIT` / `CONVERSION` / `YIELD` / `REFERRAL_REWARD`：enum 合法但 **0 样本** ⇒ **不为没见过的形状写排版**，走通用兜底行（type 标签 + 金额）+ 记录在 FINDINGS。给没见过的数据猜排版 = 写必然错的代码。
- 🔴 **`isCombo` 文档有、2000/2000 行实际 absent** ⇒ 禁止依赖（读它恒 `undefined`）。反向：**`eventId` 响应里有、spec 没列**。
- **虚惊澄清**：无过滤 feed **不漏 type**——2000 行只见 3 种是因为该 whale 2000 行仅覆盖 **~2.4 小时**，带 `start=` 复查坐实。

**History 收全 type**（`DEPOSIT`/`WITHDRAWAL` 除外，见 I-3）：这些是用户真金白银发生过的事，**无资格替他隐藏**——同 `sizeThreshold` / `takerOnly` 一条判据。

### I-9. 动作面：**名字必须兑现**

稿子每个控件追落点后：**Deposit / Withdraw**（无桥，决策 6「实现属 Phase 2 之后」；壳里现成的是 **HL 的桥**，另一条链另一个资产，接过来就是错的）· **Sell / Close**（稿里本就只是跳详情页，**却跳去一张 Sell 被禁用的票据**，且与市场标题跳同一处 ⇒ 同一跳转印三遍、两个挂着做不到的动作名）· **Share**（无定义目标）· **Settings**（无目标）—— **全砍**，Action 列随之消失（表 6 列 → 5 列）。

**留下的唯一动作 = 行→详情页跳转**，这是本面唯一能兑现的。等 Phase-2b，Sell 从这里回填票据才配叫 Sell。

### I-10. 其余实测约束

- **`outcome` label 含 `Over`/`Under`/队名**（分布 No 109 / Over 101 / Yes 99 / Under 77 / 队名若干）⇒ **禁从 label 猜 Yes/No 配色**（坐实 §OutcomeToken「label 是任意字符串」；稿子的 `p.outcome === 'Yes' ? 'up' : 'down'` 是错的）。
- **`icon` 空串占 113/500（23%）** ⇒ 缩略图**必须**兜底，不能假设有图。
- 🔴 **错地址 = 静默空**（HTTP 200 + `[]`，不报错）⇒ 接错身份的表现是「页面空着」而非「页面炸了」。UI 须能区分「真没持仓」与「地址接错」，否则 bug 永久潜伏。
- **CLOB 对非浏览器 UA 返 403**（Cloudflare）——仅影响脚本实测，浏览器内无碍。
- **`negativeRisk` 占 190/500 / `mergeable` 243/500** ⇒ 读端均不消费（沿 §不归一化）。

### I-11. 落点与分层（守 ADR-0007/0009/0049/0053）

`contexts/prediction`：`infrastructure/data-api/`（client + dto + fetch + map，**`safeBN` 归一 + `proxyWallet→PredictionAccount` 改名**）· `domain/entities/PredictionPosition` · `domain/positionsSummary`（`projectPositionsSummary`，按 `currentValue` 降序——官方默认 `sortBy=TOKENS` 是按 share 数，会把 1000 股 @1¢ 排在 10 股 @90¢ 前，对持仓视图无意义）· `headless/hooks/{usePredictionIdentity,usePredictionPositions,usePredictionActivity}` · `index.ts` 增补 PL。JSX 全在 `apps/web/src/pages/prediction/mine/`，路由 `prediction_.mine.tsx` → `/{locale}/prediction/mine`。

- **入口 = `PredictionPage` 头部控件**，**刻意不进全局 `AccountPopover`**：`CTAReady` 只在 `SessionState.kind === "Ready"`（= **HL agent approve 完成**）时渲染 ⇒ 挂进去 = **把只读 Polymarket 面门控在 Hyperliquid 交易就绪背后**，直接违 ADR-0013 与 `useMasterAddress` docblock（只读查询不等 `TradingSigner`）。且本面是 Polymarket 专属（决策 4 不并 portfolio），入口不该横跨全站。稿子说「dropdown」但**只有一项** ⇒ 做按钮，有第二项再升级。
- ⚠️ **已知并接受的路由代价**：`/prediction/mine` 与 `prediction_.$eventSlug` 同层竞争，TanStack 静态段优先 ⇒ **万一 Gamma 出 slug 恰为 `mine` 的事件会被永久遮蔽且无法探测**。换任何静态段同理（除非离开 `/prediction` 前缀，那样面包屑层级与 URL 归属就断了）。**已在路由文件注释标明根因**，不让它将来变成诡异 bug。
- **隐私眼睛复用 `@sigla/trade-settings` 的 `useHidePnl`**：两个都叫「藏数字」的独立开关是最差解；隐私是用户级偏好，该跨页一致。（认其名偏窄，改名不在本次范围。）
- **Profile 头**：地址 + copy 保留（`shortenAddress` + toast，照 `PopoverFrame`）；渐变头像**作装饰**保留（不声称是抓来的）；**handle「forsigner」砍**——源是 Gamma profiles（本 ADR 标 defer），具体人名编不得。
- **状态**：`SignedOut` → 连接 CTA；`Initializing`/`Preparing`/`Resolving` → 骨架**绝不闪 CTA**（ADR-0055 Addendum）；`NeedsApproval` **照常出数**（只读不等 signer）。加载/错误/空照抄 portfolio 的 `ActivityState`。
- **测试**（ADR-0051 低层优先）：mapper / entity / summary 单测（`safeBN` 归一 + 上述五条等式 + `percentPnl` 百分数单位是重点）· hook `*.integration.test.ts` · **不上 e2e**（无 WS、无写路径）。

### I-12. 与既有决策的关系

不改决策 4（Position 面 prediction-local、不并 portfolio）· 不改决策 6（身份/签名 seam 全在 prediction；本 Addendum **加强**其地址解析归属，并把「地址种类未定」显式建模为 seam）· 不改 Addendum 2（`clob-client-v2` 只服务 authed 写；**本面零鉴权 ⇒ 不碰 SDK**，读走 `ky`+React Query 沿决策 5 与 ADR-0011）。

---

## Addendum 7（2026-07-21，crypto up/down 盘口面：**盘口终结是服务端事实**；`/trades` 三处参数陷阱）

> 沿 Addendum 4 已确立的本域纪律——**协议读端的语义一律 spike 实测后落码，不采信文档表述**。
> 本轮实测证据全文见 `.scratch/prediction-updown-order-book/FINDINGS-updown-book.md`（§E · §I）。

### A-7.1 🔴 `/book` 对已终结的 token 返 **HTTP 404**——且这是判据的**唯一**真相源

```
GET /book?token_id=<已结算 token>
→ 404 {"error":"No orderbook exists for the requested token id"}
```

`endDate` 之后**分两段，必须分开对待**：

| 阶段 | `/book` | 该怎么渲 |
|---|---|---|
| 已到期、**未**结算 | **200 且有真内容**——asks 侧归零、bids 最优档堆出 `848,063.73 shares @ 0.99` 的清算墙 | **照常渲 ladder**（`bestAsk = null` ⇒ `spread = null`）。这段盘口真实且信息量很大 |
| 已终结 | **404** | 明确的终结态文案，**不出 Retry** |

⚠️ **不能拿客户端倒计时当判据**（会抹掉上面那段清算墙），**也不能拿 Gamma 的 `closed` 当判据**：
实测存在 `closed=false` 而 `/book` 已 404 的组合（`btc-updown-5m-1784563200`）⇒ **Gamma 的 `closed`
与 CLOB 的盘口存续不同步**。盘口是否还在，只有 `/book` 自己知道。

**修掉的既有线上 bug**：`BookStatus` 原只有 `loading | ready | error`，REST 首帧的失败处理把一切失败
归为 `error` ⇒ **任何已结算市场**（binary 亦然，非 updown 引入）进详情页都显示「取数失败」+ 一个
**永远点不成功的 Retry**。现 ACL 分流 404 → `BookNotFoundError`，feed 落第四态 `ended` 并退订 WS。

### A-7.2 🔴 `orderPriceMinTickSize` **非窗口常量**——禁止缓存 tick

同一 updown market：live 窗口 `0.01`，**窗口结束后同一字段变成 `0.001`**（在 Gamma `closed` 翻转
**之前**就已变，⇒ tick 在**窗口结束**时翻转，不是在结算时）。价格显示精度由 tick 派生
（tick 0.01 → `55¢`；tick 0.001 → `19.9¢`，与官网逐字对齐）⇒ **tick 必须每次从服务端当前响应派生**，
任何缓存或硬编码回退都会导致精度显示错误。

### A-7.3 updown 两侧 book 逐档精确镜像——但**不构成**用 `1−p` 推导对侧的许可

实测两侧价互补、size 相等、`timestamp` 同值；`outcomes` 是 `["Up","Down"]` 而非 `["Yes","No"]`、
`negRisk=false`、`minOrderSize=5`。镜像成立只是**一个市场一瞬的观测**，样本不足以支撑推导。
**各取各的 book 这一决策不变**（守 CONTEXT.md §不归一化 / §isYesNo）。

### A-7.4 🔴 Data API `/trades` 的三处参数陷阱（`Last` 冷启动播种的前提）

用于给盘口分隔条的 `Last` 做冷启动播种——`/book.last_trade_price` 两侧恒同值、方向不可知，
不可消费；5 分钟窗口下不播种则整个窗口大概率一直显 `—`。

1. **🔴 `asset` / `asset_id` 参数被静默忽略。** 传了**不报错、不过滤**，直接返回**全站成交 firehose**
   （实测同一次查询里混着网球赛、Ballon d'Or、别的 updown 窗口）。⇒ **只能按 `market=<conditionId>`
   过滤**。这是本域最危险的一类坑：写错参数名的失败模式是「静默返回看起来像数据的错数据」，
   会把别的市场的成交价渲成本市场的 `Last`，且测不出来。
   **对分层的直接后果**：播种的查询键是 conditionId，故 `conditionId` 须从 Gamma 投影
   （`DetailOutcomeRow` / `UpDownDetailView`）一路铺到 `usePredictionOrderBook`。
2. **🔴 `takerOnly` 默认 `true` 在市场级确实丢帧。** Addendum 6 I-8 对账户面的警告**同样适用于市场级**
   ——「每笔成交都有 taker 侧所以市场级不丢帧」这条推理被实测推翻：

   | 窗口 | `takerOnly=true`（默认） | `takerOnly=false` |
   |---|---|---|
   | `btc-updown-5m-1784563800` | n=7，最新 ts `1784563054` | n=26，最新 ts `1784563368` |
   | `btc-updown-5m-1784563200` | n=73，最新 ts `1784563138` | n=100，最新 ts `1784563503` |

   **默认值下的「最新成交」比真实最新旧 314 / 365 秒**——比整个 5m 窗口还长。用默认值播种得到的是
   上一个窗口的成交价：**错得像对的**，比显 `—` 更糟。⇒ **必须显式传 `takerOnly=false`**。
3. **🔴 时间戳是 10 位「秒」，`/book` 与 WS 是 13 位「毫秒」。** 两者**不同源**⇒「种子不覆盖更新的
   WS 帧」的守卫**不能直接比大小**，必须先 `×1000` 归一（归一点收在 ACL 单点）。
   秒级精度意味着归一后有最多 999ms 的向下取整误差 ⇒ 守卫取保守方向：**同刻让 WS 赢**。

**方向可知**（本 spike 的核心判据，通过）：每行带 `asset`（= clobTokenId 原值），按 `market` 过滤后
100% 命中该 market 的两个 token 之一，`price` 以该 asset 自身计价。
⚠️ **不要用 `outcomeIndex` 判方向**——实测它在 firehose 查询下恒为哨兵值 `999`。

**已终结 market 的 `/trades` 仍返 200 + 完整历史**（与 `/book` 的 404 **不同调**）⇒ 播种闸取
「盘口已确认 `ready`」而非「非 `ended`」，否则会在「该盘已结束」的面板上显示一个看似实时的陈旧成交价。

---

## Addendum 8（2026-07-21，盘口高频渲染：**合并发布（A 档）定案，worker 方案不启动**）

> 沿 Addendum 4 / 7 的本域纪律——**性能判断一律 profile 实测后落码，不按代码形状猜热点**。
> 完整实测在 [`.scratch/prediction-updown-order-book/FINDINGS-updown-book.md` §J](../../.scratch/prediction-updown-order-book/FINDINGS-updown-book.md)。

**问题**：盘口面上线后主线程 script CPU 58%、档位数字晃眼，观感明显不如官网。

**上游是不可避免的 firehose**：Polymarket market channel 实测 **472 帧/s、帧间隔中位数 1.2ms**，
且**服务端没有降频旋钮**——`level`(1/2/3) 五条 socket 并发实测对流量无结构性影响，
`custom_feature_enabled` 只**增发** `best_bid_ask`、不削减 `price_change`（§J-5）。
官网收的是**同一条流**（357/s），差别只在**它在 Web Worker 里解码**（§J-4）。

**决策：在 feed 层合并发布（rAF-latest + 150ms 上限），不搬 worker。**

判据是 Profiler 自时间（§J-2）：热点全在**发布侧**（React 元素创建 ~13% + BigNumber ~3.7%），
`applyToSide` / `sort` / `mapBook` / `JSON.parse` **在 top28 里一个都没有**。worker 买到的主要是
223 KB/s 的 parse，对当前画像是个位数百分点，代价却是 `PolymarketTransport` 跨线程 + 结构化克隆
边界 + 测试策略重写。**150ms 不是拍脑袋**：官网盘口 DOM 提交实测 6.2 批/s ≈ 160ms，是本轮唯一有
外部参照的常量。

**实现上的两条硬约束**（不处理就是静默 bug，均已由集成测锁住）：

1. **🔴 delta 必须落在「未发布的最新账」上。** 发布一旦被节流，一个 150ms 窗口内会到数十条 delta；
   若照旧 `applyPriceChanges(store.getState().ladder, …)`，它们会**全叠在同一个陈旧 base 上**、
   后一条覆盖前一条 ⇒ **静默丢单**。正解：feed 内部持一份 working state，delta 打在它上面、
   把它 push 给合帧器；**`applySnapshot` 的迟到守卫、`retry` 的态判据、成交的时刻守卫也一律改读它**。
   凡「读回自己刚写的状态」的守卫，在引入节流后都是同一个 bug 的不同面。
2. **合帧器仍由 rAF 驱动**：窗口未满时**再排一帧继续等**，不换 `setTimeout`——后台标签页自动冻结
   是合帧层的立身之本，不能为了更准的节流丢掉。

**结果（成对复测，同一窗口切实现，§J-8）**：script CPU **52.7% → 4.9%**、DOM 提交 **425 → 8.9 批/s**、
长帧 23 → **0**、帧率 47.8 → 59.5 fps。**低于官网的 17.1%。**

**🔴 升级触发条件（写死）**：若后续复测主线程 script CPU 回到 **>25%**，则本决策作废、升级为
worker 方案（届时目标值已知 = 官网 17.1%）。本轮**未触发**。

**明确不做**（证据不支持；投机性复杂度也是债）：ladder 换 Map / 免每-delta 重排序（Profiler 里
根本不是热点）· 投影上提写侧 / `useStore` 补 selector（~7/s 下无收益）· 拆 `OrderBookLadder` 的
滚动锚定 `useLayoutEffect`（强制 layout 是**症状**，随发布频率自愈，实测 437 → 97 次/10s 坐实）。

**不改**：决策 3（`PolymarketTransport` 仍是 context 私有单一 transport，仍在主线程）·
Addendum 4（档位序）· Addendum 5（盘口语义）· Addendum 7（终结态四态）。合并发布是**发布侧**的
一层，不动解码与领域语义。

---

## Addendum 9（2026-07-21，updown 标的价格图：**WS 例外扩为「每协议面一条」**；**异源历史主动不用**）

> 沿 Addendum 4 / 7 / 8 已确立的本域纪律——**协议读端的语义一律实测后落码，不采信文档表述**
> （本轮是第 4 例：文档写心跳 5s、实测 30s）。
> 完整实测证据见 [`.scratch/prediction-updown-chart/`](../../.scratch/prediction-updown-chart/README.md)
> 的四份 findings + 28 张截图 + 可复跑 WS 探针 `ws/`。
>
> **与既有 Addendum 的关系**：本条只涉及 crypto up/down 详情页的**标的价格图**这一新面，
> **不重复也不修改** Addendum 4（档位序）/ 5（盘口语义）/ 7（盘口终结四态）已立的盘口语义，
> 也不动 Addendum 8 的发布侧合帧决策（新 feed 直接沿用其 publisher 出口）。

### A-9.1 prediction 的 WS 例外从「一条」扩为「**每个协议面一条**」

ADR-0008 的铁律是「唯一 WS 连接」，决策 3 已为 prediction 开了一个例外
（CLOB market channel = `PolymarketTransport`）。本轮开**第二条**：Polymarket RTDS 行情频道
（`wss://ws-live-data.polymarket.com`，topic `crypto_prices_chainlink`）。

这不是偷偷加一条连接，而是**显式调整例外的射程**：判据从「prediction 一条」改为
「**prediction 的每个协议面一条**」。两条 transport 在四个维度上是不同的协议面：

| 维度 | CLOB market channel | RTDS 行情频道 |
|---|---|---|
| host | `ws-subscriptions-clob.polymarket.com/ws/market` | `ws-live-data.polymarket.com` |
| 订阅报文形状 | `{assets_ids, type:"market", initial_dump}` 平铺 | `{action:"subscribe", subscriptions:[{topic, type, filters}]}` 嵌套，`filters` 是**不透明 JSON 字符串** |
| 心跳 | 10s PING | **~30s** PING（🔴 文档写 5s，两轮独立抓包都是 30s） |
| refcount 主键 | `clobTokenId`（assetId） | `symbol`（`btc/usd` 形态） |
| 连接：订阅基数 | **1 : N**（单 socket 承载全部 token，动态增删） | 🔴 **1 : 1**（见 A-9.3——单 socket 只认一个 symbol） |

**不抽公共基类**：只有两个实例，且上表四行没有一行是共形的——强行抽象只会得到一个
「参数化到只剩 `new WebSocket`」的空壳，把差异全推给调用方（rule of three 未达）。
第二条 transport **镜像**第一条的 refcount fan-out + 指数退避重连 + 重连重订阅**形态**，
但各写各的。**唯一真正复用的是 socket 缝**（`createSocket` 工厂 + 最小 socket 面）——
它本就协议无关，只是名字曾绑死 market channel，本轮改中性名 `PolymarketSocket`。

🔄 **这条是可推翻的**：出现**第三个**协议面时重新评估——届时 rule of three 达成，
抽公共基类的证据才成立。

### A-9.2 🔴 异源历史「**主动不用**」——这是决策，不是遗漏

官网前端有 `polymarket.com/api/crypto/price-history`：能查、有数据、**直播窗口也能查**、
返回任意区间——正好补上我们只有 60 秒回填所缺的那段。**我们不用它。**

**证据（数值指纹，非推断）**：

> `price-history[t] ≡ crypto_prices/BTCUSDT[t+60s]`，两个独立样本**精确到分**。

⇒ 它是 **BTCUSDT 源**，而我们的 Price to Beat 与**结算判据**是 **Chainlink**
（该市场 Rules 原文：`The resolution source for this market is information from Chainlink,
specifically the BTC/USD data stream`，截图 22 书证）。两源持续背离 **$50–85**。

**混用的后果不是抽象的**——官网自己就在这么做（直播画 Chainlink、结算画 BTCUSDT），
其结果是 `screenshots/20-15m-settled-coldload.png` 里**整条曲线（65444–65521）没有一个点碰到
`Price To Beat` 虚线（65438.28）**。而这一页的全部语义就是「终点有没有越过起点线」。
⇒ 照抄官网在这里**反而更差**。Sigla 两态统一用 Chainlink，比官网自洽。

**「那为什么不干脆两处都用那个异源？」**——不能。Price to Beat 与结算判据由官方 Rules
**钉死在 Chainlink**，那是链上结算的事实，不是我们可以选的显示口径。可换的只有曲线源，
而换了曲线源就等于制造上面那个 bug。

**直接后果**：已结算窗口**冷加载不补画曲线**（热停留时内存里的冻结 buffer 照常保留）。
理由**不是「拿不到」，是「拿得到但不能用」**——不写在这里，下一个人看到这个可用的 endpoint
一定会以为我们漏了。

顺带排除的第二条替代路：`api.perpetuals.polymarket.com/v1/info/klines` 有 CORS、有文档、免鉴权，
但它是 perps **成交价**聚合，且 `bar.open` 实测**不是开盘价，是「窗口内第一笔成交，无论第几秒」**，
误差 +10~18 USD ⇒ **会直接判错涨跌方向**。详见 `.scratch/prediction-updown-chart/04-klines-rejected.md`。

### A-9.3 🔴 实测裁决：**一条 RTDS 连接只认一个 symbol**（文档的多符号示例是错的）

本条进 grilling 时是「文档与社区实测直接矛盾」的未决项——官方文档给了多符号 `filters` 示例，
社区实测称单连接仅 1 symbol。**实现前实测掉了**（探针 `.scratch/prediction-updown-chart/ws/`）：

| 报文 | 实测结果 |
|---|---|
| 先订 `btc/usd`，8s 后在**同一 socket** 再订 `eth/usd` | btc 更新帧从 8/8s **停到 30s 内仅 1 条**残帧，eth 拿到 28 条 ⇒ **后订的替换先订的** |
| **一个 action 带两条 subscription**（= 文档示例形态） | 20s 内只有 `btc/usd` 19 条、`eth/usd` **0 条** ⇒ 只有数组里**第一条**被登记 |

⇒ 连接维持的是**恰好一个**活跃订阅。**这是本域「文档 ≠ 实现」的第 5 例**（前四例：档位序、
`/trades` 参数、心跳 5s vs 30s、d.ts 幽灵导出）。

**对本轮实现的直接后果**：`CryptoPriceTransport` **不做**跨 symbol 的单 socket fan-out
（那会静默只剩最后一个 symbol 有数据，且详情页单 symbol 场景**测不出来**）。改为
**每 symbol 一条 socket**，refcount 仍按 symbol——`retain` 首个订阅者建连、末个离场关连。
本轮详情页一次只看一个标的 ⇒ 稳态就是一条连接，与 market channel 那条并存共两条。

**对跨资产 rail（设计稿 `UDAssetRail`）的后果**：rail 要同屏显示 N 个标的的现价 ⇒ **N 条并发 WS 连接**。
做 rail 之前须先压测 RTDS 的连接配额（文档零声明，本轮未测）；若配额挡路，
备选是轮询式串行订阅或改用 REST。

### A-9.4 回填帧的两处形状陷阱（都会让「打开就有图」静默失效）

1. **🔴 回填帧的 `topic` 是 `crypto_prices`，不是订阅时用的 `crypto_prices_chainlink`。**
   ```
   订阅 → {"topic":"crypto_prices_chainlink", ...}
   回填 → {"topic":"crypto_prices","type":"subscribe","payload":{"data":[…59 点…],"symbol":"btc/usd"}}
   增量 → {"topic":"crypto_prices_chainlink","type":"update","payload":{"full_accuracy_value":…}}
   ```
   ⇒ 解码器**按 topic 过滤会把整个回填丢掉**——而回填是「打开就有图」的**唯一**来源，
   失败模式是「图要等 60 秒才长出来」，不报错、不崩。故解码**只认 `type` + payload 形状，不看 topic**。

2. **🔴 回填点没有 `full_accuracy_value`，只有有损浮点 `value`。**
   全精度定点串只在**增量帧**上有。⇒ D10「取 e18 定点走 BigNumber」只对增量帧成立；
   回填点只能从 `value` 取。这是**已知的精度分层**（种子点低精度、实时点全精度），不是 bug——
   但不写下来，下一个人会以为解码器漏了一半。

   另附：连接建立后服务端**先发一个零长度帧**再发回填，解码入口须容忍空帧（不能直接 `JSON.parse`）。

---

## Addendum 10（2026-07-30，updown Instance strip：**兄弟窗由 `Window slug codec` 从 Anchor 算出来，不用任何未文档化的发现型端点**；**A-9.2 的射程从边缘态扩到历史回看主路径**；**2026-08-02 补记 A-10.3~A-10.5：行上排哪几格改认 `Viewport origin`，PRD D8a / D8c 被 supersede**）

> 沿 Addendum 4 / 7 / 8 / 9 的本域纪律——**协议读端的语义一律 spike 实测后落码，不采信文档表述**。
> 本轮实测证据（PRD + 两份 findings + 可复跑探针 + 9 张截图 + `session.har`）在
> [`.scratch/prediction-updown-time-nav/`](../../.scratch/prediction-updown-time-nav/README.md)：
>
> - [`PRD.md`](../../.scratch/prediction-updown-time-nav/PRD.md) —— 决策全文（D7/D7a/D7b 兄弟窗推导 ·
>   D8b 缺格不补 · D3 过去窗落地页 · B13 指定产出本 Addendum）。**其核心断言被票 01 当场改写过一次**：
>   原文「兄弟窗 slug = `epoch ± k × cadence`」只对 5M/15M/4h 成立。
> - [`findings/01-polymarket-recon.md`](../../.scratch/prediction-updown-time-nav/findings/01-polymarket-recon.md)
>   —— 官网这一行用的两个端点（`/api/series/events`、`/api/past-results`）**都不在
>   `docs.polymarket.com`**；gamma 的 `series_id` **实测生效但不在官方 OpenAPI 的 `/events` 参数表里**
>   （逐条核过 `gamma-openapi.yaml` 全文）。
> - [`findings/02-slug-arithmetic-probe.md`](../../.scratch/prediction-updown-time-nav/findings/02-slug-arithmetic-probe.md)
>   —— slug 后缀**分三种形态、不是一条算术**；gamma `?slug=` 数组参上限**恰好 100**；
>   未来窗上架深度五档实测（5M 286 · 15M 95 · 1H 48 · 4h 6 · daily 1）。
> - 可复跑探针 [`probes/slug-arithmetic.mjs`](../../.scratch/prediction-updown-time-nav/probes/slug-arithmetic.mjs)（只读、只打公开 gamma）。
>
> **与既有 Addendum 的关系**：本条只记本轮**两条难以逆转**的决策。不重复也不修改 Addendum 4（档位序）/
> 5（盘口语义）/ 7（盘口终结四态）/ 8（发布侧合帧）/ 9 的 A-9.1、A-9.3、A-9.4。
> **A-9 的既有条文一字不动**——A-10.2 只是把 A-9.2 的**射程**重新记账，理由与结论都不改。
>
> 术语（`Window instance` / `Instance strip` / `Anchor instance` / `Window slug codec`）与
> ADR-0074 已立的 Rolling series / Live instance / Zombie window / Tradeable predicate 同族，
> 定义在 [`contexts/prediction/CONTEXT.md`](../../contexts/prediction/CONTEXT.md)。

### A-10.1 兄弟窗用 `Window slug codec` 从 Anchor 算出来——🔴 **不用 `series_id`**

> ⚠️ **2026-08-02 起「前后各 12 个」的中心不再是 Anchor 而是 Viewport origin**（本 Addendum 补记 A-10.3）。
> 本条其余内容（codec、不用 `series_id`、三种后缀形态、失效表现与两道闸）**不受影响**：换的只是喂给 codec 的那个 slug。

**决策**：详情页那条 Instance strip 要列出同一 Rolling series 里 Anchor 前后各 12 个 Window instance。
它们的 slug **算出来，不查出来**：从 Anchor 的 slug 剥出前缀 + 窗口时刻 + **后缀形态**，
按 cadence 编出 ±12 个兄弟 slug，再用 gamma **已文档化的 `slug` 数组参**一发取回
（落码 `contexts/prediction/src/domain/seriesWindows.ts` 纯函数 + 服务端端点
`GET /api/prediction/updown/windows?slug=&cadence=`，端点**自己算那 25 个 slug、不接受调用方传数组**）。

**理由**：

1. **官网这一行的两个端点都未进官方文档**（`polymarket.com/api/series/events` +
   `/api/past-results`，`docs.polymarket.com/llms.txt` 里搜不到）。当前匿名可 curl，
   但没有任何稳定性承诺——本域「文档 ≠ 实现」已有 5 次前科，反过来「实现里有但文档没有」同样不可押注。
2. **Zombie window 问题自动消失**：我们按**确切时间点**要窗口，不是要「所有 `closed=false` 的」。
   官网那条未来查询实测混进 **13~14 个僵尸**（最老 `btc-updown-5m-1766162100`，
   endDate `2025-12-19T16:40:00Z`）——走它就得自己再补一层过滤。
3. 返回集天然与 chip 位置一一对应，无需二次对齐时间格。

**被否决的替代方案**：

| 替代 | 为什么否决 |
|---|---|
| 🔴 **gamma `?series_id=<id>` 范围查询**（findings/01 §G2 实测**能用**：`series_id=10684&closed=true&order=endDate&end_date_max=…` 一发就是历史窗，`outcomePrices` 完全可替代官网的 `outcomesBySlug`） | **它不在官方 OpenAPI 的 `/events` 参数表里**——文档化的是 `id/tag_id/exclude_tag_id/slug/tag_slug/related_tags/active/archived/featured/cyom/include_chat/include_template/recurrence/closed/liquidity_min\|max/volume_min\|max/start_date_min\|max/end_date_min\|max` + `limit/offset/order/ascending`，`series_id` 一条都没有（拉全文逐条核过）。同理 `/events/pagination` 在 OpenAPI 里标了 `x-excluded: true`（内部端点）。且它**要自己处理僵尸窗**（上条第 2 点）。**这是本 Addendum 存在的首要理由**：`series_id` 是一个**今天能用、看起来更省事**的参数，不写下来，下一个人看到它一定以为我们漏了 |
| **官网那两个 BFF 原样照抄** | 同上第 1 条；且 `/api/past-results` 的 `outcome` 是官网**自己按 Chainlink 开收价算**的黑盒（是查归档还是读结算库不可知），而我们的胜负判据钉在链上结算结果 `outcomePrices`（D6，实测 3/3 与它一致、五档通用）——没必要为同一个事实引一个黑盒依赖 |
| **射程砍到 epoch 三档**（5M/15M/4h），1H/daily 本轮不做 | slug 文法知识为零、风险为零，但直接违背 US 29（五档都要有），而 1H 是官网 up/down 的主力档之一 |

**后果**（🔴 **这条决策不是免费的，代价与失效模式必须一起记**）：

1. **我们背了一个「上游命名约定」当依赖，且它分三种形态**（findings/02 §1，各档零偏差实测）：

   | 族 | cadence | 形态 | 后缀指向 |
   |---|---|---|---|
   | epoch | `5M` / `15M` / `4h` | `<ticker>-updown-<cadence>-<epoch秒>` | 窗口**起点** |
   | ET 日期串 | `1H` | `<全名>-up-or-down-<月>-<日>[-<年>]-<时>am\|pm-et` | 窗口**起点**（ET 小时） |
   | ET 日期串 | `daily` | `<全名>-up-or-down-on-<月>-<日>[-<年>]` | 窗口**终点**（ET 日期）🔴 **与另两族相反** |

   连带三条硬约束：**时区必须是 `America/New_York` 且含 DST**（daily 的窗口边界恒为 ET 12:00pm ⇒
   冬 17:00Z / 夏 16:00Z ⇒ **daily 的兄弟窗按 ET 日历日 ± k 推，全程不做 24h 乘法**，
   DST 那两天是 23h/25h）· **前缀一律从 Anchor 剥**（币名写法两族不同：`btc` vs `bitcoin`，
   而 `bnb`/`hype` 两族同名 ⇒ 绝不硬编码「币 × cadence」对照表）· **标签一律取 gamma 回的 `endMs`**
   （从后缀反推必然在某一档错一个 cadence）。
2. **这个文法不是契约——四个月内已经变过一次。** 1H 与 daily 的日期串在
   **2026-03-10 ~ 03-19 之间**同时加上了年份（旧代 `…-january-9-6pm-et` / `…-on-january-10`）。
   我们**不猜边界日期、不写年代对照表**：codec 只从 Anchor 沿用形态，
   落在文法变更另一侧的兄弟窗查不到 ⇒ 那一格不渲染（D7b + D8b）。epoch 后缀同期没变过。
3. 🔴 **失效表现是「静默少格子」，不是报错。** codec 编错 ⇒ gamma 返 0 条 ⇒ 那一格不渲染：
   **线上不会红、不会崩、用户只是少看见几个窗口**。这也是选它而不选 `series_id` 的判据——
   **codec 失效只会少格子（D8b 兜住，绝不出「点了落到 Market not found」的死链），
   而 `series_id` 失效会让整条路径断**。
4. **∴ 风险靠两道闸变成可观测的**，两道都不许省：
   - **可单测的纯函数**：codec 用票 01 findings §1/§2 里那批**真实 slug** 当夹具（自己编的 slug 必然自洽、
     测不到形态差异），断言 round-trip 逐字相等 + DST 冬夏两季 + legacy 无年份两条 +
     「daily 取终点日 / 1H 取起点小时」那两格最反直觉的语义。
   - **live 契约测试当哨兵**（`contexts/prediction/src/infrastructure/gamma/seriesWindowsContract.live.test.ts`，
     默认跳过、`LIVE_GAMMA=1` 手动跑，ADR-0050/0051 分层）：五档各拿当前 live 窗当锚，
     断言 codec 算出的 `-1` 兄弟窗**真能在 gamma 上取到**。
     🔴 **它红了 = 上游改了 slug 文法（四个月内已改过一次），不是 flaky——绝不静音它**，
     去 findings/02 那张表核形态、改 codec。顺带钉住 `?slug=` 数组参上限仍是 100
     （101 → `422 {"error":"expected array length <= 100"}`；我们只用 25，留 4× 余量，收紧要立刻知道）。

### A-10.2 过去窗仍然**主动不画异源曲线**——这是 [A-9.2](#a-92--异源历史主动不用这是决策不是遗漏) 的**射程扩张**，不是新决策

**决策**：已结算 Window instance 的 `Price` 档**不补画曲线**，代之以 Outcome 卡
（`apps/web/src/pages/prediction/detail/UpDownOutcomeCard.tsx`：Outcome 大箭头 +
Price to Beat / Final Price / 差值 / 窗口区间，数据全部来自**已有的** `crypto-price` 代理响应与已有的
`beatDelta` / `beatDirection` / `windowOutcome`，**零新数据源**）。`Prob` 档照常有真曲线
（概率历史同源、已结算窗也能画）。

**理由不变，一字不改 A-9.2**：唯一可得的历史（官网 `/api/crypto/price-history`）经**数值指纹**实锤是
**BTCUSDT 源**（`price-history[t] ≡ crypto_prices/BTCUSDT[t+60s]`，两样本精确到分），
而 Price to Beat 与**结算判据**由官方 Rules 钉死在 **Chainlink**，两源持续背离 **$50–85**。
混用的后果不是抽象的——官网自己就在这么做，其结果是**整条曲线没有一个点碰到 `Price To Beat` 虚线**，
而这一页的全部语义就是「终点有没有越过起点线」。**照抄官网在这里反而更差。**

**🔴 那么本条记的是什么**：A-9.2 立这条时，「已结算窗」是一个**边缘态**——只有用户停在页面上看着窗口
结算、或深链进一个刚结束的窗才碰到。本轮的 Instance strip 让「**回看历史窗**」变成**主路径**
（左段 4 个胜负 pill + `Past▾` 里 6 条历史窗〔`-12..-7`，B10〕，每一格点下去都落在一个已结算窗上）。
**同一条取舍的代价放大了一个数量级**：从「偶尔看不到一条曲线」变成「这条产品线的主要落地页看不到曲线」。
射程变了就必须重新记账——**这是一个看起来像遗漏的决策**，且它现在长在用户最常走的那条路上。

**被否决的替代方案**：

| 替代 | 为什么否决 |
|---|---|
| 用官网的 `price-history` 补画历史曲线 | 见上：异源 BTCUSDT，与 Chainlink 参考线背离 $50–85 ⇒ 等于把官网那个「曲线不与参考线相交」的 bug 抄进来 |
| 两处都换成那个异源（曲线与参考线同源即可自洽） | **不能**。Price to Beat 与结算判据由官方 Rules 钉死在 Chainlink，那是链上结算的事实，不是我们可以选的显示口径 |
| `api.perpetuals.polymarket.com/v1/info/klines` | A-9.2 已排除：perps **成交价**聚合，`bar.open` 实测是「窗口内第一笔成交，无论第几秒」，误差 +10~18 USD ⇒ **会直接判错涨跌方向** |
| 留着现状那句灰色占位（「no chart」） | 回看历史窗已是主路径，落地页给一句「没有图」会被读成页面坏了（US 7）。诚实的结算卡比空图强，且它答的正是用户点进来要问的那句「这盘怎么收的」 |

**后果**：`Price` 档在已结算窗上**永远**是卡片形态而不是曲线——**看起来像功能缺失，必须能被追溯到本条**。
留了一条可能的解药但本轮不动：本轮侦查新发现的 `polymarket.com/api/chainlink-candles`
与上轮否决的 perps `klines` 不同，**它是 Chainlink 源**；但 `limit` 被钉死 30、`interval=5m`
⇒ 一个 5m 窗只有 1 根 bar，须先验 `interval` 能否更细。PRD Out of Scope 把它挂账为「另立一票」
（**票尚未建**）——**在有人真去验之前，本条决策不变。**

### 补记（2026-08-02，Strip viewport：**行上排哪几格** 与 **页面在看哪个窗** 拆成两件事）

> 本轮证据在 [`.scratch/prediction-strip-viewport/`](../../.scratch/prediction-strip-viewport/PRD.md)
> （PRD D1/D2/D3/D4/D5 + 三张实现票 + 官网五状态实测）。落码：
> 域层 `contexts/prediction/src/domain/stripViewport.ts`（`resolveStripViewportOrigin`）+
> `seriesWindows.ts` 四个 `sliceInstance*` 的第二参 + 壳
> `apps/web/src/pages/prediction/detail/InstanceStrip.tsx`。
>
> **只增不改**：A-10.1 / A-10.2 一字不动——它们记的是「兄弟窗**怎么来的**」（codec + 不用 `series_id`；
> 已结算窗不画异源曲线），本补记记的是「来了之后**排哪几格**」。取数深度仍 `±12`，
> 只是 `useSeriesWindows` 的入参与 queryKey 从锚 slug 换成 Viewport origin slug。
>
> 新术语 `Strip viewport` / `Viewport origin` 与 `Anchor instance` 的**语义收窄**同步进
> [`contexts/prediction/CONTEXT.md`](../../contexts/prediction/CONTEXT.md)，与上面那四条并列。

### A-10.3 四段切片改认 **Viewport origin**——🔴 supersedes PRD **D8a**（列表以 Anchor 为锚）与 **D8c** 的**理由**

**决策**：Instance strip 的四段（`Past▾` / 胜负 pill / 时间 chip / `More▾`）**不再相对 Anchor instance 切片**，
改相对 **Viewport origin**（视口原点）。`Anchor instance` 的语义**收窄为「只决定哪一格高亮」**，
不再决定「排哪些格」。⇒ 点行上任意一格只移高亮、**行零位移**。

**为什么 D8a 被推翻——推翻的是它的「二选一」前提，不是它的顾虑**：

- D8a 当年的原文理由是「以 `now` 为锚缓存命中率更高，但**深链到旧窗时整行与页面脱节**」
  ⇒ 它在 `now` 与 `anchor` 之间选了 anchor。
- 那次选择连带买下一个结构性后果：**点一格 = 真路由导航 = 换锚 = 整行重切**。
  用户点左数第 2 格（`12:20`），松手后那一格写着 `12:15`、选中态落到第 3 格——
  **「点哪激活哪」在旧模型里结构上就做不到**，不是实现 bug。左段 4 个胜负 pill 同样整体挪一格
  ⇒ 动的是**整行**，不止用户指出的那一格。
- 本轮**既不用 `now` 锚定也不用 anchor 锚定**，而是引入**第三者**（视口）。两个顾虑因此**同时**消解：
  深链 / 首次进页时原点 = 锚 ⇒ D8a 要保的「导航控件与它所导航的页面自洽」**原样保住**；
  而点击不再重算原点 ⇒ 「点了会跑」消失。**这是一次前提被拆开、不是一次口味翻转。**

**D8c 的位置口径保留，理由换了一条**：原文是「**锚**恒居 chip 第 3 格」；现在是
「**视口重算**时把原点放在 chip 第 3 格」——

- **位置不变**（`-2 · -1 · 原点 · +1`），换的是它的**主语与射程**：主语从锚变成原点，
  射程从「每一次渲染」缩到「**只在视口重算时**」（普通点击一律不重新定位）。
- 理由从「锚恒居中间偏右」改为「**首次定位**时把宽度分给**信息量更大的历史侧**」：
  过去格带涨跌色是真内容，未来格只有一个素色时刻。
- 🔴 **口径没变最容易骗人**：照着旧 D8c 一读会以为「第 3 格 = 锚」仍成立，于是把高亮判据写回
  「取第 3 格」——那正是本轮删掉的东西。今天高亮是**逐格比对 `anchorSlug`**（PRD D7），
  锚落在 pill 段上时那个 pill 进选中态（描边环，不是反色实心——反色会把**恰好在看的那一盘**的涨跌色抹掉）。

**被否决的替代方案**：

| 替代 | 为什么否决 |
|---|---|
| 保留 anchor 锚定，只把「点了会跑」当视觉问题（动画补偿 / 点击后回滚 scroll） | 治的是症状。切片基准仍是锚 ⇒ 每一格的**内容**真的换了，位置记忆与连点两格照样废；且它会长成第二份真相 |
| 改回 `now` 锚定（= 官网的 chip 段做法） | 正是 D8a 当年拒绝的：深链到旧窗时选中项根本不在行里。官网为此打的补丁是额外加一格 `Ended: <日期>`（见 A-10.5，**只有日期没有时刻**）——补丁本身就是这条路走不通的证据 |
| 把行改成可横滚长轴 / 加左右翻页箭头 / 退役两个下拉 | 评估过并明确否掉：**行的视觉结构本轮一个像素不改**（PRD D12）。本轮要修的是「谁当基准」这一条语义，扩成重画控件会把可回退的一步变成不可回退的一版 |

**后果**：

1. **Viewport origin 是壳的组件态**（`InstanceStrip` 内，PRD D6）——**这是本轮唯一新引入的风险**。
   已核前提：详情页无 Suspense、`useEventBySlug` 走 `useQuery` + `keepPreviousData`
   ⇒ 切窗时组件树不卸载、组件态活得过路由导航。将来谁塞进一个 Suspense 边界或让它闪骨架屏，
   原点就丢 ⇒ 行复位回锚邻域。**后果是「行复位」不是「行错乱」**，可接受，但它是**静默降级**
   ⇒ 哨兵是 e2e 主闸（`apps/web/e2e/specs/updown-instance-strip.spec.ts`
   「🔴 主闸：点行上中间一格 chip ⇒ 八格逐字不动」+「连点三格」），**红了别静音**。
2. 原点是**从 props（锚）推出来的状态** ⇒ 用「渲染期调整 state」那个模式，不是 effect
   （effect 会让行先按旧原点渲一帧再跳）。**同值 guard 由域层给**：`movement === "hold"` 就是
   「原点没真换」⇒ 壳只在 `movement !== "hold"` 时写 state。本仓已知渲染期 `setState`
   **没有同值 bailout**，少了这道 guard 就是无限重渲。
3. 边缘推进会换 queryKey ⇒ 会多发一次请求；`keepPreviousData` 已在 `useSeriesWindows` 里，
   那一下不塌行。**不新增缓存 / 预取机制**；预取的「相邻」定义跟着从「锚 ±1」改成「锚在**行上**的左右邻居」
   （锚可能落在 pill 段）。
4. **既有 e2e 有两条钉的正是被推翻的行为**（`四格 chip：锚居第 3 格且是选中态`、`切窗之后选中项重新居中`）
   ⇒ 随本轮**订正**而不是绕过：前者改成「**落地时**视口原点 = 锚 ⇒ 锚居第 3 格」，
   后者拆成两档（见 A-10.4 末条）。

### A-10.4 视口位移规则**只存在一处**：三分支 + 尽头例外 + wall-clock 不移动视口

**决策**：「视口该不该换、换到哪」收成域层一个纯函数
`resolveStripViewportOrigin({ instances, previousOriginSlug, anchorSlug })`，一次答完三个分支：

| 锚落在哪 | 新原点 | `movement` | 用户看到 |
|---|---|---|---|
| 行上可见 8 格内（pill ∪ chip）、非最外侧 | **不变** | `hold` | 只有高亮移动，行零位移（=「点哪激活哪」） |
| 行上**最外侧**那一格 | 朝该方向**推 1 格** | `advance` | 行走 1 格、锚退到外数第 2 格 ⇒ 一格一格无限走 |
| 可见 8 格**之外** | **= 锚** | `reset` | 视口重算（下拉里选 / 深链 / `Go to live` 越界） |

**🔴 为什么三条必须同居一处**：它们是**同一个判断的三面**，散进壳就成了三处各自的记性，
而它们错位的表现是「**行有时动有时不动**」——最难复现的那一类。壳只负责把上一次的原点递进来、把结果存回去。
同理，「行上可见哪 8 格」**直接问那两个切片函数**（`sliceInstancePills` + `sliceInstanceChips`），
不在这里重写一遍 `-6..+1`：渲染与判定一旦各算各的，改 chip 格数时必有一边先漂，
漂的表现是边缘推进在某些位置**多走一格或不走**。定序也借同一份（`orderAroundOrigin`，按 `endMs`）。

**边缘推进的一条例外**（票 01 **实现期**补进 PRD D3，不是原始设计）：
锚落到的那一格**同时是返回集的真正尽头**时**不推**。外面已经没有窗可以露出来，
推了行会动而内容不变，且**锚推完仍在最外侧**——连这条规则自己声称的「让锚退到外数第 2 格」都做不到。
**这不是对「无限往前走」的削弱**：那个方向本来就没有下一格可去。
（`movement` 描述的是**位移**不是分支名：原点没真换——落地那一帧、或到尽头推不动——一律降级成 `hold`
⇒ 壳用一条 `movement !== "hold"` 决定「写不写 state」，不必再拿新旧 slug 比一次〔那就是把规则抄第二份〕。）

**wall-clock 推进不移动视口**：新窗上架 / live 换窗（15 秒轮询）**不重算视口**。
live 红点自己在行上右移；滚出行外时靠既有 `Go to live market` 回去。
🔴 **判据**：**会自己动的行，无论触发源是点击还是时钟，都是同一个病**——
「我正在看的内容被抽走」这件事不因为触发者是时钟而变得可以接受。
∴ 时间流逝**不是**上表的第四个分支，它压根不进这个函数（函数不吃 `now`）。

**后果**：窄屏横滚带因此**分两档**（PRD D9）——`reset` ⇒ 选中项**居中**；
`hold` / `advance` ⇒ 只在选中项**不可见时**做**最小滚动**露出来，不居中。
带宽变化（转屏 / 侧栏收放）的重新居中维持现状。壳把这一档记成一个**单调递增的视口世代**
（`InstanceStrip` 的 `viewport.epoch`，**只在 `movement === "reset"` 时 +1**），滚动那侧比对世代而不是比对
`movement`：**分支理由是一个事件不是一个可派生状态**——渲染期 `setState` 会让那一帧重跑，
重跑时 `movement` 已经变回 `hold`，拿它当条件的那一档从此永不生效。
两档的判据都只有这一个来源 ⇒ 壳里没有第二份「这次算不算视口重算」。

### A-10.5 官网对照组存档（2026-08-02 五状态实测）——🔴 **`Ended: <日期>` 那格不抄**

**我们不照抄官网**（沿 tech facet 面立的判例：**内部自洽优先，不特判官网**），但把实测结论存档，
省得下一个人重新侦查一遍：

| 官网行为 | 实测 |
|---|---|
| chip 段是 **`now` 锚定的固定 4 格**（`live-1 · live · live+1 · live+2`） | 跨点击**逐字不动**（同秒 A/B：站在 `2:50` 点第 4 格 `2:55`，四个 slug 一个不变，只有高亮移过去） |
| 锚不在那 4 格里 ⇒ **额外加一格** | 标签退化成 `Ended: 8月 2`——**只有日期没有时刻** |
| pill 段**仍是 anchor 锚定**（`-4..-1`） | ⇒ 它的历史回看照样整段重排：**「点了会跑」这个毛病在官网的历史侧原封不动地存在** |
| `前往实时盘口` → live 窗；红点标 live | 与我们同 |
| ⚠️ 它自己的一处不一致 | 一次客户端导航后 chip 段是 `live..live+3`，而同期一次 SSR 全量加载是 `live-1..live+2`——像是客户端与 SSR 的 `now` 口径差一格。**我们取一套口径，不复制这个不一致** |

**🔴 为什么不抄那格 `Ended: <日期>`**：它是官网为了 `now` 锚定打的**补丁**，而我们没有那个病——
视口模型下深链窗**本来就在行上**（原点 = 锚），根本不需要一个「补挂在外面」的格子。
且这个补丁**自带缺陷**：同一天 288 个 5 分钟窗**全叫 `Ended: 8月 2`** ⇒ 一个用来区分窗口的控件上，
288 个格子同名。**是缺陷不是范本**——抄它等于把「行上每一格都必须指得清是哪一盘」这条给放了。

## Addendum 11（2026-07-30，market 结束后侧栏出**结束卡**而非下单面板：**判据一律取服务端事实，且三个「看起来该用」的字段全部被实测否掉**）

> 沿 Addendum 4 / 7 / 9 / 10 的本域纪律——**协议读端的语义一律 spike 实测后落码**。
> 本轮证据（PRD + FINDINGS + API 时序采样 + 官网 UI 蹲点帧）在
> [`.scratch/prediction-market-ended/`](../../.scratch/prediction-market-ended/FINDINGS.md)。
> 文档判官：[docs.polymarket.com/concepts/resolution](https://docs.polymarket.com/concepts/resolution)。
>
> 术语（`Market Lifecycle` / `Winner`）定义在 [`contexts/prediction/CONTEXT.md`](../../contexts/prediction/CONTEXT.md)，
> 与 ADR-0074 已立的 `Tradeable predicate` 同族但**不是同一个谓词**（见 A-11.3）。

### A-11.1 结束的盘不给下单票据，判据是**腿级**的 Market Lifecycle

**决策**：详情页侧栏按选中腿的三态分派——`open` 给 `PredictionTicket`，`awaitingResolution` / `resolved`
给结束卡。三种 kind（updown / binary / multi）共用同一张卡，卡上的赢家词取该 token 自己的 `label`。

**为什么判据挂在腿上而不是事件上**：multi 事件里单腿可以先结算（World Cup 淘汰候选 `closed:true`
而事件仍开着）。官网实拍亦如此——multi 结算页的副标题与 Outcome 都跟着**选中腿**走（`Outcome: Yes` + `$50M`）。

**为什么不是「票据保留但禁用」**：那仍会让用户填完数量、点下去才发现下不了。盘结束是**结论**不是**错误**，
该给结论。

### A-11.2 🔴 三个「看起来该用」的判据字段，全部被实测否掉

| 候选判据 | 为什么否 |
|---|---|
| `endDate` / 客户端倒计时 | 官方原文是「End date — When the market is **eligible for** resolution」。实测普通盘（乒乓）过 endDate **19 分钟**仍 `closed:false` + `/book` 200，交易照常 |
| `acceptingOrders`（Gamma）/ `accepting_orders`·`enable_order_book`（CLOB） | **滞后**。实测 updown 窗 `/book` 已 404 两分半，两层 flag 仍写 `true`（2/2 复现）⇒ 照它渲，那段时间会给出一个下不进去的面板。**故本仓刻意不收这三个字段**——收了就会被后人当成收单闸 |
| CLOB `/markets/{cid}` 的 `tokens[].winner` | 不是错，是**冗余**：Gamma 已裁决盘的 `outcomePrices` 实测 4/4 就是 `1`/`0`（multi 逐腿亦然），与该布尔同值。多一发请求换不到任何新信息 |

**留下的判据**：updown 走既有 `CryptoWindow`（零新请求，已在轮询）；binary/multi 走既有 market 级
`closed` + `outcomePrices`。**整条特性零新数据源、零新订阅。**

🔴 **`/book` 404 只在 updown 上用作代理挂掉时的兜底，binary/multi 一概不看**。理由是**证据不对称**：
「盘口已死、`closed` 未翻」那段间隔只在 updown 上被观测到（2/2 复现），普通盘上从未观测到。
而两边的代价也不对称——updown 详情页的盘口卡常驻，多一个消费者是 refcount fan-out、**零请求**；
binary/multi 的盘口只在展开某一行时才挂，为它订一份要让**每个**详情页多付 `/book` REST + 一个 WS
频道 + 一发 `/trades`（成交播种在 book ready 后自动发）。YAGNI：等有人真拿一个普通 UMA 盘蹲到那段
间隔（需数小时），再加不迟。

### A-11.3 updown 的结论**以窗口事实为准**，裁决落地后才改以裁决为准

**实测时序**（`btc-updown-5m-1785379200`，endDate 02:45:00Z，页面不刷新）：

| 帧 | 官网侧栏 | 同刻 API |
|---|---|---|
| 02:44:53 | 下单票据 | `closed:false acc:true`，book 200 |
| 02:45:55 | **`Outcome: Up` 卡** | `closed:false acc:true uma:null`，book **200** |
| 02:49:31 | `Outcome: Up` 卡 | `closed:true acc:false uma:resolved prices:["1","0"]` |

官网在 UMA 尚未裁决、CLOB 还在收单时就已给出结果 ⇒ 它用的是**窗口结果**。我们照做（`windowOutcome`），
否则窗口结束后那 ~4 分钟——**恰是 5m 盘用户密度最高的时刻**——我们还在转圈而官网已出结果。

**但裁决一旦落地就以裁决为准**：赔付按 token 结算，链上那份才是钱的真相。二者实测一致，分歧只存在于理论上；
写成「未裁决取窗口、已裁决取裁决」是让这个理论分歧**永远不会渲染成错误结论**。

**连带**：`Outcome:` 这个结论词此前在主列出现两次（图表卡 header 的 `SettledReadout` + 冷加载结算卡）。
本条把它**收敛到侧栏一处**，主列只留价格事实（Price to Beat / Final Price / 差值）。理由不是审美：
主列那两处读的是 crypto-price 代理，侧栏优先读链上裁决——**同屏两个真相源写同一个结论，背离时会当场打架**。

### A-11.4 与 `Tradeable predicate`（ADR-0074）的关系：**同族不同物，别互相套用**

ADR-0074 的 `Tradeable predicate`（`active && !closed && endDate > now`）服务的是 **crypto surface 的
live 窗口计数**——回答「这批滚动窗里哪个是**当前**那个」。本 Addendum 的 Market Lifecycle 回答的是
「**这一条腿**此刻还能不能下单」。

🔴 **两者对 `endDate` 的用法正好相反**：前者以它为唯一信号（僵尸窗口只有它能区分），后者**明令不用**它
（过了 endDate 还能交易好几分钟到十几分钟）。**互相套用会同时错两个方向**——拿 lifecycle 去数 live 窗会
把僵尸窗算进来，拿 Tradeable predicate 去挡下单会在盘还开着时提前收走票据。
ADR-0074 那条**一字不改**，本条也不扩它的射程。

## Addendum 12（2026-07-30，updown 切窗不再整页 Loading：**换 Anchor 不是换页**；🔴 `preload="intent"` 对无 loader 的路由从上线起就是空操作）

> 承 Addendum 10 的 Instance strip。本轮只动「切窗那 ~300ms 里页面长什么样」，不动任何取数语义。
> 实测证据（本机 agent-browser + 直连 gamma 计时）见 A-12.6。
>
> 术语（`Stale panel` / `View state`）定义在 [`contexts/prediction/CONTEXT.md`](../../contexts/prediction/CONTEXT.md)，
> 与 A-10 的 `Anchor instance` 同族。

### A-12.1 切窗在语义上是**同一个 Rolling series 换 Anchor**，不是「换一个页面」——故不塌页

**症状**：点切换条任一格 → 整页塌成 `LogoLoading`。根因是 `useEventBySlug` 的 queryKey 带 slug
⇒ 换锚必然新 query、必然 `isPending`，而详情页把它渲成整页 spinner。

**代价远不止「闪一下」**：那个分支会把 body 整棵摘掉 ⇒ 标的价曲线累积的 buffer 归零、盘口 WS 重连、
切换条自己也重取（它的 key 同样带锚）。**塌掉的正是用户手指底下那个控件。**

**决策**：`useEventBySlug` + `useSeriesWindows` 均加 `placeholderData: keepPreviousData`，页面改**三态分辨**：

| 态 | 判据 | 渲染 |
|---|---|---|
| 首次进页 | `isLoading`（没有任何数据） | 整页 spinner——**只有这一支会走到** |
| 切窗半拍 | `isPlaceholderData` | 照常渲 body，旧读数面标成在刷新（见 A-12.3） |
| 真的没这个 event | `data === null` | `Market not found.` |

🔴 **「只有首次进页才 Loading」由此零特判成立**：首次进页没有上一份数据 ⇒ placeholder 不存在
⇒ `isPending` 照旧为真。不需要任何「是不是首次」的标志位——**加了那个标志位才是把一个自明的事实
变成一处会漂的状态**。

**为什么不上 TanStack Router 的 `loader` + `ensureQueryData`**（第一直觉方案，被否）：
① 本壳 `routes/` 下**一个 loader 都没有**，加第一个等于给全壳引入一套新的取数分层；
② loader 必须写在 `prediction_.markets.$eventSlug.tsx`，那是 **server-reachable** 文件（SEO head +
`validateSearch`）⇒ 会把 `@sigla/prediction` 的 `.` barrel（带 React/zustand）拖进 SPA prerender 的
服务端模块图；③ 它换来的「零窗口错配」在本域几乎无价值——兄弟窗**标题与缩略图逐字相同**
（`useUpDownTitle(ticker, cadence)` 不含窗口），错配面只有几个数字；④ 未命中缓存时点了 chip
**完全不动**（URL 都还没提交），即时反馈反而更差。

### A-12.2 Anchor 的真相源是 **URL 的 `eventSlug`**，不是 `detail.slug`

placeholder 期间 `detail` 还停在上一窗（这正是页面不塌的原因）。若切换条的选中态、兄弟窗取数、
`Go to live market` 继续跟着 `detail.slug` 走，「用户点了哪一格」这件他刚做的事要等数据回来才被承认。

**决策**：`PredictionDetailPage` 把路由参数原样透给 `UpDownDetailBody`（`anchorSlug`），上述三处一律用它。
⇒ 选中态与带居中**在点击那一帧**响应，慢的只有读数。

### A-12.3 🔴 半拍里的旧面必须**掐掉交互**，这是安全闸不是装饰

那半拍里侧栏票据与盘口挂的还是**上一窗的 tokenId**。放着能点 = 放着让用户对上一盘下单。

**决策**：`stalePanelClass(stale)` = `opacity-50 pointer-events-none transition-opacity` + 调用方一并加
`aria-busy`，加在：图表卡的读数/图那一片、stat strip、盘口卡、侧栏。**切换条刻意不吃这一态**——
它是用户正在用的控件，灰掉等于把「点了没反应」重做一遍。标题也不吃（兄弟窗标题逐字相同，灰它是无谓闪动）。

binary 详情页没有切换条 ⇒ 整块（含标题，它**会**变）一起标。

### A-12.4 🔴 预取归这一行自己发——`preload="intent"` 对**没有 loader 的路由**是空操作

Addendum 10 的 B9 写的是「只有相邻两格挂 `preload="intent"`，其余显式关掉」。**实测：那个 prop 对
event 数据从上线起一次都没生效**——TanStack 的 `preload` 触发的是路由 loader，而本路由没有 loader，
它只预热了早已加载的 lazy chunk。注释在骗后来的读者。

**决策**（B9 的理由仍然成立，被否的是「25 格全预取」，不是「预取」本身）：

- 相邻 ±1 **挂载即预取**（2 发 × 6.6 KB），其余格子 + 两个下拉条目一律 **hover/focus 预取**——
  下拉里点得到的条目必然先被 hover 过，命中率反而最高。
- 预取与读取共用包导出的 **`eventBySlugQueryOptions(slug)`**（React Query `queryOptions` 工厂）。
  🔴 预取方自拼 queryKey / staleTime，一漂就变成「预取了 A、页面读 B」——**预取静默失效，屏上没有
  任何红灯**，只是又慢回去了。
- 全部 `<Link>`（chip / pill / 下拉条目）补 `resetScroll: false`：换锚不是「去过别的地方」。判据与
  A-10 给 `?view=` 那条逐字同源，chip 这边当时漏了。

**不给详情页 event 走 BFF**（同轮提出、被否）：ADR-0072 的判据是「服务端有没有只有服务端能提供的
价值」，262 ms 直连不构成理由；预取已经把感知延迟按到 0。它是另一票，不是本票的一部分。

### A-12.5 `View state`：**跟着用户走的视图态**清单进 URL，写路径共用同一个归一化器

A-10 把 `?view=` 放进了 URL。本轮补上 `?side=`（Up/Down 选侧，票据与盘口联动的那个）——它此前是
`useState`，跨窗必回落 Up：用户正盯着 Down 的盘口，点下一格就被拽回 Up 侧。判据与 `?view=` 逐字同源。

- 值域 `side?: "down"`：**只有非默认值落 URL**（`?view=price&side=up` 是噪音），非法值回落默认。
- 🔴 URL 里存**侧**不存 tokenId：token 每窗一换，存进可分享链接会在下一窗变成指不到任何东西的字符串。
- 读与写共用 `upDownMarketSearch(search)` 这一个归一化器（`withUpDownChartView` / `withUpDownSide`
  都绕回它）⇒「默认值不落 URL」只实现一次，且**两个写路径互不擦除对方的键**（有单测钉死）。
- binary 详情页没有这两个开关，多带参无害（同 A-10 的既有结论）。

### A-12.6 判据与证据

**实测（本机，2026-07-30）**：

| 量 | 值 |
|---|---|
| 详情页 event 单发（浏览器直连 gamma，无边缘缓存） | 262 / 264 / 339 ms，6.6 KB |
| 页面挂载后自动预取 | 锚 + 锚∓1 共 3 发（network 逐条核对） |
| 点已预取的相邻格 | **0 发**新请求；新增的那一发是**新锚的新邻居**（下一跳同样 0 发） |
| 冷切远窗（未预取） | 全程**无整页 spinner**；`aside` 观测到 `opacity-50 pointer-events-none` + `aria-busy="true"`，数据落地后干净退掉 |
| 不存在的窗（在 SPA 内跳） | 落 `Market not found.`，不会卡在上一窗 |

**e2e 红绿环**（`updown-instance-strip.spec.ts`，6 条）——两条 🔴 均已双证（摘掉
`keepPreviousData` / 把锚改回 `detail.slug` 各跑一次，确认当场红）：

- 🔴 判据必须是 **MutationObserver**，不能是采样断言：整页 spinner 那个分支可以只活一次 commit
  （一帧都不到），`expect.poll` 与截图都抓不到，而 observer 连没画出来的那次 DOM 变动也记得下来。
  同时记「切换条被移除过」——`isLoading` 分支正是靠拆掉它才塌的页。
- 🔴 spinner 的选择器必须是**页面级那一处的 `data-testid`**，不能按 `role="status"` 泛匹配：本页范围内
  `LogoLoading` 有两处（页面级 + 盘口 ladder 冷启动），泛匹配会把盘口那份**合法的**冷启动一起算进来
  （首版当场红，是这条的来历）。
- 🔴 「立即反馈」不能拆成两条 `toHaveAttribute`：两条各自 poll 到 5 s，而数据 1.5 s 就落地
  ⇒ 即便锚是等数据才移动的，第一条也会「后来」变绿。改成一次 evaluate 同时要求
  「锚已是新窗」+「侧栏仍在刷新」**同时成立**。
- 夹具新增 `slowEventSlugs` seam（指定 slug 慢 1.5 s 回）。**没有它，「切窗不闪 spinner」那条会绿着
  什么都没测**——夹具默认瞬回，而 placeholder 期本来就只有一两帧。

**未做**：`stalePanelClass` 那半拍的视觉只在实机与 e2e 断言里验过，没有像素级基线；binary 详情页的
placeholder 路径实际上极难触发（浏览面之间不会直接跳详情），本轮按对称性一并处理但不为它单独立测。

## Addendum 13（2026-07-30，updown Price 档补上价格/时间刻度：**刻度取值交给 d3，不下沉成 domain 公式**）

> 承 Addendum 9 的 `UnderlyingPriceChart`。上线时它是**零轴**的：没有 Y 刻度、没有 X 刻度、没有网格线，
> 而共用的 `MARGIN` 早就为它们预留了 right 46 / bottom 22——图在为自己不画的东西付空白。
> 本轮只补刻度，不动任何域计算、不动取数语义。官网实测（agent-browser）见 A-13.5。

### A-13.1 🔴 官网 Price 档不是 visx，是 canvas；而那些刻度**不是图表库的 price scale**

实测：官网 Price 档挂的是 TradingView `lightweight-charts`，`div.tv-lightweight-charts` 下一个 2 行
`<table>`（pane 852×260 + 时间条 852×28）。**两个内建 price scale 宽度都是 0**——右侧那些 `$63,925`
是自绘在 pane canvas 里的 custom primitive。`elementFromPoint` 打在任何一个刻度文字、打在 `Target`
pill 上，返回的全是 `CANVAS`；按文本精确查 `Target` 的 DOM 节点返回 `[]`。**Prob 档才是 visx SVG**
（`visx-axis-right` + `visx-rows`）。

推论：官网这一档**没有可照搬的实现**，只有可照搬的**形态**。我们继续留在 visx（A-9 的「不引 TradingView
Lightweight Charts」不变），照形态而不照实现。

### A-13.2 刻度取值走 `scale.ticks()`，**不在 domain 层写第二套轴算法**

`probabilitySeries.ts` 里确实有 `probabilityAxisMax` / `probabilityAxisTicks` 这对 domain 纯函数，
本轮**刻意不照它建对称件**。判据是**有没有要镜像的规则**：

- 概率轴那对函数的存在理由写在它们自己的注释里——「精确复现两个确证样本」（57.9%→60%、96.2%→100%），
  连偏离都记了。它镜像的是官方一个**可对账的**取值规则。
- 价格轴这边，官方的权威算法是 TV 的步长阶梯 **{2.5, 5, 10}**，而它配零小数渲染会印出**不圆整**的标签
  （实测捕到 `$63,925 / $63,923 / $63,920 / $63,918`，`…922.5` 被印成 `…923`）。**这是要避开的瑕疵，
  不是要镜像的规则** ⇒ 没有领域规则可编码，写 domain 函数就是凭空发明一套算法再给它 domain 的地位。
- 量级风险是实的：同一个组件要覆盖 BTC 6 万 → DOGE 0.07，跨 6 个数量级。d3 的 {1,2,5}×10ᵏ 阶梯本来
  就是为此设计且久经考验；自维护阶梯踩的是「一个档实测过 ≠ 同族其他档」那类坑。
- 分层上也站得住：`underlyingYDomain` 在 `:130` 已 `toNumber()` 把值交给 scale ⇒ 刻度取值发生在
  **呈现层**，属 `pages/prediction/AGENTS.md` 规则 1 明文划归壳的「布局决策」。

**同轮被否**：把域先 `.nice()` 再等分——刻度也整齐，但域被撑到圆整边界会**压扁曲线**，稀释 D1 那 8% pad
的意图。故**域一字不动**，只换刻度落点。

零新依赖：`@visx/scale` 的 `scaleLinear` 返回的就是 d3 scale 实例，`.ticks()` 现成。

### A-13.3 小数位跟**步长**，不跟量级

现成的 `formatUnderlyingPrice`（`predictionFormat.ts:35`）按量级分档 `<1 ? 4 : 2`，用在轴上两头都不对：
BTC 步长 50 时每格拖两位 `$64,150.00` 噪声（官方形态是零小数），DOGE 步长 0.0002 时 4 位刚好卡边界。
**步长 = 相邻刻度差 ⇒ 它才是「几位才能区分相邻刻度」的唯一判据**（`axisDecimalsForTicks`）。

🔴 位数用 `Math.log10(step)` 推，**不用 `new BigNumber(step).decimalPlaces()`**：d3 的刻度值带浮点尾巴
（实测 `0.30000000000000004 - 0.1 = 0.19999999999999998`），十进制位数会算出 17 位；`log10` 只看量级，
对尾巴免疫。整十次幂再加 `1e-9` 挡住 `log10(0.001)` 落在 `-3.0000000000000004` 那侧多吐一位。
舍入本体仍在 `BigNumber.toFormat` —— 刻度是**标尺不是结算值**，不进下单 / PnL / 结算路径。

### A-13.4 X 轴**必须**有秒档；不能复用概率图那个格式化器

`makeTimeTickFormatter`（概率图）最细只到 `HH:mm`。本图横轴按 D1 **随数据延展**（下限 60s）⇒ 5m 窗刚
开盘时跨度只有 60~300 秒，`HH:mm` 会把四个刻度**全印成同一个 `15:40`**。故另立
`makeUnderlyingTimeTickFormatter(spanMs)`：`< 10min` 带秒，否则 `HH:mm`（daily 档最多跨 24h，两档够用）。
**不去改概率图那个**——那是顺手改无关代码。

官网 X 轴间距是**非均匀**的（实测 `3:50:04 · :08 · :19 · :28 · :37 · :46`，4s 后跳到 9~11s），那是 TV 的
行为；d3 时间刻度给的是均匀圆整时刻，更好读，**不抄**。

### A-13.5 三处「看起来该抄」的官网细节，逐条否掉

| 官网细节 | 我们 | 判据 |
|---|---|---|
| 网格线**实线**（Price 档）/ 虚线（Prob 档） | 两档统一**虚线** `2 4` + `--color-border` | 官网自己就不自洽；同 A-7（tech facet）的既定取向：**内部自洽优先，不特判官网** |
| 刻度与线重叠时**淡化 / 隐藏**（实测 `$63,900` 被橙线压到褪成近白、`$63,920` 被 pill 盖住整条消失） | **不做** | 那是 canvas 自绘的必要补丁——标签与线共处一个 pane。我们标签活在 `innerWidth` 之外的留白里、beat 线 `x2={innerWidth}` ⇒ **结构上不会重叠** |
| 右端 `Target` pill（灰底白字，钉右边缘、纵向跟着 target 线走） | **不做**，维持 D25 | 🔴 实测**证实了 D25 的前提**：官网 y 域**不含** target——3:45 那窗 target `$63,954.88`、轴只到 `$63,915…$63,925`，target 线被**钳到 pane 顶部**（按标签 y 位反算，位置对不上真值）。我们 D1 规定纵轴恒含 beat ⇒ 越界永不发生，pill 无存在意义；且它会吃掉刚给刻度的那条留白。另：截图里 pill 上那个 `⌄` 不是它的一部分，是背后 "View past events" 按钮 |

### A-13.6 🔴 右侧刻度带**没有「够大的常数」**——宽度必须由最长标签算出

本票原方案是「新增 `UNDERLYING_MARGIN = { ...MARGIN, right: 60 }` 只给这张图」。**实测当场否掉**：
DOGE 在步长 5e-6 时刻度是 `$0.070210`（9 字符，实宽 ≈50px），60px 带宽扣掉 4px 缝只剩 48px，
末位数字被 SVG 的 `overflow: hidden` 削掉一竖，顶格读成 `$0.07021(`。同一个 DOGE 在 5 位小数时
只剩 **4px** 余量——5 位是擦边过，6 位必裁。

关键是**砍位数不是出路**：DOGE 的波动就发生在第 6 位，位数是这一档唯一的信息量；而位数**无上界**
（窗越平、域越窄、步长越小）⇒ 任何常数都只是把翻车点往后挪。故改成 `axisGutterWidth(labels, minWidth)`：
带宽 = `缝×2 + ceil(最长标签字符数 × 6.2)`，下限取概率图的 `MARGIN.right`（短标签如 `$152` 时不让价格图
的曲线区反而比概率图宽——那会让 Price↔Prob 切换看到曲线区忽宽忽窄）。共用 `MARGIN` 一字未动。

字宽 6.2px 是估值（10.5px 数字字形实测 ≈5.6px/字符，取整留余量）——SVG 里量真实字宽要
`getComputedTextLength`，那是渲染后的事，做不到布局前。

**实现顺序因此被反转**：纵轴（域 → scale → 刻度 → 标签 → 带宽）必须**先于** `innerWidth` 算完。
不构成循环依赖——纵轴只依赖 `innerHeight`。

### A-13.7 🔴 X 轴两处只有实机才暴露的坑

**最左那个刻度会被裁。** 图区左边只有 `MARGIN.left` = 4px，而 5m 窗刚开盘时 d3 的第一个时间刻度正好
落在 x≈0，`textAnchor: "middle"` 让半个标签（`18:19:00` 约 41px）溢出 SVG 左缘 16px，读成 `19:00`
（连续三次刷新 100% 复现）。修法是 `tickTextAnchor(x, label, leftBudget)`——**只把真会越界的那一个**
改左对齐，不整排偏移、也不去加宽 `MARGIN.left`（那是共用常量，且会白留一条左边距）。

**刻度数请求值不等于结果。** d3 时间刻度会**吸附到自然间隔**（1/5/15/30s…）：`X_TICK_SPACING = 100`
在 704px 宽上请求 7 个，60s 跨度上被吸到 5s 一格 = **13 个标签**（实测，很吵；标签宽 41px / 间距 58px
不重叠，但读起来是噪声）。放宽到 140 使目标数落到 5 ⇒ 吸到 15s 一格 = 5 个。**这条在概率图上不存在**——
那边跨度是小时~月，永远吸附到分/时/日级。

### A-13.8 判据与证据

**官网实测（本机 agent-browser，2026-07-30；`btc-updown-5m-*` 连续四窗，含一窗盯活 ~75s 到窗后）**：

| 量 | 观测 |
|---|---|
| Y 刻度数 | 4~7（随自动缩放的域变） |
| Y 标签格式 | `$` + 千分位 + **零小数**，如 `$63,925`；从不带小数、不缩写 |
| Y 步长阶梯 | {2.5, 5, 10}——2.5 步配零小数即出不圆整标签 |
| 轴线 / 刻度线 | 无；只有横向网格线，一条对一个标签 |
| 标签位置 | pane 内右端留白（网格止于 x≈820，标签占 x≈833→877） |
| 字号 / 色 | ~11-12px，灰 ≈ `#77808D`，`inter` |
| X 刻度 | 独立 852×28 canvas 条，6~7 个 `h:mm:ss AM/PM`，间距非均匀 |
| Y 域重缩放 | 同一窗内步长实测 2.5 → 5 → 10 三跳，每跳整套标签全换（窗尺度上「跳」，秒尺度上稳） |
| 现价 | **无轴上徽标**——只有橙色虚线 + 末点光晕 + header 文字 |
| Prob 档 | 轴位置/字号与 Price 档一致；5 个 `NN%`、网格改**点线**、无 target 线与 pill |

**单测**（`underlyingChartFormat.test.ts`，26 条）：

- 步长→位数从 BTC 的 50 步铺到 DOGE 的 0.0002 步共 7 档（含 1 / 0.1 / 0.01 / 0.005 四个跨越整位的边界）
  + 浮点尾巴用例（断言里**先自证差值真的是** `0.19999999999999998` 再断位数）+ 整十次幂
  + 刻度不足两个的回落 + 退化步长兜底。
- 刻度带宽度：把 A-13.6 那两个实测数钉成用例——`$0.070210` 要 64px（原方案的 60 在此裁字）、
  BTC 零小数只要 52px、多标签取最长、短标签落回 46 下限。
- X 轴对齐：x≈0 改左对齐、图区内部保持居中、左侧空间刚够半个标签的边界（x=20 挪 / x=21 不挪）。
- 时间粒度切档钉 59s / 9min / 10min / 24h 四个边界，判据取**冒号个数**而非字面串（绕开 locale / 时区）。

**本机实测（agent-browser，逐个 `<text>` 的 `getBoundingClientRect()` 对比 SVG 边界）**。三处裁切 / 噪声
（右侧 6 位小数越界 2px、最左时间刻度越界 16px、60s 跨度 13 个 5 秒刻度）都是**只有实机才暴露**的
——单测与 `tsc` 全绿时它们已经在了。这是本轮最大的一条教训：轴类改动的判据必须是**测量过的像素**，
不是「看起来有标签了」。

修后复测（viewport 1280 ⇒ SVG x 88→856，`gutter = 768 − 4 − innerWidth`，`innerWidth` 从网格线的 `x2` 反读）：

| 盘 | 刻度形态 | 字符 | 带宽 | 右侧余量 |
|---|---|---|---|---|
| DOGE（开窗首分钟，步长 5e-6） | `$0.070105 … $0.070125` | 9 | **64** | +2.47px |
| DOGE（5 位） | `$0.07015 … $0.07020` | 8 | 58 | +2.33px |
| ETH | `$1,917.0 …` | 8 | 58 | +5.66px |
| XRP | `$1.0790 …` | 7 | 52 | +2.19px |
| BTC | `$64,484 … $64,488` | 7 | 52 | +2.19px |
| HYPE（走到 46 下限那支） | `$53.80 …` | 6 | 46 | +2.05px |

六个量级、观测到 0/1/2/4/5/6 位小数，**无一裁切**，带宽随内容 46→52→58→64 逐档跟上。

- **最左刻度**：横轴是「末点往左补 60s」的滑窗 ⇒ 第一个刻度会**扫过 x=0**。抓到正好 x=0 那帧
  （DOGE `18:35:45`，26 秒内采样 130 帧一直贴在 x=0）：`text-anchor="start"`、左缘 92.00
  = SVG 左缘 + `MARGIN.left` 4，完整在内；若仍 `middle` 会从 71.74 起 ⇒ **溢出 16.3px**，正是旧 bug。
  9 次刷新的最左余量 123.7 / 88.7 / 77.1 / 100.4 / 65.4 / 42.1 / 18.7 / 15.67px 全部在内。
  闸有余量：切换点在 plot-x ≤ 20.8px，真实半标签 20.26px ⇒ 留 `middle` 的刻度不可能碰到边。
- **刻度密度**：60s 跨度稳定 4~6 个标签、间距**恰好 15s**；跨度过 ~2min 后 d3 自己吸到 30s / 4 个。
  13 个 5 秒刻度那一档再未出现。
- **概率图零回归**：网格 `x2=718` ⇒ 绘图区右缘 `88+4+718 = 810`，与改动前逐像素相同（既没变窄也没变宽）；
  点线 `2 4`、右轴 `0%…52%` 在 x=822。价格图恒 ≤ 810（BTC 804 / 9 字符 DOGE 792）——**46px 下限确实在
  兜「Price 档不许比 Prob 档宽」这条**。

**存量噪声（非本轮引入，未动）**：详情页每次挂载有一条
`An empty string ("") was passed to the src attribute` —— 图表不渲染任何 `<img>`，与本轮无关，另案。

**未做**：hover 十字线 + tooltip（官网有，DOM `div`：橙 `$63,930.74` 12px + 灰 `3:47:28 PM` 11px，窗后追加
`(market closed)`）——独立一票，不在本轮。刻度密度与留白宽度只在实机目视核过，无像素基线。

## Addendum 14（2026-07-30，详情页挂常驻分类导航条：**照稿的是导航条，不是整个 header 块**——这是对设计稿的显式偏离）

> 承 Addendum 10~13 的详情页。本轮只动详情页顶部那一条 chrome，不动取数、不动投影、不动任何域计算。
> 起点是设计稿 commit `18e25720`：三个 detail 稿（`prediction-detail` / `-5m` / `-weather`）删掉
> 「Back to markets」按钮、改挂共享 `PredNav`。

### A-14.1 🔴 `standalone` 导出 HTML **不是判据**——它是改动前的陈旧产物

同一个稿子 commit 里新增的 `Hyperliquid Terminal (Web, standalone).html`，`PredNav` **grep 零命中**；
渲染它（agent-browser）看到的详情页还是「Back to markets」。也就是说**打包产物落后于 `.jsx` 源码**。

推论：对 Sigla 的 mockup，**判据只能是 `pc/*.jsx` 源码**。standalone HTML / `.thumbnail` / `shots/`
这些产物随时可能是上一版。「我渲染稿子看过了」不构成证据——要先确认那份产物里有你要找的那个符号。

### A-14.2 照稿全量会连带改标题布局 ⇒ **只搬导航条，不搬 header 块**

稿子三处 `PredNav` 调用都**不传 `title` / `sub` / `showHeader`** ⇒ 走默认分支，详情页顶部会出
`h1「Prediction Markets」`(26px) + 全站统计副标 + 搜索框 + Deposit + 「My Predictions ▾」下拉。
本轮**刻意只搬分类 tab 那一行**。三条判据，任一条单独都不足以定案，合起来才够：

1. **两个 `<h1>` 打架**。稿子的 market 标题在**图表卡内**（20px），卡外只有 PredNav 的 h1；app 的
   market 标题在**卡外**（`<h1>` 22px，既有分歧）。全量挂上 = 卡外叠两个大标题、一页两个 `<h1>`
   ⇒ 要么放弃全量，要么**连带把 market 标题挪进图表卡**——后者不在「加导航」的范围内。
2. **统计副标详情页拿不到**。它的数据源 `summary` 来自 `useTrendingEvents`，详情页今天不拉这份。
   为一行文案在每个详情页多发一次全量 trending 请求，代价与收益不成比例。
3. **官网佐证**。同批传的 Polymarket 实拍（`mockups/Sigla/uploads/pasted-1785415903907-0.png`）：
   详情页顶部**只有分类条**，没有标题块、没有统计副标——详情页的主语是那个 market。

这是对 ADR-0061「稿是视觉权威」的一次**显式偏离**，记在这里是为了让下一个对稿的人知道
「header 块缺失」是决策不是遗漏。搜索框与 My Predictions 入口详情页确实没有（要回列表才有），
若日后有人抱怨，正解是选当初 grilling 的 C 档（搬操作、仍不搬标题块），而不是回到全量 A 档。

### A-14.3 「Back to markets」删掉 ⇒ 导航条从体验升级成**唯一出口**

照稿删按钮，连带清 `BackButton` 组件、`PredictionDetailPage` 的 `onBack` prop、路由里的 `onBack` 接线。
删得掉的判据是**功能被覆盖**：点任一 chip 即导航回列表；且 app 原来的 `onBack` 本就是硬编码
`navigate("/prediction")`、不带 category/q，从来不是真「返回」。

由此推出一条布局硬约束：**导航条必须挂在 `isLoading` / `not-found` 三态分支之外**。以前 not-found
态还有返回按钮兜着，现在它是那一态里唯一走得出去的控件——挂进分支里就是把 not-found 变成死路。

🔴 **守这条的 e2e 必须深链一个不存在的 slug**。先写的两条（「详情页挂同一条导航条」+「点 chip 走得回
列表」）都走**成功分支**——把 `<CategoryNav>` 包成 `{detail && …}`，它俩照样全绿，而那正是本约束
唯一要防的改法。第三条（`prediction-journey.spec.ts`「not-found 态导航条仍在且点得动」）才是真闸，
已验红。**要求存在于哪一态，测试就得跑到哪一态**——这是本仓「翻面不报错只是测了别的」的又一次复发。

### A-14.4 详情页**一个 tab 都不高亮**；`CategoryNav` 的 `undefined` 语义被改掉

稿子传 `tabValue={navCat}`（`PCApp` 记着上次选的分类，默认 Trending）。app 里 URL 没有这个信息，
且三个候选答案里两个会撒谎：

- 高亮 Trending（改前 `active` 缺省的行为）：用户可能是从 Crypto 列表点进来的。
- 高亮 event 自身的 category：同样撒谎，且更强——用户会以为自己在 Crypto 列表里。

⇒ 详情页选中态取**空集**。实现上 `CategoryNav` 的 `active` 改成**必传 + 显式第三值**：
`CategoryNavKey | "none"`，列表页自己传 `category ?? TRENDING_CATEGORY_KEY`（回落从组件里搬到调用方）。

🔴 **刻意不复用 `undefined` 表示「不高亮」**（本轮 code-review 抓出来的，初稿正是那么写的）：该组件
从前的 `undefined` 语义是「回落高亮 Trending」，沿用同一个值换新含义，会让 `<CategoryNav active={category} />`
这种既有写法**照旧编译通过而含义静默翻转**——只有手加的 `?? TRENDING_CATEGORY_KEY` 挡住了列表页那一处，
下一个调用方没有任何东西挡。必传 + 新字面量 ⇒ 每个调用点被编译期逼着表态。
（内部仍映射到 Radix `Tabs value=""` = 无匹配 trigger = 全未选中。）

🔴 这条**必须验红**才算数——它靠的是 Radix 的隐含行为，不是我们自己写的分支。验法：临时传
`active="trending"`，看「选中态是空集」那条 e2e 是否真的红（实测：红）。

### A-14.5 mockup 的「状态提升到 `PCApp`」在本仓**不需要做**

稿子 commit 把 `predCat` / `predQ` 提升到 `PCApp`，切分类或搜索时清 `predEvent` 回列表页。那是
**无路由单文件玩具的补丁**：它没有 URL 可用。app 的 category 是 **path 段**、`q` 是 **search 参**，
URL 已是唯一真相源；详情路由 `prediction_.markets.$eventSlug` 又是平级（非嵌套），点 chip 天然
就是导航到 `/prediction/$category` = 回列表 + 清搜索，与稿的 `setPredQ("");setPredEvent(null)`
逐条同义，**零额外代码**。照搬状态提升 = 给 URL 再造一个影子状态。

### A-14.6 落点：`CategoryNav` 上提到区块根，两个依赖**刻意不跟着上提**

`browse/` 与 `detail/` 是兄弟面，禁互引 ⇒ 组件必须上提到 `pages/prediction/` 根（两面消费，
`pnpm arch:dir-shape` 实测通过）。但 `categoryCopy.ts` / `predictionCategories.ts` **留在 `browse/`**：
根件引任意后代是 `no-sibling-face-import` 明文放行的，而 `categoryCopy` 里的 `useCategoryCopy`
（分类头 title/sub）只有 `browse/` 用——跟着上提就是本区块 CLAUDE.md 规则 3 点名禁的「投机上提」。

另**刻意没跟着上提**的还有 `predictionCategories.ts`：code-review 指出它已被 `routes/$locale/prediction*.tsx`
五处消费，「归属 browse」名不副实，经 `browse/` 中转是 Middle Man。这条**成立但不在本轮范围**——它是
先于本轮就存在的形态，动它要改五个路由文件的 import 且 `arch:dir-shape` 的判据（≥2 个**面**消费者，
routes 不是面）未验。记在这里当作独立一票的起点。

**未做**：详情页的搜索框与 My Predictions 入口（A-14.2 的 C 档）；mine 页不挂这一条（稿
`prediction-mine.jsx` 里 `PredNav` 零命中）；`.po` catalog **不重跑 extract**——`i18n:check` 在干净
develop 上就已经红（`packages/widgets` 的 `NumberField.tsx` 与 `apps/web` 自己的 `InstanceStrip.tsx`
都有 `#:` 行号漂移），重跑会把这些存量债折进本轮 commit。代价是 `Back to markets` 成为孤儿 msgid（无害）。

## Addendum 15（2026-07-30，三面统一顶部 chrome：**「不跳」只能由固定内容保证，不能靠内容恰好等高**——A-14 的 B 档被这个判据推翻）

> 承 A-14。上一轮把分类条搬去详情页时，我权衡的是「信息重不重复」，**漏掉了布局稳定性**这个判据。
> 结果：导航条在列表页落 `top:151`、详情页落 `top:74`，点一下跳 **77px**，mine 页干脆没有——
> 而当时**没有任何测试会红**。本轮只动这一条 chrome，不动取数语义、不动任何域计算。

### A-15.1 🔴 A-14.2 的三条理由今天全部失效或被反转

A-14.2 用三条判据否掉了「照稿搬整个 header 块」。逐条复核：

- 「**两个 `<h1>` 打架**」——真，但解法是把 market 标题降成 `<h2>`（视觉 22px 一字不改），不是放弃 header。
- 「**统计副标要多发一次 `useTrendingEvents`**」——**量错了**。该 hook 的 `queryKey` 是无参的
  `["prediction","trending"]` 且 `staleTime: 60_000` ⇒ 列表→详情是**缓存命中、零请求**。真正的代价
  是另一件事：`refetchInterval: 60_000` 会让详情/mine 页**常驻一条它们用不到的轮询**。见 A-15.3。
- 「**官网详情页也没有标题块**」——真，但官网的分类条是**紧贴全局 header 的全站 chrome**，它同样
  满足「位置恒定」。我当时把「官网没有标题块」读成了「不该统一」，而官网恰恰是统一的另一种实现。

### A-15.2 固定文案不是偷懒，是**唯一结构性**的不跳保证

标题块只要内容会变，「不跳」就依赖内容恰好等高——而它必然不等高：分类名长短不一、market 标题会
折行（22px 字 / 1300 容器，Polymarket 标题常超一行）、窄屏 `flex-wrap` 会让搜索框换行。

⇒ h1 恒为「Prediction Markets」、副标恒为全站统计。**这不是「懒得做动态」，这是本组件存在的理由**。
被挤掉的分类头文案与搜索结果计数移到**网格正上方**那一行（`PredictionPage` 内联，`browse-context-line`）
——它们本来描述的就是网格，不是页面；放那儿它们的出现与消失只推动网格，导航条纹丝不动。

推论：统计拿不到时（深链详情、缓存未命中）副标**渲空行而不是消失**（`min-h-[18px]`）。诚实性
（不渲 `$0 traded` 那种编造数字）与不跳在这里不冲突——不显示数字 ≠ 不占位置。

### A-15.3 chrome 里的取数**搭便车、不自己轮询**

`useTrendingEvents` 加了 `poll?: boolean`（默认 `true`），`PredictionNav` 恒传 `false`。
React Query 对同一 `queryKey` 的多 observer 取**最短**的 `refetchInterval` ⇒ 列表页的数据新鲜度
仍由网格那个 observer 保证，chrome 这个搭便车；一旦离开列表页就真的不再轮询。
不这么做的话，用户在详情页停留 10 分钟 = 10 次它用不到的请求。

⚠️ **`poll` 省的是重复 observer 的轮询，不是首发请求**（code-review 指出，初稿的 ADR 把这两件事混了）。
`PredictionNav` 的 `enabled` 是默认的 `true` ⇒ **bespoke / facet 面（crypto、weather、tech…）以及
detail / mine 各多一次冷取**——那些面此前靠 `PredictionPage` 的 `enabled: !isBespokeSurface` 完全不碰
trending。这是统一 chrome 的**既定代价**：副标要显示全站统计，就必须有这份数据。`PredictionPage` 里
那条 `enabled` 注释已同步改写——它原话「此处不再拉 trending，避免一次白拉的请求」在本轮之后是**假陈述**，
留着会让下一个人以为那些面零请求。

内核 hook 的 docblock **不写壳组件名**：初稿把 `PredictionNav` 写进了 `useTrendingEvents` 的注释里，
那是依赖方向反了（`任意 context ← apps/*`）。措辞改成内核级语义（「被动 observer」）。

### A-15.4 🔴 组件**自带内部间距，不吃宿主容器的 `gap`**——2px 是实测撞出来的

初版 `PredictionNav` 用 fragment 返回两个兄弟节点，于是标题块与分类条之间的距离由**各页容器**决定：
列表页 `gap-[18px]`、详情/mine `gap-4` ⇒ 分类条落 **151 vs 149**，仍差 2px。改成自带 `div` + 固定
`gap-[18px]` 才真正收敛。

判据：一个「三面共享的固定 chrome」，它的高度不该由宿主决定——否则每接一个新面都要重新验一遍。
（同理三面容器 padding 统一 `py-5`。这翻了 A-14 那轮「padding 不动」的决定：那时判据是「稿子那次
没改 padding」，现在判据是「不许跳」，2px 也是跳。）

### A-15.5 顺带补上一个真实的入口洞：**列表页此前没有 Polymarket 充值入口**

A-14 里我判断「Deposit 已在全局 topbar ⇒ 不搬」——**错的**。顶栏那个 Deposit 走 `pages/funding`，
是 **Hyperliquid 入金**；Polymarket 充值是 `PredictionDepositDialog`（ADR-0081），此前只挂在票据的
余额不足分支与 mine 的 `ProfileHeader` 上。⇒ 用户在 `/prediction` 想充值，得先点进某个 market 或先去
mine 页。稿子 header 里那个 Deposit 正是补这个洞的，本轮跟着搬进来（`PredictionDepositDialog` 因此有了
第三个消费者，`arch:dir-shape` 的 ≥2 要求照旧满足）。

搜索框同理改为**恒渲**：此前 `canSearch = !isBespokeSurface` ⇒ 它其实只在 Trending 面出现过。
改成恒在 + 恒定导航 `/$locale/prediction?q=`（**不能用 `to: "."`**：detail/mine 那两条路由没有 `q`
这个 search 参，原地改 search 会写出一个谁也不读的参）。对列表页这是**零行为变更**，且正好兑现
PRD story 8 那句「空分类里搜索无用但无害；搜索框消失是死路」。

### A-15.6 🔴 「不跳」必须立机器闸，否则它一定会长回来

新增 e2e「导航条在全部 prediction 面上落在同一个 y」，遍历 list / category / detail / **not-found** /
mine 五条路由取 `boundingBox().y`，断言**取值集合 size === 1**、**不给容差**（2px 也是跳，容差会让
「差一点」悄悄长回来），失败信息直接打印各面 y 值。已验红（把详情页 `py-5` 改回 `py-[18px]` 即红）。

理由是 A-14 那次跳 77px 时**零测试变红**。覆盖面刻意含 not-found——那一态没有任何页面内容撑着，
最容易被漏掉。

🔴 **这条闸盖不住第二个抖动源**，需要另一条：它等统计副标出现后才量，比的全是「有内容」版，而
「同一个面在数据落地前后」是另一回事——空副标由 `min-h-[18px]` 定高 18，有内容版若不钉 `leading`
会走 preflight 的 `line-height:1.5` = **18.75px**，落地瞬间整块下移 0.75px（浏览器实测确认 18.75→18）。
⇒ 加第二条 e2e 直接断言副标 `boundingBox().height === 18`，已验红。
教训与 A-14.3 同型：**一条测试只覆盖它实际跑到的那个状态**，别用它去声称一个更大的不变式。

同时改掉两处**因本轮而退化成空断言**的既有断言：`updown-instance-strip.spec.ts` 里两条
`getByRole("heading", { level: 1 })).toBeVisible()`，注释原文是「页面本身渲出来了（否则这条断言等于
什么都没测）」——h1 固定之后它在 not-found 态也绿，正好变成注释警告的那种空断言 ⇒ 改 `level: 2`。

### A-15.7 代价与遗留（code-review 补记）

- **页面级语义标题消失**。三面 h1 恒为「Prediction Markets」，market 标题与「My Predictions」降为 `<h2>`
  ⇒ 文档大纲不再描述「这一页是什么」。这是「不跳」换来的，明确记账。连带把 `updown-instance-strip.spec.ts`
  两条 `level: 1` 断言改成 `level: 2`——不改的话它们会**退化成空断言**（h1 在 not-found 态也在）。
- **`categoryCopy.title` 已删**。它读的就是 chip label 那份 `useCategoryLabels()`，h1 固定后没有消费者，
  而分类名此刻正由高亮的 chip 表达。删它零 i18n 影响。
- **孤儿 msgid `Search results`**。页面 h1 的搜索态文案随本轮消失，`.po` 里那条成孤儿。**catalog 仍不重跑
  `lingui extract`**——`i18n:check` 在干净 develop 上就已经红（`widgets/NumberField.tsx` 与
  `apps/web/InstanceStrip.tsx` 双 `#:` 行号漂移），重跑会把存量债折进本轮。同 A-14 的 `Back to markets`。
- **mine 页出现两个「Deposit」按钮**（`PredictionNav` 一个 + `ProfileHeader` 一个），拉起同一个弹窗。
  功能无害但可及名重复；e2e 靠 `prediction-profile-header` testid 指名后者。**是否删掉 `ProfileHeader`
  那一份是产品决策，未擅自做**——留待明确后再动。
- **跨面搜索不 `replace`**。从 detail / mine / facet 面敲下第一个字符是一次真正的跨页导航，`replace: true`
  会把用户刚才那页从历史里抹掉、返回键回不去（review 抓出来的）。⇒ 只有已经站在 `/prediction` 上时才
  `replace`，其余留一条历史。

**未做**：把 chrome 提到路由 layout 层（真·共享、切页 DOM 不重建、横滚位置不重置）。那要把四条
`prediction_` 平级路由改回嵌套并重排父子 `validateSearch` 契约，是独立一票。今天三面各渲一次，
位置由上面那道闸守住。

## Addendum 16（2026-07-31，通用详情页顶卡照稿重排：**概率图 y 轴是 multi / binary 两套规则**——现码把 binary 的规则误推广到了 multi，且步长从来不是整数）

> 本轮起于「照最新设计稿优化通用详情页 Chart 卡片」。按惯例先实测官方
> （agent-browser 抓 6 个事件：multi ×4 + 2-outcome ×1 + 纯 binary ×1），结果**推翻了我自己的初版方案**
> ——初版判定「y 轴不用改」。只动详情页顶卡的结构 / 视觉 + 轴刻度取值，不动取数语义、不动金融派生。

### A-16.1 🔴 y 轴：multi 恒 [0,100]，binary 才自适应——现码两条都不对

实测（截图存 scratchpad，事件 slug 见下）：

| 形态 | 官方 y 轴 | 样本 |
|---|---|---|
| multi（≥2 线） | **恒钉 `[0,100]`，五档 `0/25/50/75/100`** | `largest-company-end-of-july`（peak≈95%）· `2nd-largest-company-end-of-july` · `3rd-largest-company-end-of-july` · `fed-decision-in-september`（**max 仅 78% 仍到 100**）· `mlb-sf-sd-2026-07-30` |
| binary（单线） | **数据自适应 + nice 步长**：`0/10/20/30/40`（max≈35%） | `bitcoin-more-valuable-than-any-company-before-2027` |

decisive 样本是 Fed 盘：最高线 78%，轴仍画到 100% —— 任何自适应规则都会截在 80。

现码 `probabilityAxisMax` = `ceil(max×100 / 4) × 4 / 100`，对**两种形态一视同仁**，于是：
- **multi 不该自适应却自适应**（51% 的盘出 `0/14/28/42/56`）；
- **binary 该自适应但步长不 nice**（`max/4` 恒产生非整刻度）。

⇒ 改成按**线数**分派：`≥2 线` → axisMax = 1、ticks = `[0, .25, .5, .75, 1]`；`1 线` → 步长取
`{1,2,5}×10ⁿ` 里 `raw = max/4` 的 nice 值，axisMax = 步长向上取整到覆盖 max，ticks 按步长铺。
`max 0.35 → 步长 0.1 → axisMax 0.4 → 0/10/20/30/40`，与官方实拍逐字相符。

**为什么之前是对的、现在不对**：PRD §官方规格 那两个样本（`max 57.9% → 轴 60`、`max 96.2% → 轴 100`）
当时是真的量到的，现码的公式精确复现了它们。今天 5 个 multi 样本一致给 `[0,100]`（含 max 78% 那个
——旧公式会给 80）⇒ **官方在这期间改过 multi 的轴规则**，binary 则仍自适应。
不是「当初量错」，是**取证会过期**：轴这种纯视觉规则没有任何测试或类型能告诉我们上游变了，
只能在每次碰它时重新量。**同一张图的两种形态可以有两套轴规则**，以后按形态各自取证。

⚠️ 中途读到过一次 `0/20/40/60/80`（1H 档），是**过渡帧假象**：重测两次都回 `0/25/50/75/100`。
轴类结论一律取「等图稳定后连读两次一致」的值——同 A-13「轴类改动判据只能是量过的像素」。

刻度**取值**仍不下沉成 domain 公式之外的东西：nice 步长是 5 行纯函数、有 BigNumber 精度要求
（`0.1` 的浮点尾巴会印出 17 位小数），故留在 `probabilitySeries.ts`，不像 A-13 那样交给 d3。

### A-16.2 顶卡吃掉标题行与 stat strip：两张卡合成一张

照稿（`pc/prediction-detail.jsx` 的 `enhanced` 分支 = `cat !== "Crypto"`，与 `prediction-detail-weather.jsx` 同构）：

```
[缩略图 44] [分类徽标]              ← 原先在卡外的标题行，收进卡内
            [h2 标题 20px]
──────────── hairline ────────────
[headline：binary 出 `51% chance ▾4.2 pts`；multi 无]
[概率图]
[📈 $3.2M Vol. · 💧 $766K Liq. · 🕐 Ends 1 Aug]        [1H 6H 1D 1W 1M ALL]
```

原先卡顶右的时间框段控移到**卡底右**；原先独立那张 `Volume / Liquidity / Ends` stat 卡**删除**，
内容变成卡底左的内联 meta 行。`stalePanelClass` 随之从两处（标题行 + 主体）收成一处包整棵。

updown 详情（`UpDownChartCard` / `UpDownDetailBody`）**不在本轮射程**——它的卡另有 A-9/A-12/A-13 定案，
`Stat.tsx` 因此仍有消费者，不是孤儿。

### A-16.3 headline 分派：multi 压根不该有大字

官方与稿一致：**multi 顶部没有任何 headline 数字**，读数全在图例行 / 末端标签里；只有 binary 出
「`7% chance` + `▾25%`」。现码对两种形态都渲 30px 大字 ⇒ multi 那个数字与图例行是**同一份读数的重复**。

⇒ binary 保留、降到 22px 并改内联（`51% chance ▾4.2 pts`）；multi 删掉，读数交给既有的
**三分派**（1 线裸图 / 2 线末端跟随标签 / 3–4 线顶部图例）。

⚠️ 稿的 multi 分支是**恒渲图例行**（含 2 线）。本轮**不照做**：三分派出自官方实测 PRD，
按 ADR-0061「既有 web = 逻辑权威、mockup = 视觉权威」，形态归前者。

### A-16.4 三处显式偏离（官方 / 稿各偏一处半，逐条记账）

| 项 | 官方 | 稿 | 本仓取 | 理由 |
|---|---|---|---|---|
| **Liquidity** | 无（卡底只有 `[NEW] · $X Vol. · 🕐 End`） | 有 `💧 $548K Liq.` | **有** | 数据是真的，稿是我们自己的设计权威，Liq 对深度判断有用 |
| **delta 单位** | `▾25%`（**实为百分点却印 `%`**：32%→7%） | `pts` | **`pts`** | 官方拿 `%` 印百分点是它自己的口误，照抄会误导 |
| **binary 大字颜色** | 恒品牌色 | 按涨跌（`head.color`） | **按涨跌** | 与票据 Yes/No 语义色同源，全局一致 |
| **分类徽标** | `Finance · Business` 纯文本面包屑（两个 tag，都是链接） | 单个 accent pill | **pill** | 面包屑要第二层 tag 的策展口径，本仓没有；pill 与列表卡视觉一致 |
| **评论数 `1.2k`** | 无 | 有 | **省略** | 本仓无评论区 ⇒ 死指标（ADR-0061「真或省略，不上假数据」） |

### A-16.5 分类徽标的数据源：派生进内核，避免两个文件被迫上提

详情页**直连 Gamma**（`fetchEventBySlug`），`tags[]`（slug 数组）已在手 ⇒ **不动 BFF 线格式**
（票 11 裁掉的 `commentCount` 那条约束只管浏览面的 wire）。

派生落 `contexts/prediction`（`categoryKeyForTags(tags) → key | null`，复用
`PREDICTION_SURFACE_REGISTRY` 的 `surfaceRootTags` + crypto/weather 两个 bespoke 面的 tag 口径），
`EventDetailView` 加 `categoryKey`，壳只做 `key → i18n label`。

**为什么不放壳**：壳侧要拿 `predictionCategories.ts` + `categoryCopy.ts`，而它们住 `browse/`，
`detail/` 引它们撞「兄弟面禁互引」lint error ⇒ 得把两个文件上提到区块根。tag 口径本来就在内核，
放内核**零上提**。另：`economics`/`culture` 的 category key ≠ tag slug（`economy` / `pop-culture`），
必须比 `surfaceRootTags()` 而不是比 key——这个坑 registry 已经封好。

命中不了任何面 → **不渲徽标**，不编造。稿上的 `NEW` 与 weather 稿的 `Daily` 徽标同样省略
（通用详情页无 `isNew` / 无 cadence 概念）。

### A-16.6 窗口 chip 行不在本轮（另开票）

稿与官方都有 `Past ⌄ · Jul 31 · Aug 31 · Sep 30 · Dec 31`。实测坐实它是**兄弟 event 的导航链接**
（每个 chip 指向不同 event slug）+ 一个 `View past events` 下拉 —— 与 updown 的 `InstanceStrip`
**同构**，那条脊柱可抄。但它是**新能力不是重样式**：要探 Gamma series 的兄弟 slug、定「哪些事件算周期」、
决定与 `InstanceStrip` 共不共代码，blast radius 远大于卡片重排 ⇒ 单独一票。

### A-16.7 官方还有两处本轮**主动不跟**

- **官方图表卡不是填充卡**（白底 + hairline 分隔）。本仓设计系统走填充面板（`docs/design-system` 的
  「少用边框、用填充面区分」持久偏好）⇒ 保持填充卡。
- **x 轴日期刻度官方有**（`Jun 28 / Jul 12 / Jul 26`；1H 档出 `11:00 AM`）。稿的 `ProbChart` 留了
  `padB=22` 却不画标签，是 mock 的简化 ⇒ **保留现码的 x 轴**，不按稿删。

## Addendum 17（2026-07-31，详情图卡恒高 + 图三态：**「加载完不跳」不能靠占位调到恰好等高**——A-15 的判据在图上再次生效）

大佬报的现象：「prediction detail 的 chart card 在数据加载中和加载成功后高度不一致，页面会跳动」。

### A-17.1 实测：跳 24.75px，且**只在 3–4 条线的事件上跳**

改动前的分支是二元的：`series.length > 0 ? <ProbabilityChart/> : <div className="h-[260px]">空态</div>`。
`ProbabilityChart` 是 `flex-col gap-1.5` + **可选图例行** + 高 260 的 SVG，而图例只在
`mode === "legend"`（3–4 条线）时才渲 ⇒ 浏览器实测：

```
box(loaded, 3 线) = 284.75   ← 260 + gap 6 + 图例 18.75
box(pending/空态) = 260
```

**18.75 = `text-[12.5px]` × preflight `line-height:1.5`** —— 与 A-15 那 0.75px 是同一个来源。
binary（1 线 `bare`）与 2 线（`endLabels`）都没有图例 ⇒ **那两档从来不跳**，这也是它能潜伏这么久的原因：
只有 multi 事件复现得出来。

### A-17.2 🔴 修法是**恒高盒**，不是「把占位调到 284.75」

把占位改成 `h-[285px]` 能让截图里那个 case 不跳，但它是**巧合式保证**——A-15 已经用一整轮证过这条：

- 「这次有几条线」要等数据回来才知道。**候选腿数 ≠ 最终线数**：没历史的腿被
  `projectProbabilitySeries` **整条剔掉**（A-9 既有决策），4 腿事件完全可能落成 2 线 `endLabels`
  ⇒ 按 `chartRows(detail).length` 预判 mode 必然错一部分场景。
- updown 侧还有第二个维度：Price 档无图例、Prob 档有 ⇒ **切档也是一个抖动源**（这次一并修掉）。

定案：新增 `detail/chart/ChartBox.tsx`，外框高钉死 `CHART_BOX_HEIGHT`，图例 `shrink-0`、
SVG `flex-1 min-h-0` 吃余量（高度改由 `ParentSize` 量出，不再是组件内常量）。
**图 / 加载态 / 空态 / 已结算 Outcome 卡五个分支全部塞进同一个盒子。**
占位拆成 `ChartPending` / `ChartEmpty` **两个组件**而非一个带 `pending` 旗标的：旗标为真时
`children` 被静默丢弃、testid 也跟着条件化，读的人分辨不出哪个分支在跑（code-review 提出）。

`285 = 260 + gap 6 + 图例 19`：图例行钉 `leading-[19px]`（取整，不留 18.75 的亚像素），
于是**单行图例时绘图区恰好 260 = A-16 定的稿上尺寸不退化**；没有图例的档绘图区就是整 285。
窄屏图例 `flex-wrap` 换行时由 `flex-1` 自动吸收，外框仍恒定——这是「结构性」的含义。

### A-17.3 顺带修掉一个**说谎的空态**：`usePriceHistories` 的出口没有 pending 信号

改动前，数据没到时 `points` 全空 ⇒ `series.length === 0` ⇒ 屏上写「No price history available.」。
那不是空态，是加载态。根因在 published language：`usePriceHistories` 返回**裸数组**，而空 `points`
同时是「还没取」「取回来就是没有」「响应缺这条腿」三件事，**壳在类型上就分辨不出**。

⇒ 出口改形 `{ series, isLoading }`（破坏性；`HeadlineChart` 两处机械对齐，browse 面布局不动）。

⚠️ **用 `isLoading` 不是 `isPending`**：`enabled: tokenIds.length > 0`，零腿事件的 `isPending` 恒真
⇒ 会永远挂着转圈；`isLoading = isPending && isFetching` 正好把「压根没发请求」排除。

这一条与 Addendum 12 定的「三态分辨」是同一条纪律——`PredictionDetailPage` 顶上早就按
`isLoading / isPlaceholderData / data === null` 分了三态，**图这一块是漏网的那处**。
updown 侧的 `usePriceHistory` 本来就返回 `UseQueryResult`（状态在手、只是没接出来）⇒ 内核零改动，
加一个 `probPending` prop 即可。

### A-17.4 🔴 两个抖动源 ⇒ 两条独立的闸（A-15 的教训逐字复用）

`apps/web/e2e/specs/prediction-chart-layout.spec.ts`：

1. **闸①（同一面，数据落地前后）**——`page.route` 卡住 `/batch-prices-history` 把 pending 拉长到
   可测，量 **`detail-chart-card`（整张顶卡）** 在 pending 与 loaded 两刻的高度全等。附一条
   **文案闸**：加载中不许出现「No price history available.」（高度钉住了文案照样能说谎，是两件事）。
2. **闸②（模式之间）**——multi 图例档 / binary 裸图档 / 空态 / updown Price / updown Prob /
   已结算 Outcome 卡**六处**，每处断言 `chart-box` 高 = 285 **且 `scrollHeight <= clientHeight`**。
   闸① 盖不住它：① 比的是同一个 market 的前后两刻，换 kind、换线数就出界。

🔴 **闸① 刻意不量 `chart-box`**（code-review 抓出的第一版就是这么写的）：`ChartBox` 用内联
`height` 把自己钉死，量它等于**问常量等不等于常量**——图例算错、SVG 撑破框、卡照样在跳，那种闸
也恒绿。卡高才是「页面跳不跳」的直接后果。闸② 量 `chart-box` 是另一件事：它守的是**契约本身**
（分支必须在恒高框里、内容不许溢出），故除高度外还断言不溢出——只比高度的话撑破框的 SVG 抓不到。

**不 `Math.round`、不给容差**——亚像素也是跳，round 恰好把 0.75 / 0.25px 藏起来（A-15 时 review 抓出过）。

🔴 **反证要红在被测的那条断言上**：第一次的反证（把 `height` 换成 `minHeight`）确实红了，但红的是
`toBeVisible`——`h-full` 的子节点在无定高父容器里塌成 0，图根本没渲出来，**高度断言压根没跑到**。
重做的反证复刻改动前的完整形态（外框不定高 + 占位内高 260 + 图 = 图例 + 固定 260 SVG），闸① 报
`数据落地瞬间卡高变了：413 → 438`——差 25px，正是本 Addendum 开头量到的那个 bug。
「红了」不等于「红对了」，这一条与 A-14 那次「两条用例全走成功分支」是同一类假绿。

### A-17.5 本轮**主动不做**的一件事

切时间框 / 切窗时图仍会闪一下加载态（新 `queryKey` 无 placeholder）。给
`usePriceHistories` 上 `placeholderData: keepPreviousData` 能保留旧曲线 + morph 过渡，
与 A-12「切窗不再整页 Loading」是同一条原则的延伸——但那是**新行为不是修 bug**，本轮范围只到
「高度不跳、文案不说谎」。另开票。

同样不在本轮：`browse/` 面（头条组图 / 卡片图）有没有同型的占位错配——`HeadlineChart` 这次只做
签名对齐，布局一行没动。

## Addendum 18（2026-07-31，crypto(updown) 详情页照稿还原：**稿的三态套不进服务端四态，多出来的那三态得自己找位置**——A-16 的尺子逐字复用）

A-16 明文写过「updown 详情不在本轮射程」。本轮补上，判据同 A-16：**只做卡片重排，新能力另开票**。
稿 = `docs/design-system/mockups/Sigla/pc/prediction-detail-5m.jsx`（`PCPrediction5mDetail`）。

### A-18.1 顶卡照稿重排：标题收进卡，读数行换主角

```
[缩略图 44] BTC Up or Down 5m  ● LIVE          ← 原先在卡外的标题行，收进卡内
            31 Jul, 13:50–13:55 · resolves on Chainlink BTC/USD
─────────────────────── hairline ───────────────────────
Price to Beat   Current Price                   03 : 48
$64,216.45      $64,211.49 ↘ −4.96            MINS  SECS
[图（含 `beat $64,216.45` 内联标签）]
[窗口切换条 ............................. Price | Prob]
```

三处实质变化，不是挪像素：

- **`%Up` 30px 大字删掉**。它是同一份读数的第三份拷贝（票据 `Up 58¢ / Down 43¢` + 盘口 `Last 57¢`
  都在同屏）。稿与官方都不给它——A-16.3 对 multi 用的就是这条判据。
- **`Current Price` 升为 30px 主角**，差值从「值下方」改到**同行 baseline**。已结算时 `Final Price`
  占同一个槽同一个字号（US 17/19 那条「价已定就别再显跳动的数」不变）。
- **行尾换成大时钟**（30px + `MINS`/`SECS`），非直播态才让位给 `Go to live market`。

### A-18.2 🔴 时钟与回归入口**天然互斥**——A-9 记的那处偏离随之消失

A-9 曾记「稿上倒计时与 `Go to live market` 互斥，本壳不是」。本轮它自己成立了：大时钟只在
`phase === "live"`（或代理挂时按倒计时降级）渲，而 live 窗的 `liveInstanceTargetSlug` **恒为 `null`**
⇒ 两者不可能同屏。未来窗仍同时有 `Upcoming · 3:41` 徽标与回归按钮——但那是**徽标**不是大时钟，
稿上那条互斥说的正是后者。

顺带修掉一处本轮自己造的重复：`LIVE` 徽标原先拼着 `· 4:38` 倒计时，与右侧大时钟同屏两份同一个数
（字号差 3 倍时更像两件事）。live 分支的后缀撤掉，`pending` 保留——那一态没有大时钟。

### A-18.3 四态徽标住标题行那一个槽

稿是客户端三态（`resolved | live | upcoming`），本壳是**服务端四态**（`pending / live / awaiting /
settled`，PRD D4）。稿只画了标题旁的 `● LIVE` ⇒ 那个槽按 phase 分派四种，零新槽：

| phase | 槽内 | 备注 |
|---|---|---|
| live | `● LIVE` | 倒计时在行尾大时钟，徽标不再重复 |
| pending | `Upcoming · 3:41` | 没有大时钟 ⇒ 倒计时留在徽标里 |
| awaiting | `● Settling` | 卡内另有虚线等待条（US 18），不动 |
| settled | `Settled` | 结论词在侧栏结束卡（Addendum 11） |

`window-phase-*` 四个 testid 一个不换——既有 e2e 量的判据没变，换 testid 只会让闸失联。

### A-18.4 stat strip 整张删掉，`Stat.tsx` 随之删

`Volume / Liquidity / Ends` 三项各自找到了更靠近语境的位置：Vol 早就在盘口卡头（`$18 Vol.`）、
Ends 进了 D1 的副标题（且以**区间**形式比单个日期更准）、Liq 进规则卡的四格 meta。稿在 updown 页
压根没有这张卡。

`Stat.tsx` 在 A-16 删掉通用页那张 strip 时还剩 updown 一个消费者（A-16.2 明记「不是孤儿」），
本轮之后**没有消费者了** ⇒ 按宪法「你的改动让它变孤儿就必须清理」删除。

### A-18.5 `Rules & resolution`：文案实测对得上官方，四格 meta 有一格刻意换掉

稿的 prose 与实盘 `gamma-api` 的 `description` 逐句同义（`btc-updown-5m-1785473700` 实测）：

> resolve to "Up" if the Bitcoin price at the end … is **greater than or equal to** the price at the
> beginning. Otherwise "Down". The resolution source is … Chainlink … BTC/USD data stream

**平局归 Up** 这条尤其要核——照抄一句没验过的结算规则会直接误导交易判断。核过了才硬编码。

**不直接下发 `description` 原文**：它是英文单语 + 带 URL 的三句样板，硬编码版可本地化且更短
（ADR-0059：英文串不烘焙进 domain，i18n 宏留在壳）。

四格 meta 取 `Window / Settlement / Source / Liquidity`——**稿的第二格 `Price to beat` 换成
`Liquidity`**：前者是顶卡读数的逐字复读（同屏两处同一个数），而 Liquidity 是 A-18.4 撤掉的三项里
唯一无处安放的真数据（A-16.4 已判过「Liq 留着，对深度判断有用」）。

### A-18.6 侧栏结束卡：**新建**而不是给通用卡堆 variant

稿的 `UDOutcomeCard` 与三 kind 通用的 `MarketClosedCard` 差四处——图标（↑/↓ vs ✓）、底色（淡涨跌色
vs 实心 primary）、结论词着色（按涨跌 vs primary）、底部整宽 `Go to live market`（有 vs 无）。
四处都不同就是另一张卡，往通用卡上堆四个开关只会得到一个满是分支的壳 ⇒ 新建 `UpDownClosedCard`。

- **只管 `resolved`**：`awaitingResolution` 仍走通用卡的沙漏档。稿没画那一态，且它的语义是
  「还没有结论」，套不进以结论为主体的卡。
- **方向从赢家 token 反查**（`winner.tokenId === detail.upTokenId`），不从 label 猜（CONTEXT §isYesNo），
  也**不另跑一遍 `windowOutcome`**——后者只认代理、lifecycle 优先链上裁决，两个真相源同卡并存会打架。
- 沿用 `market-closed-card` / `market-closed-outcome` 两个 testid。
- 侧栏与读数行尾**各有一个回归入口**（稿两处都有）：侧栏那处是票据被顶替后空出的主 CTA 位，
  行尾那个是读数旁的顺手入口，语义不同。

⚠️ **已知视觉重复**：已结算窗**冷加载**时，图区那张 `UpDownOutcomeCard`（A-9.2 的落地物）与侧栏这张
会同屏出现两个方向圆盘。两张卡答的是不同问题（价格事实 vs 结论 + 去向），且**热停留时图区是冻结曲线
⇒ 不撞**。稿没有这个组合（它 resolved 态照画曲线），属于我们特有的 A-9.2 决策副作用，本轮不额外处理。

### A-18.7 🔴 e2e 的探针被换了两次——两次都是被实测推翻的

`updown-instance-strip.spec` 有 16 处拿「整页读数变了没」当切窗判据，原先探的就是被 A-18.1 删掉的
`%Up` 大字。换探针的两轮：

1. **票据的 `Up 58¢`** —— 想当然地以为「同一个 `upChance`，同等判别力」。**实测不成立**：票据两侧订的是
   `useLiveProbability`（WS 实时价），确定性层的 WS 桩对所有 token 回同一个价 ⇒ 三个窗的票据**全印
   `Up 62¢`**，判别力为零。这条如果没跑就提交，16 条闸会一起退化成「62 一直等于 62」。
2. **副标题的窗口区间**（A-18.1 新增的那行）—— 它是这一窗的**身份**（由该 event 自己的 `endDate` 推），
   切窗必变。断言写成「与切换前**不同**」而不是钉死字面时刻：区间按本地时区渲染，钉字面会让闸在
   CI 与本机的时区差上假红。

已结算目标窗额外补一条正向证据（侧栏结束卡可见）——只留「区间变了」的话，页面渲成 not-found
也照样绿。

新增两条 A-18 专属闸盯**新引入的互斥语义**：直播态出大时钟且不出回归入口 / 已结算态反过来 + 侧栏是
带按钮的 updown 专属卡。⚠️ 已结算那条**不能**用 `SETTLED_UPDOWN_EVENT`：它的 slug 解不开成 Window
slug ⇒ 回归按钮本就不该出，拿它当夹具等于「测一个不存在的按钮不存在」。

### A-18.8 `Closing in Ns` 没有 e2e，判断收进纯函数

稿在票据上方挂 `⚠ Closing in 18s`（live 且剩 ≤20s）。**它的阈值与时钟转红的 30s 是两个数**，
不是笔误——合并会让警示条早出 10 秒，那是「还能从容下单」和「来不及了」之间的差别。

要 e2e 跑到这一态得让夹具 `endDate` 落在「当下 +20s 内」，而那种时间夹具在慢机器上会过期成假红
（`GO_TO_LIVE_EVENTS` 的注释记过同型顾虑）⇒ 三个条件的判断收进 `closingNoticeSeconds()` 纯函数
（直播窗 ∧ 盘还开着 ∧ ≤20s）并单测四个分支，调用点只剩两个已定型的变量。

### A-18.10 code-review 抓出的两处，都是「降级要按项退」的同一条

两条都由 review 抓到、都已修 + 配闸：

1. 🔴 **时钟顶掉回归入口**（真 bug）。行尾原写成「`clock` 有就渲 `clock`，否则给按钮」，而 `clock` 的
   条件含 `phase === null` 的降级分支 ⇒ **未来窗 + crypto-price 代理挂**时（phase 取不到、倒计时
   走 Gamma 的 `endDate` 照样非空）大时钟会顶掉回归入口——恰好在降级态里抽掉唯一一条回到能交易
   那一盘的路。A-18.2 说的「天然互斥」只在 `phase` 拿得到时成立，我把它当成了无条件成立。

   修法是**把互斥搬进结构**：`liveTargetSlug !== null` 一律优先给按钮，时钟只在没有别的 live 窗
   可去时才渲 ⇒ 不再依赖任何一个可能算错的条件。

   立闸要一份「**可解码的未来窗**」夹具（`FUTURE_WINDOW_EVENTS`）：既有夹具一个都凑不齐三个条件
   ——`GO_TO_LIVE_EVENTS` 的历史窗 slug 解得开但 `endDate` 早已过去（时钟本就不渲，闸恒绿），
   `UPDOWN_SIBLING_EVENTS` 的 `btc-up-or-down-next` 是未来窗但 slug 解不开（`liveTargetSlug` 恒 null，
   按钮本就不出）。**反证跑过**：把三元倒回去，红的正是 `go-to-live` 那条断言。

2. **副标题整块退**。`区间 · resolves on Chainlink BTC/USD` 整条 `<p>` 原先只由 `windowRange` 把门
   ⇒ 窗口两端缺一会把与它无关的**结算源**一起吞掉。改成两截各自可缺。

顺带收掉三处（同 review）：`GoToLiveMarketLink` 从两份逐字重复的实现抽成一件（`pill` / `cta` 两个
变体）；`beat` 内联标签改由调用方从 **BigNumber** 格式化后传入——图内部拿的是已 `toNumber()` 的
几何值，用它重新 format 等于让同一个数在图上与顶卡走两条精度路径（金融算术硬规则）；
方向派生 `upDownWinnerDirection` 落**内核**并单测（壳里写 token 比对就是第二个真相源，
`projectUpDownLifecycle` 内部已有同一条映射）。

### A-18.9 本轮**主动不做** / 记账

| 项 | 稿 | 本仓取 | 理由 |
|---|---|---|---|
| 副标题时区 | `ET` 硬缀 | **本地时区无缀** | 同页 chip / 倒计时 / 区间已全是本地（PRD D9a） |
| 图 x 轴刻度 | 无 | **保留现码** | A-13 量过像素定的；A-16.7 同款先例 |
| 图 y 刻度数 | 3 | **保留现码 4** | 同上 |
| 标题元素 | `h1` | **`h2`** | 页面 `h1` 是 `PredictionNav` 那个固定的「Prediction Markets」（A-15），一页一个 h1 |
| 右栏 `UDAssetRail` | 有（4 档 × 5 币 + %Up） | **另开票** | 跨资产 × 跨档取当前窗 slug + 概率 = 新能力，blast radius 进内核 |
| 底部 Activity / Comments | 有 | **省略** | 无成交流投影、无评论区（ADR-0061 真或省略） |
| 盘口 `Maker Rebate` / `+ Rewards` | 有 | **省略** | 无数据源 |
| 盘口标题旁 info 图标 | 有 | **省略** | 要新写 tooltip 文案，非视觉重排 |

`UpDownDetailBody` 被 react-doctor 标了 `no-giant-component`（主组件 317 行）。**本轮不拆**：
改动前它就是 309 行，+8 是净增量；拆它是独立的一票，混进照稿票会让 diff 读不出「哪些是稿要求的」。

`apps/web` 的 catalog 顺带补上了 A-16 那票漏跑的 extract（`{chanceText} chance` / `Vol.` / `Liq.`
三条）——lingui 无法只提本轮这批。

---

## Addendum 19（2026-08-04，顶栏 `My Predictions` 升级为账户下拉：**「不做下拉」当年是有前提的取舍，前提到期就该复核**——顺带把两条写进注释的「做不了」订正掉）

**背景**：`PredictionNav` 右上角那颗 `My Predictions` 一直是纯链接按钮。文件里写着为什么：
「稿子说 account dropdown 但**只有一项** ⇒ 做按钮不做下拉；有第二项再升级」。稿
（`prediction-pc.jsx` `PredNav` 586–711）里那是个账户下拉：余额头（`Portfolio` / `Cash`）+ 四项菜单。

本轮把它升级成下拉。四项菜单只上两项，余额头只在打开时取数。

### A-19.1 🔴 两条写死在注释里的「做不了」，今天都只剩一半

这两条都不是「当年写错了」，是**前提到期**——它们各自都被后来的某一票局部推翻过，但注释没跟：

| 注释原文 | 今天 | 何时失效 |
|---|---|---|
| `positionsSummary.ts`：「刻意不叫 Portfolio：**不含现金（Cash 要 L2 鉴权，Phase-2b）**」 | **已作废**。pUSD 余额链上 `balanceOf` 免鉴权、任意地址可查 | Cash 卡复活那票（Addendum 6 后续）就证伪了，注释留在原地 |
| `SummaryCards.tsx`：「`Portfolio`：**官方无「持仓+现金」合计口径**，`/value` 返的就是持仓市值 ⇒ 与 Position Value 同数」 | 只否掉了**从 `/value` 取**，没否掉**自己加** | 同上 |

⇒ **Prediction Portfolio = `positionValue + cash`，本仓自算**（`projectPredictionPortfolio`，
CONTEXT.md 有唯一定义处）。稿子自己的数据层就是这么算的（`prediction-data.jsx:2761`：
`portfolio = positionValue + MY_PRED_CASH`）——但那不是引证，引证是**两个加数各自都是我们本来就在
mine 面诚实展示的量**。

🔴 **缺任一加数返 `null`，不回落成 `positionValue`**。回落是这里唯一真正危险的写法：它在有现金的
账户上**看起来完全正常**（只是数偏小），没有任何一层会报错——这正是本仓反复吃亏的那种静默失败形态
（同 A-18.7「探针被实测推翻两次」的教训面）。域层单测钉死了这条。

🔴 **code-review 抓出这条守反了一半**：初版签名收 `positionValue: BigNumber`（非空）、只让 `cash`
可空。但 `usePredictionPositions` **取数失败**时返的是 `query.data ?? []` ⇒ `positionValue` 是货真价实的
`BigNumber(0)`、`isLoading` 也已是 false ⇒ 持仓挂掉时合计**静默等于现金**——与上一段警告的失败形态
**完全同型，只是镜像到另一个加数**，而签名让调用方连「持仓没读到」都表达不出来。
⇒ 两侧都收 `BigNumber | null`，容器显式把 `isError` 转成 `null`。教训可迁移：**「缺值即无值」这种
不变量，要让类型两侧对称地表达得出来**，否则防住的那一侧只是运气。（现金侧不必额外处理：
`usePusdBalance` 失败时 `data` 本就是 `undefined`。）

**mine 面的统计卡刻意仍不补 `Portfolio`**：本 Addendum 的范围是那颗控件。补卡要推翻一条写定的
决议，另开票——写在这里是为了下一个人别把它当漏做。

### A-19.2 四项菜单只上两项：填不满的槽不渲

| 稿里的项 | 本仓 | 判据 |
|---|---|---|
| `My Predictions` | ✅ `/{locale}/prediction/mine` | 已有路由 |
| `Settings` | ✅ `/{locale}/settings` | 已有路由。⚠️ 它是**全局 HL 交易设置页**、不是 prediction 专属设置——语义上略偏，稿子也没说它该去哪；大佬知情放行 |
| `My Favorites` | ❌ 不渲 | 本仓无 prediction 收藏功能（`platform/favorites` 只服务 HL 币种） |
| `User Guide` | ❌ 不渲 | 无 User Guide 站 |

判据是 `MyPredictionsPage` 头注那条既有教条：**一个当前无论如何填不满的槽，渲出来就是对用户的
承诺违约；渲 `—` 比不渲更坏**。稿里那两项本来就没有 handler（点了没反应），照搬 = 把稿子的占位
当成需求。

### A-19.3 🔴 「开拉才取数」是**结构性**的，不是给 hook 传 `enabled`

这颗控件跟着 `PredictionNav` 走遍 browse / detail / mine **全部**面，而余额要三段链式请求：
解析 active 账户 → Data API `/positions` → 链上 pUSD。常驻取数 = 每张详情页都背一条它用不到的
请求链，直接违 **A-15.3**（chrome 里的取数搭便车、不自己轮询）。

三个 hook 恰好都已是「地址 `undefined` ⇒ `enabled:false`」，所以传 `open ? account : undefined`
是能用的。**但本轮没这么写**——那种写法要靠每个新增的取数点都记得接上开关，忘一个就静默常驻。
改成：余额那块整个装进 `<AccountBalancesContainer/>` 放在 `DropdownMenuContent` 里，
**Radix 关闭时 Content 整个不挂载 ⇒ hook 根本不存在**。同一条形状还顺带停掉
`usePredictionPositions` 那 15s 轮询。

同 A-15.2 / A-17.2 的同一把尺子：**能由结构保证的，别靠「记得传参」保证**。

副产品：面板与 mine 页共用 queryKey ⇒ 在 mine 页上打开它**零额外请求**，且面板里的 Cash 与页面上
那张 Cash 卡永远同数（两个数打架是本仓踩过的形状）。

### A-19.4 未登录：整块不渲，不是渲两个 `—`

`—` 在本仓的既有语义是「**读不到**」（`SummaryCards` 的 Cash 卡定的）。把它用在「你还没登录」上是
另一件事，而这块 258px 的面板没有任何别的地方能说清区别 ⇒ **确信未登录（`SessionState.kind ===
"SignedOut"`）就整块不渲**，菜单两项照常可点（用户点进 mine 面自会看到该有的登录引导）。

⚠️ **「会话解析在途」不走这一支、走骨架**：那是「在查」不是「没登录」，与 `sessionDisplay` 那条
「会话态未定绝不闪 CTA」同源。PRD D4 原文把两者写在一起，实现期按这条分开——否则面板会先渲空、
数据到了再弹出内容，是面板高度的二段跳。

### A-19.5 🔴 那条最该守的判据，**e2e 造不出反例**

「未登录整块不渲」在浏览器里**无法验红**：确定性层的登录态由**构建期** env `DEV_AUTO_AUTH` 注入
（`vite.config` + `playwright.config.webServer.env`），没有 per-test 的未登录缝。

⇒ 按 ADR-0051「能低层抓的 bug 不上高层」拆成两层，而拆法本身决定了闸能不能立：
- **纯展示件** `PredictionAccountBalances`（零 hook，props 进、JSX 出）→ 组件测守未登录 / 在途 /
  缺数三条。验红确认过：摘掉登录门只红在「整块不存在」那条断言上。
- **判据本身** `isSignedOutForAccountData`（纯函数，含 DEV 覆盖豁免）→ 单测守「**什么时候**是未登录」。
  🔴 这一层是 code-review 补的：组件测只守「拿到 `true` 之后渲什么」，而真正会退化的是那个
  `&& !isDebugOverride`——它此前在 mine 整页与本面板里各写了一份。
- **容器 + 菜单** `PredictionAccountMenu` → e2e 守 portal 面板 + `asChild` 套 typed `<Link>` +
  路由跳转这条跨层装配（把落点从 mine 改成 `/prediction` 验红，红在 `toHaveURL`）。

A-15 那条「三面 y 相等」的既有闸原样绿——按钮**文案与高度一个字没动**（`▾` 确实让它变宽了，
但那条闸量的是 y，且这一行右对齐 ⇒ 纵向布局不受影响）。`▾` 用 CSS 跟随 `data-state` 旋转，
不引入第二个状态源。

### A-19.6 落点：区块根件引 `mine/` 的后代是规则明文放行的

`PredictionAccountMenu` 复用 `mine/usePredictionIdentity`（身份）与 `mine/myPredictionsViewModel`
（格式化）。两条机器闸都查过、都不红：
- `package-by-feature/no-sibling-face-import` 源码明写「文件直接在区块根 → 它没有『面』，引任何
  后代都合法」；
- `arch:dir-shape` 的扇入判据里 `consumers.has("«root»") ⇒ continue`——根件被根件消费即放行；
  区块根 14 → 16 文件，仍远低于单层阈值 20。

**刻意不另起一套身份解析**：mine 面与本面板查的必须是同一个账户，两套迟早漂成两个地址——那正是
Addendum 6 那个 seam bug 的形状（调试路径与真实路径在测两种不同种类的地址）。

### A-19.7 本轮**主动不做** / 记账

| 项 | 稿 | 本仓取 | 理由 |
|---|---|---|---|
| `My Favorites` / `User Guide` | 有 | **不渲** | 无落点（A-19.2） |
| mine 面 `Portfolio` 卡 | 有 | **不补** | 范围是控件；补卡要推翻写定的决议（A-19.1） |
| 面板里的隐私眼睛切换 | 无 | **不加** | 金额跟随 `useHidePnl`，切换点留在 mine 的统计卡上——两个都叫「藏数字」的开关是最差解 |
| 面板里的写操作（充值 / 提现 / 登出） | 无 | **不加** | 这颗控件是「看一眼 + 去哪儿」，动作留在各自落地页 |
| `apps/mobile` | — | **不动** | 本轮是 web 壳控件 |

## Addendum 20（2026-08-05，详情页 Top Holders 接实现：**同一个上游 profile 系统被两个面各观测到一半** + **同一页两个「结束」判据刻意不统一**——两条都靠类型钉住，不靠注释求人）

**背景**：`DiscussionBlock` 的第二个 tab 自 Addendum 18 / [ADR-0088](./0088-prediction-comments-read-only-mirror.md) D5 起一直渲 `Coming soon`。本轮把它接上真数据：数据源 Polymarket Data API `GET /holders`，覆盖 `binary` / `multi` / `updown` / `game` **四种**详情视图（`weather` 无专属详情通路，走 multi/binary）。

规划地图 [issue #6](https://github.com/berthlab/berth/issues/6)（7 张 ticket 全关），实测存证 `.scratch/prediction-top-holders/FINDINGS.md` + 官网截图 `holders/01~09`。PRD = [issue #30](https://github.com/berthlab/berth/issues/30)。

### A-20.1 取数**直连 data-api**，与 comments 进 BFF **不是矛盾，是同一条判据的两个取值**

ADR-0088 D3 把 comments 放进 `apps/server` BFF。Top Holders 走**相反**方向（浏览器直连、`apps/server` 零改动），而这两条决策共用同一条判据：**「进不进 BFF」问的是我们已经握着什么、以及一次要搬多少字节**，不是端点属性。

| 判据 | comments（ADR-0088 D3） | holders（本轮） |
|---|---|---|
| 体积 | 🔴 **142.6 KB 换 6 条**（`reactions[]` 关不掉）⇒ 进 | 单 market `limit=20` = **3.4 KB gzip**（现行 `limit=50` = 6.5 KB gzip，A-20.6）⇒ 不构成理由 |
| CORS / 鉴权 | 两边都是 `access-control-allow-origin: *` + 零鉴权 ⇒ **两边都不是理由**（这条在 comments 那轮也被记过） |
| 需要服务端 join 吗 | — | 🔴 **不需要**：定侧要的两个 tokenId，`buildOutcomeTokenIndex(event)`（为 comments 徽章造的表）**早就握在手上**，`group.token` 直接匹配，零回查 Gamma |
| 上游单请求 25-market 静默截断 | — | **够不着**：榜单锚是单条 `activeRow` ⇒ 每发只一个 market |
| 边缘缓存 | BFF 三层缓存有收益 | 🔴 **收益为负**：上游自带 `cache-control: public, max-age=120` 且实测 `cf-cache-status: HIT` ⇒ 进 BFF 只多一跳 RTT（[ADR-0084](./0084-prediction-facet-surface-server-side-narrow-query-and-counting.md) weather/facet 那轮已证「暖命中也要 1.0s，瓶颈是 RTT 非字节」） |

⇒ 落 `contexts/prediction/src/infrastructure/data-api/`，与 `fetchPositions` / `fetchActivity` / `fetchMarketTrades` 同列复用 `dataApiClient`（ky：2 次重试 + 10s 超时，一行不手写）。**连带后果：「BFF 端点形态 / 线格式裁字段 / WireGate 分层」这三行决策在本轮整个不存在**——契约闸改挂已存在的 `dataApiContract.live.test.ts`。

🔴 **别把 comments 那条 BFF 先例当通例引**。它的理由是体积这一条，射程只到体积。

### A-20.2 🔴 同一页两个「结束」判据，**刻意不统一**——靠函数签名隔开

`marketLifecycle.ts` 已有两个投影，本面必须取**通用版**：

| 用途 | 判据 | 要的是 |
|---|---|---|
| 侧栏结束卡（Addendum 11 / Addendum 18 A-18.6） | `projectUpDownLifecycle`（**窗口事实优先**） | **快**——跟官网同款时序，早于 `/book` 404 约 2 分钟、早于 UMA 裁决约 4 分钟 |
| **Top Holders 的结算注解（本轮）** | `projectMarketLifecycle`（**只认 Gamma `closed`**） | **准**——链上裁决落地才算 |

**为什么不能共用**：`/holders` 的衰减机制是「赢家 redeem 后余额跌破服务端门槛被滤掉」，而**赎回的前提是链上裁决**。实测衰减表里「刚结束、`closed=false`」那一档 `/holders` 仍是满的 `[20,20]`；用 updown 那个早 4 分钟的判据，会在**数据完整、零人赎回**的窗口里印出「赢家赎回后会从榜上消失」的注解——一句在当下为假的话。

⇒ 新增 `domain/holdersSettlement.ts`：

```ts
projectHoldersSettlement(input: MarketLifecycleInput): HoldersSettlement
// { kind: "live" } | { kind: "settled"; winnerTokenId: string | null }
```

三个收益一次拿：① 赢家规则（「价恰为 1 的那侧」）**内部调 `projectMarketLifecycle` 再窄化**，复用不复制；② 通用版永不返 `awaitingResolution` ⇒ 窄化是全函数；③ 🔴 **签名里根本没有 `window` / `bookEnded`** —— 后人想「把两个判据统一掉」时，编译器先拦一道。这两个投影长得太像，注释求人是拦不住的。

**记账（有意的可见时间差）**：updown 窗口结束后约 4 分钟内，侧栏已经是 `Outcome: Up`，而 Top Holders 面还没注解、赢家列头还没 ✓。**这是对的**，不是漏做——那 4 分钟里榜单确实还是完整的最终持仓榜。

🔴 **订正一条被反复援引的因果**：`minBalance` 的默认值是 **推定 1、未实测**。官网请求实测是 `?market=…&limit=20&offset=0`，**根本没传这个参数**；我们显式传 `minBalance=1` 的理由是**钉死默认值防上游改**，不是「与官网同档」。

### A-20.3 身份投影抽共享：**两个面各观测到一半占位形态**——扩展 ADR-0088，不是推翻它

ADR-0088 为 comments 定的展示名判别式（`CommentDisplayName` 四档 + `displayUsernamePublic` 门）**是对的，但只见过一半的坑**：

| 观测面 | 占位形态 | 被谁挡住 |
|---|---|---|
| comments（752 行） | `dUP === false` 时 `name` 全是 `"Saucewalker22 - 10714"` 形态的系统串 | `dUP` 门 |
| **holders（721 行）** | 🔴 `dUP === **true**` 里 67/659 是 `0x<40hex>-<13位ts>` 的 56 字符机器串 | **`dUP` 门挡不住** |

同一个上游 profile 系统，两处各自维护一份判别式，必然漂移；合并后两边**各白得对方那一半**。⇒ 把判别式提成 `domain/profileDisplayName.ts`（`ProfileDisplayName` + `resolveProfileDisplayName`），`CommentAuthor` 改吃它，规则 = **`dUP` 门（comments 那半）+ `^0x[0-9a-fA-F]{40}-\d+$` 占位识别（holders 那半）**。两条规则不打架：后者不匹配 comments 的占位形态，而那形态已被前者挡住。

三条连带事实：

- holders 侧实测 `dUP === false` 时 `name` 与 `pseudonym` **同时为空**（61/61，零例外）⇒ 匿名行没有任何可展示文本，**必落 `address` 档**。`anon` 档在 holders 侧不可达，但判别式照留——它是共享类型，comments 那边可达。
- 🔴 **别拿 `name` 做地址解析/校验**：实测一例畸形 `name` = 41 字符伪地址（比合法地址少一位，且与本行 `proxyWallet` 只差末位）。`name` 是自由文本，占位识别只用上面那条 regex。
- 🔴 **`CommentDisplayName` 是 `.` 门已导出的 published language**，改名 = 破门。同批改壳消费点（`CommentThreadItem`），**不留兼容别名**——留了就是第二个名字，下一个人不知道该用哪个。

**这是对 ADR-0088 的扩展，不是 supersede**：D1~D7 一条未改，只是它的展示名判别式换了个家、多认一种占位。ADR-0088 自己文件里已加交叉引用行。

🔴 **名字格是单行 `truncate`，不是 `break-all`**——ADR-0088 定的 `break-all` 是**多行气泡**的口径；holders 是**定高表格行**，56 字符机器串 `break-all` 会长成 4~5 行、把同排两列的行高整段打乱。官网正是没截断才出现「名字和数字挤在一起」的瑕疵，实测记录时就写了「我们别照抄」。

### A-20.4 两列语义：**零投影字段改动**——要的表 domain 里早就有了

立项时以为要给两个详情投影加字段。读代码后推翻：

- `DetailOutcomeRow`（`domain/eventDetail.ts`）= 一条二元腿 + `yes`/`no` 两侧，行上自带 `conditionId`、两侧各带 `tokenId`/`label`/真实价 —— **这就是「两列」**。
- `OutcomeTokenIndex`（`domain/holderBadges.ts`）= `tokenId → {label, oppositeTokenId, sideIndex}`，为 comments 徽章造的、**已透传到两个详情视图**。「用 token join、禁数组位置」要的那张表就是它。

⇒ 新增 `domain/holdersColumns.ts` 产 `HoldersColumnsRef { conditionId, columns: readonly [Col, Col] }`（`Col = {tokenId, label, sideIndex}`），配 **`Record<PredictionDetailView["kind"], …>` 对称表**（`binary`/`multi`/`game`/`updown`，删 key 即 TS2741）。

这张表是**新的一根轴**：既有 `DETAIL_BY_CARD_KIND` 键的是 card kind（event → view），这张键的是 **view kind**（view → 面板），漏接的失败形态不同 ⇒ **不复用**。本域「列表面加了形态、详情面没跟」的 `Market not found` 已复发四次，这道闸就是为第五次准备的。

🔴 **签名订正（规划期没算到，实现前必须知道）**：对称表的入参**不能只吃 `view`**——`binary`/`multi`/`game` 的锚是 `activeRow = pickedRow ?? headline`，那是**壳态**、不在 view 上。⇒ 签名是 `projectHoldersColumns(view, activeRow)`，updown 分支忽略 `activeRow`。**别为了让签名干净而把入参归一成 `{conditionId, sides}`**：那样 kind 这根轴就消失了，D3 的编译期闸跟着整个删掉。

其余三条同源教条（与 `holderBadges` 的 docblock 逐字同款）：**定侧只认 `tokenId`**（禁 `outcomeIndex`、禁 `/holders` 数组位置——实测组顺序既不按 market 交错也不按请求序）；**tone 走 `sideIndex`**（按 label 猜色在非-Yes/No 盘必标反）；**列头 `<label> holders` 原样不译**（侧名是外部串，翻译会把队名译坏）。

**multi 不复刻官网的市场下拉**：官网在面上方挂 `sort-markets-by` 下拉选子盘，我们的 `OutcomeList` 点哪条腿换哪条——**同一语义的两种控件**，零新控件零新状态。

### A-20.5 比官网多做一层（结算注解 + 赢家 ✓）——理由是**标题不实**，不是审美

官网对结束态什么都没做：tab 在、列头不变、衰减快照原样照印。我们多做一层，因为衰减后的榜挂着 `<label> holders` 这个标题，内容却几乎全是**没赎回的输家**。

[ADR-0061](./0061-mockup-restoration-contract.md) 的「真或省略」不禁止渲真数据，但它也不许我们给真数据配一个会误读的标题。⇒ 修法是**加一行注解**（`Resolved — winners disappear from this list as they redeem.`，面板级不放列头，否则两列各印一遍），**不是删数据**。注解**只讲机制、不声称衰减到什么程度**——我们没有赎回比例信号。

赢家列头打 ✓（复用 `MarketClosedCard` 的 `Check` 语汇）：注解讲了机制没讲谁赢，而 Discussion 块滚下去就看不见侧栏那张结束卡了。**比 `tokenId` 不看 label**；`winnerTokenId` 为 `null`（平局 / 50-50 裁决）时**两列都不打**——同 `MarketClosedCard` 显 `—` 的纪律，判不出就不猜。

空列文案**分两档**：`live` ⇒ `There are no holders.`（官网原文）· `settled` ⇒ `No unredeemed holders.`。结束态的空列语义完全不同——赢家整组消失是「都赎回了」不是「没人持仓」；选后一个串是因为它**只陈述榜单口径**（榜本就是未赎回者），不猜原因。

**结束态没有视觉权威**：稿 `PDHolders` 永远造 8 行假数据、没画结束态（同 comments 那轮「稿没画回复/GIF ⇒ 无视觉权威」）。注解与 ✓ 的排版由我们定。

### A-20.6 一发拉 50 + 折叠印 10 + 一颗 `Show more`

> ⚠️ **本节的行数结论已被推翻（只推翻本节，A-20 其余各节照旧生效）**。原文全文保留在下方「原判据（已推翻）」——它的后半句仍然成立：我们确实**不搬**官网那套无限滚动。

**现行定案**：`limit` 吃 `HOLDER_FETCH_LIMIT = 50`（一发拉全，对齐官网客户端硬上限），折叠态每列印 `HOLDER_ROWS_COLLAPSED = 10`，两列下方**一颗面板级 `Show more`**——点一下两列**同时**展到各自尽头，按钮随即消失、不可折回（与同块兄弟 tab `CommentsPanel` 的 `Load more` 同习语；🔴 **稿在这块彻底失去视觉权威**：`PDHolders` 是固定 8 行、无哨兵、根本没画这颗按钮，同 A-20.5 结束注解那次的处理方式）。

推翻原判据的是三条实测：

- **`limit` 硬顶 500**（官方 OpenAPI 的 `maximum: 20` 是错的，见 A-20.8）⇒ 官网客户端上限 50 **一发就能拉全**。
- **该端点无 `offset` 语义** ⇒ 所谓「无限滚动」在我们这儿**只能是假的**：要么先拉 50 再一段段揭示（纯剧场 + 白添 IntersectionObserver），要么反复用更大 `limit` 重拉同一批行。两个都比一发拉完差。
- **字节代价可忽略**：`limit=8` 1.5 KB gzip → `limit=50` 6.5 KB gzip（同一 market 实测）。

⇒ 正确的第三条路既不是「搬 10」也不是「守 8」，是**一发拉全 + 一颗按钮**。原判据把「不搬无限滚动」误当成了「只能印 8」——那个二选一本来就不存在。

三条配套纪律：

- 🔴 **拆成两个常量 = 原来那道红灯没了**（原先 `limit` 与渲染行数同源，「拉 8 印 10」这种漂移立刻红）⇒ 补域层单测 `HOLDER_ROWS_COLLAPSED <= HOLDER_FETCH_LIMIT` 当替代闸（反证：COLLAPSED 调到 51 必红）。两个常量都从 `.` 门出，**壳不许再写第三个字面量**——骨架行数同吃 `HOLDER_ROWS_COLLAPSED`，骨架 ≠ 初印会在落地瞬间跳一次高度。
- 🔴 **按钮不印总数**（不写 `Show all 50`）：恰好 50 行时上游静默截断、无 `hasMore` 信号 ⇒ 分不清「真的只有 50」与「被 `limit` 截断」，印一个不可信的数不如不印。
- 🔴 **两列不等长不收**：展开后一列 50 行、一列 18 行是实测常态（`btc-updown-5m-1785979500` 实测 `[Up 50, Down 18]`）。**不对齐到短列**（丢真数据，且一侧只剩 1 人时另一列也只能印 1 行）、**不补空行占位**（编造不存在的行，且与既有列级空态打架）——短列下方留白。展开态以榜的锚 `conditionId` 为 `key`（它同时是取数键，换腿 / 切窗必变）⇒ **换盘 / 换腿归零**：展开是「这个榜」的视图态，不是页面态。

**原判据（已推翻）**：

> **A-20.6 照稿 8 行、不搬官网 10 行：半套系统搬不得**
>
> 官网初始 10 行/列，底部哨兵无限滚动，客户端硬上限 50。稿是**固定 8 行、无哨兵、无按钮**。取稿。
>
> 理由不是「稿是视觉权威」这么一句：官网的 **10 是「带无限滚动那套系统」的初始值**——只搬 10 不搬滚动，就是拿了半套，得到一个「为什么正好 10 条」谁也答不上来的数。⇒ `HOLDER_ROWS_PER_COLUMN = 8`，**`limit` 与渲染行数同一个导出常量**（两处各写一个 8 ⇒「拉 8 印 10」这种漂移没有红灯）。`limit` 是**每组**条数（实测 `limit=20` ⇒ 两组各 20），上限 500 ⇒ 8 一发拉够，永不翻页。

### A-20.7 本轮**主动不做** / 记账

| 官网有 | 我们 | 判据 |
|---|---|---|
| 名字 / 头像可点 → `/profile/<proxyWallet>` | **不可点** | 我们没有 profile 页；也**不外链 polymarket.com**——ADR-0088 已为 comments 定过同一条口径 |
| hover 卡（Joined / Positions / PnL / Volume） | **不做** | 这四个数 `/holders` 一个都没有，要额外上游调用 |
| taker tier 勋章 | **不做** | 另走 `POST gamma-api/tiers`，多一发请求换一个装饰 |
| `verified` 蓝勾 | **不做** | 721 行样本**全 `false`** ⇒ 渲染路径无法验证，**闸恒绿**。要做须先取到 `true` 样本 |
| rank 名次 | **不印**（四面统一） | 稿已删 rank 列；官网只在赛事版有、且是头像角标不是列 |
| 无限滚动（初始 10，哨兵续拉到 50） | **一发拉 50 + 折叠印 10 + 一颗 `Show more`** | 见 A-20.6：该端点无 `offset` 语义 ⇒ 无限滚动只能是假的；行数上不去那条已被推翻 |
| 持仓额（$） | **只印 shares** | 🔴 上游**没有任何金额字段**（无 `avgPrice`/PnL/持仓额）；印 $ 要 shares × 秒级价，而 holders 是 120s 快照——两个刷新节奏错配 |
| 实时刷新 | **不接 WS** | 官网详情页 WS 只订 `activity` / `comments` / `crypto_prices_chainlink`，**上游就没有 holders 主题**；`staleTime: 120_000` 对齐上游 `max-age=120`，比它短纯浪费 |
| `SHARES` 列头小字窄屏隐藏（`hidden lg:block`） | **恒显示** | 稿无响应式隐藏，稿是视觉权威 |
| `apps/mobile` | **不动** | 本轮是 web 壳；mobile 有没有 Discussion 壳另评估 |

### A-20.8 已知代价

- **`amount` 不除 1e6**——与 comments 的 `÷1e6` 相反，且与「Polymarket 数值都是 6 位定点」的直觉相反。实测用同域 `/positions.size` 逐位对拍钉死（`1062123.994814` ≡ `1062123.9948`）。再除一次会把 106 万份印成 1.06 份。文件 docblock 必须写下这条，否则下一个人会「顺手对齐 comments」。
- **官方 OpenAPI 的 `limit` `maximum: 20` 是错的**（实测 500 才硬顶）。A-20.6 的现行定案（`limit=50`）正是吃了这个差；契约闸的注释要记，防日后有人照文档写死上限。
- **骨架 10 行 ≠ 落地后恒 10 行**：结束后赢家组会衰减到不足 10，届时数据落地会缩一次高度。骨架行数与折叠初印同源的理由（「行数≠真实行数会跳」）只在满榜时完全兑现——这是接受的代价，不是漏做。
- **恰好 50 行时截断不可知**：上游静默截断、无 `hasMore` 信号 ⇒ 展开到 50 行时无从判断是「真的只有 50」还是「被 `limit` 截断」。这是接受的代价（也是按钮不印总数的直接理由，A-20.6），不是漏做。
- **`limit=50` = 官网客户端硬上限**，实测衰减表那张 `[20,20]` 的档位与本面对不上——复现「只剩 1 组」时按 50 这一档找。
- **本轮不建批量 / 分片能力**（无逗号拼串、无 25 分片、无跨事件聚合）。两个上游坑——**重复 `market=` 参数只认最后一个**（静默丢前面的）、**单请求 25 market 静默截断**——只写进 fetch 层 docblock 防日后有人扩。

---

## Addendum 21（2026-08-29，`/grill-with-docs`：**Polymarket 面的用户入口全线下线，HL outcome 面顶上**——context 冻结不退役，代码原样留在树上）

**触发**：产品方向调整——两壳都要「隐藏 Polymarket 版 Prediction 入口、放出 Hyperliquid 版 outcome 面」。

### A-21.1 「隐藏」的射程：摘入口，不动路由、不删代码

按字面执行「隐藏」，三档里取最轻的一档：

| 档 | 做法 | 取舍 |
|---|---|---|
| **(a) 选定** | 摘掉全部 UI 入口，`/prediction` 六条路由**原样保留可达** | 直链 / 旧书签仍能进；成本最低、回退＝revert |
| (b) 未选 | 再加 `/prediction*` → `/outcomes` 重定向 + `noindex` | 本轮不做——product 未定「Polymarket 是暂缓还是永久下线」，重定向是比摘入口更强的承诺 |
| (c) 未选 | 删路由 + 退役 prediction context | **明确否决**：prediction 是本 ADR 立的完整 context（含 `PolymarketTransport`、BFF 端点、17 语种文案），删了再回来代价远大于留着 |

⇒ **本 ADR 不被 supersede**，context 与其全部代码继续有效，只是**当前没有任何一条产品路径指向它**。下一个 session 看到「prediction 全套代码在、路由在、导航里没有」时，这是**刻意态**，不是待修 bug。

### A-21.2 摘掉的入口清单（web；mobile 侧本来就零）

| 入口 | 处置 |
|---|---|
| 顶栏一级导航 `Prediction` | 换成 `Outcomes` → `/$locale/outcomes` |
| 汉堡 Sheet 的 `Prediction` 项 | 同上 |
| landing 顶栏 `PREDICT` nav | 摘 |
| landing THE DESK 的 PREDICT 领域卡 | **卡内容保留、链接摘掉**——沿用该文件既有的「零死链」惯例（与 MOBILE 卡同档：有内容、无目的地 ⇒ 渲成不可点、不带 `→` 示能） |
| landing THE BOARD 的三条 event 行 | 摘（连同 `boardEventRows` / `useBoardEvents` 两个模块——它们除此之外无消费方，属本次改动造成的孤儿，按最小变更规则必须清理） |
| `landingDestinations` 的 `PREDICT_LINK` / `predictionMarketLink` | 删 |

🔴 **THE BOARD 整块没有下掉**——它是 5 条 perp + 3 条 event 的混合板，整块删会连 perps 行情一起杀掉，超出「隐藏 Polymarket 入口」的射程。板留、只摘 event 半边，footer 文案相应从 `PERPS × PREDICTION — ONE WALLET, EVERY MARKET` 收成 `ONE WALLET, EVERY MARKET`。

**刻意不改**：`LandingHero` 的 `"Crypto perpetuals and prediction markets…"`。HL outcome 面**就是**预测市场，这句话是品类定位、不是指向 Polymarket 的指路牌，改它属于顺手改无关文案。

### A-21.3 mobile 侧：要藏的东西不存在，要放的东西是死代码

排查结论**推翻了立项时的对称假设**（「两壳都藏 Prediction」）：

- `apps/mobile` **零 `@sigla/prediction` import、零 prediction 路由** ⇒ 「mobile 也隐藏 Prediction」是空操作。
- 反过来，`OutcomesMarketsTab`（`src/screens/markets/`）**早已写完但从未被渲染** —— `OutcomeRuntimeProvider` 在 `RootLayout` 通着电，UI 却没有任何可达路径。真正的 mobile 工作量是**接线**，不是新建。

落点取 **Markets tab 第三档 mode**（`Perp | Spot | Outcomes`），不新增底 tab、不新开路由：该组件的名字与 props 形状本来就是照 Markets 子 tab 写的，接回它设计好的槽位改动面最小（只动 `MarketsScreen` 的联合类型 + 分档渲染）。Outcomes 档自带搜索、无收藏/涨跌口径、是卡片流不是表格 ⇒ 顶栏搜索按钮 / 筛选行 / 排序列头三样对它整体隐藏。

**两壳导航密度不对称是接受的**（web 顶栏一级、mobile 沉一层），不按 parity 拉平。

### A-21.4 已知代价 / 记账

- **`/prediction` 六条路由仍可索引**：摘入口不等于摘 SEO，路由文件里那套 locale-aware `head` 仍在产出 title/description。若 product 定了「永久下线」，A-21.1 的 (b) 档才是收口动作。
- **死代码通电必须真跑**：`OutcomesMarketsTab` 是首次进入渲染路径，typecheck + 单测都证明不了它能起来 ⇒ 收尾以 iOS simulator 实跑 + 截图为准（本轮已验：CPI / World Cup 等真实 HL outcome 卡正常出）。
- **landing 的 event 行取数能力一并消失**：`boardEventRows` 的「question → 卡片行」投影逻辑（含 pipe metadata 解析）随孤儿清理删除。将来要在 landing 展示 HL outcome 行情，是**重接一遍数据源**，不是恢复这几个文件。
