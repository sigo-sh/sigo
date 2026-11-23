# screens/trade — 新文件落哪

> 本文件是 `package-by-feature/no-sibling-face-import` 与 `pnpm arch:dir-shape` 两条报错信息指向的落点判据。
> 上位规则见 [`apps/mobile/AGENTS.md`](../../../AGENTS.md) 与 ADR-0053。

## 面（区块的直接子目录）

| 面 | 装什么 | 典型件 |
| --- | --- | --- |
| `market-data/` | **行情区**（与 web `pages/trade/market-data` 同名同构）：行情头（市场名 / 24h 涨跌 / 市场类型 tabs）+ 子目录 `order-book/` 盘口（共用展示件 + perps/spot/outcome 数据装配容器 + 盘口内部度量，原 `order-book/` 面并入） | `TradeMarketHeader`（共用展示）· `MarketHeader` / `SpotMarketHeader`（容器）· `OutcomeMarketHeader`（形态不同，独立成件）· `TradeMarketTypeTabs` |
| `order-form/` | **永续下单票据**：表单壳 + 提交动作 + 三个子面 | `OrderForm` · `PerpsOrder*` · `inputs/` · `confirm/` · `summary/` |
| `spot/` | **现货下单票据**：与 `order-form/` 对偶，自带 ticket 内核与字段集 | `SpotOrderForm` · `SpotOrderInputs` · `SpotOrderSummary` |
| `positions/` | **持仓与挂单动作**：平仓 / 改单 / TP-SL / 调保证金 / 反手 / 分享 | 各动作一个子目录 |
| `chase/` | **追价生命周期**：挂在 root layout 的常驻 runtime 与 perps/spot 两条生命周期 | `MobileChaseRuntime` · `MobileChaseLifecycle` · `MobileSpotChaseLifecycle` |
| `outcome/` | **Outcome 交易面内部件**：结果 / 侧选择 + 下单卡（买卖 × 两侧 × 市价 / 限价，消费内核 `OutcomeOrderTicketRuntime`）+ 结果详情页（原 `outcome-detail/` 并入）等（屏骨架 `OutcomeTradeSurface` 住区块根；盘口容器在 `market-data/order-book/`、市场头在 `market-data/`） | `OutcomeSelectionPanel` · `OutcomeOrderForm` |
| `chart/` | **全屏行情图表页**（原一级 `chart/` 并入，与 web `pages/trade/chart` 同名；自有 AGENTS.md） | `ChartScreen` · `kline/` · `funding/` |
| `leverage/` | **杠杆面内部件**（入口 `LeverageSheet` 是跨面共享件，住区块根） | `LeverageSheetView` · `LeverageTierNote` |
| `input-gate/` | **键入期数值闸底座**：只被根上的票据原语（`TicketPriceField` / `OrderNumField` / `sizeLotGate` / `useSizeInputGate`）消费 | `numericInputGate` · `priceTickQuantizer` |
| `cancel-all/` | **全部撤单面内部件**（入口 `OrdersCancelAllSheet` 是跨面共享件，住区块根） | `CancelAllSheet` · `cancelAllRows` |

## 判据：新文件落哪

按**它服务于哪个面**落，不按它是什么类型（禁 `components/` `hooks/` `utils/` `shared/` 这类桶，`no-type-bucket-dir` 会报错）。

1. **只服务一个面** → 落那个面。躺区块根 = 抽屉回潮，`arch:dir-shape` 报红。
2. **被 ≥2 个面消费** → 必须落**区块根**。搬进任何一个面，其它面引它当场 `no-sibling-face-import` error——共享件只能上提到最近共同祖先，不能横切。
3. **屏骨架**（`TradeScreen` · `PerpsTradeSurface` · `SpotTradeSurface` · `OutcomeTradeSurface` · `MarketRedirectScreen`）→ 区块根。它们装配各个面，root → face 的 import 是合法的（规则只拦兄弟 ↔ 兄弟）。

⚠️ `TradeDisplayBoundary` / `tradeDisplayContext` 曾住这里，SIGLA-700 已**退役并入**壳级唯一闸
`platform/navigation/ScreenDemandBoundary` + `screenDemandContext`（ADR-0130 决策 1）。本区块要读屏级需求
就从那里 import，别在这里重建第二份。

⚠️ **子面之间同样是兄弟**：`order-form/confirm/` 不得引 `order-form/summary/`。两者都要用的东西上提到 `order-form/`（`orderSummaryPresentation` 就是这么回到 `order-form/` 根的）。

## 区块根现在住着什么

只有两类：**屏骨架**（上面第 3 条）与**真跨面共享件**。后者不是债——`no-sibling-face-import` 明令它们只能待在这里。典型：`TicketRows` / `TicketPriceField` / `OrderNumField`（order-form + spot 共用的票据原语）· `ChaseDistanceField` / `ChasePriceRow`（order-form + positions + spot）· `LeverageSheet`（order-form + positions）· `PerpsOrderTicketContext` / `spotOrderTicketContext` / `OutcomeOrderTicketContext`（三套 ticket context，对偶落在根上）· `OpenOrdersSection` / `OrdersCancelAllSheet`（positions + spot）。

想往根上加文件前先问：**它真被 ≥2 个面消费吗？** 不是 → 它有面可去。
