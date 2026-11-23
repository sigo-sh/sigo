# Mobile Trade 功能面清单

`mobile-trade-parity-audit` 的参数、固定票前缀与最低覆盖范围。Web 基准入口统一为 `https://testnet.sigla.pro/en-US/trade/ETH`；代码路径只是定位入口，不能替代线上实测。

## 范围

- 首版主轴是 ETH Perps。市场选择器里通往 Spot / HIP-3 的入口属于 `market-selector`；Spot / HIP-3 下单生命周期需大佬显式扩面，不混入 ETH Perps 覆盖率。
- Web 桌面版定义能力全集；Web compact 版用于判断原生等价入口，不增加一套重复功能面。
- `all` 按 A → B → C 跑；每面独立开票、收尾、回写，防止中断时整轮证据丢失。

## 原子矩阵与分母

表格里的「必测格」是能力组，不直接等于 coverage 格数。每面在 Web 实操前先把能力组展开到本轮 `FINDINGS.md`：

```md
| ID | 能力/字段/动作 | 适用状态 | 最后安全边界 | Web | Mobile | 终态 |
```

展开规则：

- 每个独立显示字段一格；每个 filter / selector 选项一格；
- 每个独立动作按行为不同的订单/仓位类型各一格；
- 每条非法输入、错误反馈、提交回读、持久化检查各一格；
- 状态只与会改变该能力行为的格做叉乘，并把不适用状态写成 `intentional-or-na`；
- Web 枚举完成后锁定 `M`；新发现控件只能追加带理由的新格，不能为提高覆盖率合并或删除 blocker；
- 每格必须有稳定 ID，收尾的 `N + K + B = M` 能从矩阵逐行复算。

## 批次 A：市场发现与只读行情

| 参数 | 固定票前缀 | Web 定位 | Mobile 定位 | 必测格 |
|---|---|---|---|---|
| `market-selector` | `[Mobile parity/Market Selector]` | `symbol-selector/`、`FavoriteBar.tsx` | `platform/market-picker/`、`MarketHeader.tsx` | 打开/关闭、搜索、Perps 分类、收藏/最近项、选 ETH 后落点、Spot/HIP-3 入口、重开保持 |
| `market-header` | `[Mobile parity/Market Header]` | `MarketHeaderView.tsx` | `trade/market-data/MarketHeader.tsx` | Price、Mark、Oracle、24h Change/Volume、OI、Funding/倒计时、涨跌色、loading/error |
| `order-book` | `[Mobile parity/Order Book]` | `OrderBookView.tsx` | `trade/market-data/OrderBookPanel.tsx` | bids/asks、spread/mid、grouping 全档、base/quote size、深度表达、自有订单标记、loading/error/retry |
| `order-book-fill` | `[Mobile parity/Order Book Fill]` | `OrderBookView.tsx` + 下单 draft | `OrderBookPanel.tsx` + `OrderForm.tsx` | 点 bid/ask 的 price 与 size、Buy/Sell 草稿回填、切 grouping 后回填、非法/空档不污染草稿 |
| `recent-trades` | `[Mobile parity/Recent Trades]` | `RecentTradesView.tsx` | `screens/trade/chart/recent-trades/ChartRecentTradesTab.tsx` | side、price、size、time、实时追加、Explorer/等价详情入口、loading/empty/error |
| `chart` | `[Mobile parity/Chart]` | `chart/` | `screens/trade/chart/` | 周期、蜡烛/分时、指标、Funding 视图、持仓/挂单/成交覆盖物、图上操作等价入口、重开保持 |

## 批次 B：下单与交易设置

| 参数 | 固定票前缀 | Web 定位 | Mobile 定位 | 必测格 |
|---|---|---|---|---|
| `order-ticket` | `[Mobile parity/Order Ticket]` | `order-form/PerpsOrderForm.tsx` | `trade/order-form/OrderForm.tsx` | 单/双方向入口、Available/Position、base/quote/margin 单位、滑杆/%、Order Value/Margin/Max/Liq/Fee/Slippage、Reduce Only |
| `market-order` | `[Mobile parity/Market Order]` | `order-form/order/` | `OrderForm.tsx` + `OrderConfirmSheet.tsx` | Buy/Sell、足额/余额不足、无仓/多仓/空仓、Reduce Only、保护价/滑点、确认、accepted/rejected |
| `limit-tif` | `[Mobile parity/Limit TIF]` | `order-form/order/` | `OrderForm.tsx` | price/Best/盘口回填、GTC/IOC/ALO、Post Only 穿价、5 sig figs、最小名义额、确认与挂单回显 |
| `stop` | `[Mobile parity/Stop]` | `order-form/order/` | `OrderTypeSheetView.tsx` + `TriggerPriceInput.tsx` | Stop Limit/Market、双方向 trigger、方向错误、limit/market after trigger、真实触发或明确 live blocker |
| `take` | `[Mobile parity/Take]` | `order-form/order/` | 同 `stop` | Take Limit/Market、双方向 trigger、方向错误、limit/market after trigger、真实触发或明确 live blocker |
| `chase` | `[Mobile parity/Chase]` | `order-form/order/` + `history/ChaseView.tsx` | OrderType/History 对应代码 | 入口可达、边界单位/默认值、5 单上限、Active/History、Terminate、后台/重启/断连生命周期 |
| `scale` | `[Mobile parity/Scale]` | `order-form/order/` | `ScaleRangeInput.tsx` | 起止价、子单数、skew、TIF、双方向、摘要、挂单投影、非法区间与最小订单 |
| `twap` | `[Mobile parity/TWAP]` | `order-form/order/` + `history/twap/` | `TwapDurationInput.tsx`、`TwapAdvancedSettings.tsx`、History | 时长边界、randomize、trigger/max/min、摘要、Active/History/Fills、Terminate、后台/重启 |
| `attached-tpsl` | `[Mobile parity/Attached TP-SL]` | `order-form/order/` | Order draft 与下单 UI | 随单开关、TP/SL price、%/$ 双向输入、Market/Limit、校验、确认、挂单回显；与持仓后 TP/SL 分开 |
| `leverage-margin` | `[Mobile parity/Leverage Margin]` | `LeverageDialog.tsx`、Account Summary | `settings/LeverageSheet*`、`MarginModeSheet*` | Cross/Isolated、杠杆范围、持仓/挂单约束、authoritative readback、toast、跨币/重开保持 |
| `confirmation-feedback` | `[Mobile parity/Confirmation Feedback]` | `OrderConfirmDialog.tsx`、trade settings | `ConfirmSheet.tsx`、toast/intent guard | 确认偏好、loading/防重复、accepted/rejected/delayed/unknown、详细错误、toast、提交层与显示层一致 |

