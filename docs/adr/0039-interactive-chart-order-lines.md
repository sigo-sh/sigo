---
status: accepted
date: 2026-06-25
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 交互式图表订单线走 widgets callback 边界

2026-06-25 用 Playwright 观察 `https://app.hyperliquid.xyz/trade` 并检索其当前前端 bundle，确认官方 HL 对 Open Order 线使用 TradingView `createOrderLine().setEditable(...).onMove(...)` 支持拖动改单，并用 `onCancel(...)` 支持点线撤单。Sigla 决定对齐这个行为：**挂单线 / TP-SL 线可以拖动改单、点击撤单；持仓 PnL 线与强平线保持只读展示**。拖动改单的提交时机对齐官方：**鼠标释放后立即提交 modify，不弹二次确认**；点击取消入口也立即提交 cancel，不弹确认。pending 时禁用该线，成功靠读投影刷新，失败回滚到原价并 toast。

实现边界仍遵守 ADR-0014 / ADR-0017：`@sigla/widgets` 只拥有 TradingView 命令式适配和中立 callback props（例如 order line moved / cancel requested），不理解 HL `oid` 以外的协议语义、不构造订单、不提交 mutation；`features/perps` 负责把 `Order` 读投影映射成可交互线，并把拖后的价格转换成 perps 的 modify/cancel command。这样既对齐官方体验，又避免把交易写模型漏进横向 widgets。

callback payload 也保持中立：widgets 在 `onMove` 只上报 `lineId` + TradingView adapter 读到的 raw canvas price `number`；在 `onCancel` 只上报 `lineId`。widgets 不格式化价格、不知道 `szDecimals`、不返回字符串价格。perps 回调收到 raw price 后第一步转 BigNumber，再走 `PerpMarket` / `HyperliquidPriceFormat` 规整、no-op 判断、trigger-vs-mark 校验与 modify command。

pending 状态归 perps 拥有：`ChartOrderLine` 显式携带 `editable` / `cancellable` 布尔，perps 根据 `isModifyInflight(oid)`、pending cancel、TradingSigner gate 等状态派生。widgets 只消费这两个布尔并同步到 TradingView adapter 的 `setEditable` / `setCancellable`（若 vendor adapter 可用），不在 widgets 内维护 modify/cancel pending 状态机。

失败回滚也以 perps 的读投影 / props 为主状态源：widgets 不保存“旧价格”作为交易状态。modify 被拦截、no-op 或提交失败时，perps 下一轮 `orderLines` 仍传原 `price`，`applyOverlays` 重新 `setPrice(original)` 完成回滚。widgets 可以提供轻量 `resetLine(lineId)` 之类的 imperative 兜底，处理 vendor 临时视觉不同步，但它不是权威状态源，不能替代 props 回写。

拖线改单只修改“线表达的有效价格”：普通限价单拖线修改 limit price；Stop / Take Profit 触发单拖线修改 trigger price。Stop Limit / Take Profit Limit 的 limit price、订单 size、reduceOnly、grouping、TIF 等其它字段保持原订单值，不因拖线隐式改变。TradingView canvas 给出的价格只是交互输入，提交前必须经当前 `PerpMarket` / `HyperliquidPriceFormat` 按 HL 官方 tick-and-lot-size 规则规整（perp 价格最多 5 significant figures，且小数位不超过 `6 - szDecimals`；官方文档：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size）。规整后若等于原订单有效价格，则视为 no-op：回滚/保持原线价，不发 modify。

Position TP/SL 的整仓订单必须保留 HL 原订单的 `size=0` 语义。图上数量徽章可以为了可读性展示当前仓位 size，但那只是 presentation 回填；modify 写回时继续使用原订单 size，不把展示用仓位 size 写进 order spec，否则会把“随仓位变化的整仓 TP/SL”错误固化成固定数量 TP/SL。

