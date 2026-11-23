---
status: accepted
date: 2026-06-17
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# `classifyMarket` 归 shared-kernel 协议 VO + app 薄壳 lazy 派发，无统一 Market 实体

## Status

accepted（2026-06-17，`/grill-with-docs` 会话产出）

配套 [ADR-0024](./0024-trade-single-coin-namespace-splat-url.md)（单命名空间 splat URL）。本 ADR 解决「单条 `/trade/{coin}` 怎么派发到 perps / spot / outcome 三个 disjoint context，且不违反 ADR-0007 边界铁律 / ADR-0018 反全局单例」。

## 决策

把「coin 字符串 → 市场类型」做成 **shared-kernel 的纯函数协议 Value Object `classifyMarket(coin): "perp" | "spot" | "outcome"`**；`/trade` 页在 **app 薄壳** 用它做廉价同步派发，lazy 渲染 owning context 发布的 `TradeSurface`。**全程无统一 `Market` 实体、无全局 market store、无 Market Data 上帝 context。**

支点洞察：**HL 把四类市场的 coin 语法设计成互斥的**（perp 无分隔符 / HIP-3 含 `:` / spot 含 `/` / outcome `#` 编码，见 ADR-0024 引文），所以类型分类是 coin 字符串的**纯函数**，路由派发**不需要加载任何元数据、不需要查询任何 context**。这让「单命名空间路由」与「context 严格 disjoint」不再冲突。

### 三层职责切分

1. **shared-kernel `classifyMarket`**：HL 协议语法知识（同 `Cloid`/`Nonce`/`HyperliquidPriceFormat` 性质的协议 VO），纯、同步、零依赖、server-safe。**HIP-3 归 `"perp"`**（同 `PerpMarket` 形状，仅 coin 多 `dex:` 前缀）——故只有 3 类。
2. **app 薄壳派发**：`/trade` 页 `classifyMarket(coin)` → lazy `<PerpsTradeSurface>` / `<SpotTradeSurface>` / `<OutcomeTradeSurface>`。派发是 ADR-0010「整页跨 context 拼装归 app」的合法职责。
3. **owning context 权威校验**：廉价分类只管路由；coin 是否在活 universe 由 owning context 拿自己的 meta 兜（未知 coin → 自愈 / 重定向 default，ADR-0018 reconciler）。**防御纵深 = 同步分类管派发 + 异步权威校验管数据。**

### 交易页拼装契约（结合 HL 单账户业务）

`/trade` = `[ 账户层恒在 chrome ]` 套 `[ 按 classifyMarket 切换的市场层 slot ]`：

| 区域 | 随类型切换 | 归属 |
|---|---|---|
| 市场头（Mark/Oracle/Funding/OI） | ✅ | owning context |
| 订单簿 / Trades | ✅ | owning context（perp/spot 精度不同；outcome Yes/No） |
| 下单区 | ✅ | owning context（杠杆 vs 无杠杆 vs Yes/No） |
| 图表 | ➖ 共享 | shared-kernel candle 基建 |
| 底部面板（Balances/Positions/Outcomes/Open Orders/TWAP/History） | ❌ 恒在 | **portfolio Conformist 投影**（HL 单账户：显示全部持仓，与当前 coin 无关） |
| 账户权益侧栏（Spot / Perps $） | ❌ 恒在 | portfolio / account 投影 |
| 下单签名身份 TradingSigner | ❌ 恒在 | account context（切类型不重新授权，同一 Agent Wallet） |

### 市场选择器（唯一跨类型视图）

带 `All/Perps/Spot/Outcome` 标签的搜索下拉 = **portfolio 同款 Conformist 读联合**：presentation 层拼接各 context 发布的 universe 读 hook（`perps.useUniverse()` + `spot.useSpotUniverse()` + …），各 context 仍各自拥有自己的列表。`Crypto/Tradfi/HIP-3/Trending/Pre-launch` 是对列表的 facet 过滤（多为 perps meta 派生属性），非类型、非路由。

### activeMarket / 当前类型

- 「某类型内选了哪个市场」= 该 context 自己的 `activeMarket` store（master，ADR-0018，每 context 各一份）。
- 「当前前台是哪个类型」= 当前 URL 经 `classifyMarket` 派生，**纯函数，不新建全局 store**（继续守 ADR-0018 反单例）。native 无 URL 时「当前类型」是导航栈/tab 的平台关注点。

## 背景与依据

- **真冲突点**：单命名空间路由要把 coin 解析成类型 → 决定渲染哪个 context，但 perps/spot/outcome 是刻意 disjoint 的 bounded context（`PerpMarket` vs `SpotMarket` 并列不复用），ADR-0018 明令禁 app 全局市场单例。
- **HL 业务事实**：单一 HyperCore 账户挂一切（CONTEXT-MAP「架构定位」）——故账户层（签名 / 持仓面板 / 权益）恒在、跨 context，只有市场专属三件套随类型切。这把交易页天然分成账户层 + 市场层。

## 考虑过的方案

- **专设统一 `Market` 实体 / Market Data 上帝 context 统管全类型 universe**：拒绝——CONTEXT-MAP「实时数据流」已否决上帝 context；会把 perp/spot/outcome 横向焊死，违反 ADR-0007。
- **每 context 导出 `recognize(coin): boolean`，app 逐个询问**：拒绝（过度设计）——分类是 coin 语法的纯函数，无需向 context 要 recognizer；协议语法知识归 shared-kernel 一处即可，避免 N 个 context 各写一份语法判断。
- **靠 asset-id 数值段分类（需先加载 meta）**：拒绝用于路由——会把派发耦合到异步数据加载；改用同步 coin 语法分类，权威校验留 owning context（防御纵深）。
- **分类放 app 薄壳而非 shared-kernel**：拒绝——HL coin 语法是协议规则，归 shared-kernel 协议 VO；放 app 则 native 端 / 其他消费者要重写。

## Consequences

- 新增 shared-kernel `classifyMarket`（+ 单测覆盖四类 coin 语法边界：`BTC` / `xyz:SPCX` / `PURR/USDC` / outcome 编码）。
- 现 `TradePage` 收成 perps 的 `PerpsTradeSurface`（市场三件套）；底部面板 / 权益侧栏从 TradePage 析出为 portfolio Conformist 共享 chrome。
- spot / outcome context 落 UI 时各自发布 `TradeSurface` + 各自 `activeMarket` store（ADR-0018 同构），app 派发层加分支即可，无需改 classifier 之外的派发骨架。
- outcome 立为第 9 个 bounded context（`features/outcome/`，与 perp/spot disjoint）；HIP-3 归 perps（universe 扩展含 `dex:coin`）。见 CONTEXT-MAP 修订。
- **分期**：Phase 0 classifier + app 派发骨架 + perps surface（其余类型分支 throw/占位）；Phase 1 spot；Phase 2 outcome。