## 批次 C：账户、仓位与生命周期

| 参数 | 固定票前缀 | Web 定位 | Mobile 定位 | 必测格 |
|---|---|---|---|---|
| `account-summary` | `[Mobile parity/Account Summary]` | `market-data/AccountSummaryView.tsx` | Trade/Portfolio 账户 UI | Deposit/Withdraw、Account Type、Equity/PnL/Risk/Maintenance/Leverage、Hide PnL、未登录/空/错误态 |
| `positions` | `[Mobile parity/Positions]` | `positions/` | `trade/positions/` | 字段全集、切市场、Market/Limit/Chase Close、Reverse、Close All、调杠杆/保证金、分享、仓位 TP/SL |
| `open-orders` | `[Mobile parity/Open Orders]` | `open-orders/` | `PositionsOrdersPanel.tsx` | ETH Perps 字段/计数、过滤、单撤、Cancel All 安全边界、按订单类型改单、Attached TP/SL、empty/loading/error；精确范围见下节 |
| `execution-management` | `[Mobile parity/Execution Management]` | `history/TwapView.tsx`、`ChaseView.tsx` | `screens/history/` | TWAP/Chase Active/History/Fills、Terminate、进度/均价/边界、切页/后台/重启/断连 |
| `history` | `[Mobile parity/History]` | `history/`、`AccountActivityView.tsx` | `screens/history/` | ETH Perps Trade/Order/Funding History、排序/过滤/Aggregate、All/Active/ETH、分页/窗口、empty/error；其他市场行只作过滤干扰 fixture |
| `settings-lifecycle` | `[Mobile parity/Settings Lifecycle]` | `@sigla/trade-settings` + trade chrome | Mobile settings/stores | 最大滑点、确认偏好、单/双按钮、隐藏 PnL、盘口/订单单位、theme/locale、App 前后台、kill/relaunch、断网恢复 |

### `open-orders` 的精确范围

- 只给 ETH Perps 订单的字段与行操作下结论。Spot / Outcomes 行可作为账户聚合与 filter 的干扰 fixture，但其 schema、改单和撤单生命周期不进入本面分母。
- 基线状态至少有：空表；普通 Limit；Stop/Take Limit；Stop/Take Market；带 Attached TP/SL 的父单或子单。拿不到某种 fixture 就单列 `blocked-state`。
- 表级逐格枚举：tab/count、empty、loading、error；Type 每个线上选项；Side 的 All/Buy/Sell；Market 的 All/Active/ETH；各可排序列；Cancel All 入口、确认内容与作用域。
- 行级逐格枚举：Web 每个可见字段；Cancel；Attached TP/SL 查看；普通 Limit 的 size/price 修改；各 trigger 变体实际允许修改的 size、trigger price、limit price。由 Web 实测枚举真实可编辑项，不用「trigger 单限制」作一个合并格。
- `observe` 下单撤、改单最终确认和 Cancel All 最终提交都记 `blocked-live`；没有确认、点击即写的入口停在点击前。`live` 仍只允许逐单处理本轮订单，Cancel All 不执行。

## 通用轴

每面只取与其行为有关的轴，但不能只跑「已登录 + 有仓 + ready」快乐路径：

- 身份与写门：resolving、未登录、WrongRole、Needs Enable Trading、Ready；
- 账户与资金：零余额、足额、余额不足；Manual、Unified、Portfolio；
- 仓位：无仓、多仓、空仓；Cross、Isolated；当前 ETH 与其他币；
- 委托：无单、普通限价、trigger、attached TP/SL、Active TWAP、Active Chase；
- 行情健康：loading、ready、empty、error、WS 重连、rate limit；
- 输入：清空、非法字符、粘贴、负值、越界、lot/tick、5 sig figs；
- 生命周期：切市场、切页、后台/前台、kill/relaunch 与持久化。

无法合法制造的状态保留为单独 blocker，不拿近似状态代替。