触发单拖线还必须在提交前做“不会立即触发”校验：释放鼠标那一刻读取 perps runtime 最新 mark price 快照，按该订单的 trigger 语义（Stop / Take Profit、buy / sell、position TP/SL）判断新 trigger price 是否仍在未触发一侧；若规整后的新价已经会立即触发，则前端拦截，回滚到原线价并 toast，不发 modify。拖动过程中不做实时错误提示，只让线跟手，避免瞬时 mark 抖动打断拖拽。HL 官方 TP/SL 文档说明 TP/SL 用 mark price 触发，并指出在 TradingView 上拖到会立即执行的位置会报错：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/take-profit-and-stop-loss-orders-tp-sl 。Sigla 在客户端提前给出同等保护，避免把明显会被拒或会立刻成交的拖线误操作送到签名路径。

普通 Limit 订单拖线不做“是否会立刻吃单”的前端 aggressiveness 拦截。用户可以有意把 resting limit 改成 marketable limit；如果原订单带 ALO / post-only 语义，HL 会按原 TIF 规则拒绝或取消。Sigla 前端只保证价格合法、字段保留和签名 gate，不替用户判断 limit price 是否激进。

## Considered Options

- 继续只读：实现最小，但已偏离官方 HL 的交易页心智，用户会自然尝试拖动挂单线。
- 在 widgets 里直接接 HL modify/cancel：代码路径短，但违反 widgets 零领域语义边界，且会把 perps 的价格格式、trigger/limit 规则、TradingSigner 能力泄入横向包。
- 用 callback props 回流到 perps：边界清楚，代价是要在 perps 建模改单命令并处理 pending/editable/reset 状态。

## Consequences

- `ChartOrderLine` 需要表达交互能力与回调所需的稳定 id；`applyOverlays` 负责 `setEditable`、`setTooltip`、`onMove`、`onCancel`、pending 时禁用编辑和失败 reset。
- widgets callback payload 只包含 `lineId` 与 raw canvas price `number`（cancel 仅 `lineId`）；所有金融/协议处理从 perps 回调开始。
- `editable` / `cancellable` 由 perps 传入；widgets 只同步 vendor 状态，不拥有 pending state。
- 失败/no-op 回滚以 perps 的 `orderLines` props 回写为准；widgets 不保存旧价格作交易状态，imperative reset 仅作视觉兜底。
- `features/perps` 必须拥有 modify order 的 command 边界与校验；拖线不能绕过 HL 价格格式、trigger order 语义、TradingSigner gate 或 OrderSession/reconcile。
- 触发单拖线不是完整订单编辑器：只更新 trigger price，并保留原 limit price / size / reduceOnly / grouping / TIF。需要改这些字段时走订单表格/弹窗的显式编辑路径。
- 整仓 Position TP/SL 的展示 qty 回填不能进入写模型；modify 必须保留原 `size=0`。
- 拖线价格必须先规整成 HL 合法 perp price；规整后与原有效价格相同则 no-op，不提交 modify。
- 触发单拖线必须在释放鼠标时用最新 mark 快照复用现有 trigger-vs-mark 校验；新 trigger price 已经会立即触发时前端拦截、回滚原线价并 toast，不提交 modify。拖动过程中不实时报错。
- 普通 Limit 拖线不做 aggressiveness 拦截；marketable limit 与 ALO 拒绝交给 HL / 原 TIF 语义处理。
- 拖线 modify 不经过二次确认弹窗；这是图表上的直接操作语义，不复用下单确认开关。风险控制靠明确 tooltip、pending 禁编辑、失败回滚、toast 反馈。
- 点击订单线取消入口不经过二次确认弹窗；撤单是低风险、可重新下单的直接操作。风险控制靠明确 tooltip、pending 禁编辑/取消、失败 toast 反馈。
- Playwright/e2e 应覆盖至少一条“拖动订单线触发 modify callback、失败回滚原价”的无真实签名测试路径；真实下单/改单仍需 testnet QA。
