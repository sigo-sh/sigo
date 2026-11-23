---
status: accepted
date: 2026-05-31
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0003: CreateOrderPanel 弃用旧实现废墟、在干净 HL 缝合层上重建

- 状态：Accepted
- 日期：2026-05-31
- 决策者：founder / perpetuals UI
- 关联 grill：本次 grill-with-docs 会话；术语沉淀见 [`CONTEXT.md`](../../CONTEXT.md) 「下单草稿 / 下单请求映射器 / 下单 footer 估算 / 触发价基准 / 下单面板订单类型 / 限价单 TIF」词条
- 关联：[ADR-0002](./0002-migrate-to-hyperliquid-builder.md)（后端整体替换为 HL）

## 背景

目标：把 HL 重写里那个 thin demo 版 `components/order/CreateOrderPanel`（Buy/Sell、Limit/Market、Size、Price、Reduce-only）的 UI/交互，做成与 `perp-dex-old` 的 CreateOrderPanel 一致（全量视觉+交互 1:1），但下单业务逻辑走 Hyperliquid。

勘察发现 HL app 内**已经躺着一棵 `createOrder/` 树**（`components/createOrder/`、顶层 `components/CreateOrderPanel.tsx`、`hooks/createOrder/`、`useCreateOrder.tsx`、`OrderMarginCalculator`、`TPSLInput` 等），是 `old` 面板的逐字拷贝。但它 import 的 `MarginEstimationService`（`@sigla/trade-core/application`）、`SymbolEntity` / `OrderType` / `OrderParams`（`@sigla/trade-core/domain`）在 HL 重写里**已被删除并替换**为 `PerpMarket` / `MarginService` / `PlaceOrderRequest`。63 处 import 指向已删符号——该树**根本不编译**，只因无人引用而存活。`TradePage` 实际渲染的是 thin demo，这棵树是死代码。

## 决策

**删除 `createOrder/` 废墟树，从 thin demo 出发在干净缝合层上重建富面板**，`old` 与废墟仅作视觉/交互参考。缝合层（见 CONTEXT 词条）：

- UI 层 **Order Draft**（Zustand 视图模型）→ 纯函数 **PlaceOrderRequest Mapper**（防腐边界）→ trade-core `PlaceOrderRequest`
- footer 估算**全部经 `MarginService`**（buy/sell 各调一次 `estimateForOrder`），手续费读 HL 真实 `userFees` + builder fee
- 提交前权威校验走 `PreSubmitValidator`（作用于映射后的 request）
- 仅打捞零业务 import 的纯展示原子（pure-props `RatioSlider`、纯 CSS 布局壳）作起手 markup，**不**搬任何旧实现接线

### 范围裁剪（HL 语义对齐，详见 CONTEXT 词条）

- 订单类型 6 tab 保留，仅 限价/市价/止损限价/止损市价 接真实链路；分批单、TWAP 仅留 tab 外观，提交置灰
- TIF 下拉移除 FOK，直接提供 GTC/IOC/ALO 三项；ALO 即 HL add-liquidity-only / post-only，不再建独立状态轴（SIGLA-220 更新）
- 单向 位置模式选择器整体移除（HL 恒单向）
- 触发价类型选择器保留外观但置灰锁定标记价（HL 只按 mark 触发）
- AccountArea（总资产/充提划转）不在本次范围，归 Universal Deposit/Withdraw Modal epic

## 考虑过但否决的方案

**原地重接废墟到 HL**：拿现成 UI 把 63 处 import 从已删旧符号重接到 HL trade-core。否决理由——废墟的结构本身就是旧语义（`OrderMarginCalculator` 在 UI 层手算保证金，被 CONTEXT 明令禁止；V2 orchestrator 编码旧提交流；`SymbolEntity`/`OrderParams` 与 HL `PerpMarket`/`PlaceOrderRequest` 形状不同）。重接=边接边和旧形状搏斗，工作量与拖债风险都高于重建，违背「不留技术债」目标。

## 后果

- 一次性删除一大片死代码（`createOrder/` 树）；删除属本任务范围内，不受 CLAUDE「报告死代码不删」约束
- 所有富 sub-component（TradingModeButtons / OrderBasisInput / TPSL 弹窗 / footer）需在新缝合层上重写
- 缝合层一旦定型，后续 TWAP / 分批 / AccountArea 接入有干净挂载点
