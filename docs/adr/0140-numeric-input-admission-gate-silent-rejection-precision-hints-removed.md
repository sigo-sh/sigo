---
status: accepted
date: 2026-09-20
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0140: 数字输入「输入期即合法」——闸罩精度轴、拒绝静默、常驻精度提示删净

状态：Accepted（2026-09-20，`/grill-with-docs` 会话产出）。大佬裁决：不考虑历史负担、按最佳实践、不留技术债，实现细节由我决策。故罩面一次裁到全部票据数字框，不做「先砍提示、补闸另开」的折中。

**推翻 [ADR-0136](./0136-mobile-input-primitive-floating-label-steppers-retired-blur-quantization.md) 的「落地补记（精度提示补位，SIGLA-767）」全节**（mobile 框下常驻 hint 行）。0136 正文与其余补记不改；决策 5 的失焦量化**保留**，理由见决策 4。

继承 [ADR-0134](./0134-price-intent-gates-side-aware-write-path-no-optional-rounding.md) 的「所见 = 所签」：本 ADR 把它从「提交前对齐」前移到「根本打不进非法值」。

## 背景

### 同一条规则，三套答案

「这个框允许几位小数」在仓里有三种表达，且分布按壳、按品类分裂：

| 面 | 输入期闸 | 用户看到什么 |
| --- | --- | --- |
| web perps 票据 | `rejectEdit`（`packages/uikit/src/lib/number-input.ts`），13 个消费点 | 触发式 `aria-invalid` + `role="alert"`，印 "5 significant figures" / "4 decimal places" |
| mobile perps 价格 / 数量 | 内核 reducer（`perpsOrderTicketReducer.ts:306/334` → `OrderInputPolicy`） | **常驻** hint 行（`TicketPrecisionHint`，3 个消费点） |
| mobile 其余票据框 | 无 | 无（提交期才报） |
| spot 价格（两壳） | **无** | 失焦时值被**静默改写**（`25.5678` → 买 `25.567`） |

同一个用户在同一屏里，价格框吞字符、触发价框放他打完再红、现货框让他打完再偷偷改掉。

### 常驻 hint 的来历与代价

`TicketPrecisionHint` 不是新增信息，是 ADR-0136 决策 1 的还债：浮动 label 换代废掉 `placeholder` 槽，`"0.00"` / `"0"` 的精度暗示随之消失，SIGLA-767 把它补成框下一行小字。

代价在 mobile 上是硬的：每框约 16pt，价格 + 数量共 32pt，而键盘弹起时票据本来就被挤到「完成」按钮压住持仓行。而这行字**内容恒定**——它描述的是市场的规矩，不随输入变（刻意不拿框里 `value` 当参考，见 0136 补记第 4 点）。一句永不变化的话常驻在最稀缺的垂直空间里。

### 价格位数不是静态 tickSize

HL 价格规则是「小数位上限 ∧ 5 位有效数字」取更严（[官方文档](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size)），故允许位数**随价量级浮动**：ETH 的 `priceMaxDecimals` 是 2，但 mid 2400 时实际只能输 1 位。任何「maxLength / 固定小数位计数」的实现都是错的，只能逐字符判合法性。数量侧是纯 `szDecimals`，静态。

## 决策

### 1. 票据内所有数字框都有输入期闸，两壳同一口径

用户**打不进**非法值：超精度的那个字符不进 draft、不上屏。已在 web（`rejectEdit`）与 mobile perps 价格 / 数量（内核 reducer）成立，本 ADR 把它铺满剩余面——mobile 的 `OrderNumField` 全部档位、两壳的现货价格。

mobile 侧闸**收进 `OrderNumField` 的 `kind` 档位**（`price` / `decimal` / `integer`），不是 21 个消费点各接一遍。`kind: "price"` 已经把 `market` / `side` 抬成必填（ADR-0136 补记第 7 点用类型系统当闸的同一条裁法），闸跟着档位走，漏接是编译错误。

### 2. 闸只罩精度 / 格式轴，范围轴按「有无下界」分

逐字符拒绝的前提是**不存在合法中间态**。精度满足：多一位就是多一位。范围不一定：

- **上界 / 枚举**（平仓百分比 0–100）：入闸安全——打 `50` 穿过的 `5` 本身合法。仓里已这么做（`ClosePercentageInput` / `SpotSizeInput` 的 `rejectEdit`）。
- **下界**（TWAP 时长下限 5 分钟、最小下单量）：**不得入闸**——打 `15` 必须穿过低于下限的 `1`，入闸等于把框做成打不进去。
- **跨字段约束**（Scale 的 `start < end`、TP-SL 与标记价的方向）：不得入闸，两个框的值不同时就位。

不入闸的部分继续走提交期裁决。

### 3. 视觉全静默；无障碍走不可见通道

拒绝时**不显示任何可见反馈**：删 mobile `TicketPrecisionHint` 整件（3 个消费点），删 web 输入期的可见错误（`orderPrecisionMessages.ts` 及其 `rejectEdit(message)` 实参）。`aria-invalid` 一并摘掉——没有可见错误态时它是假信息。

web 改挂一个 `sr-only` 的 `role="status" aria-live="polite"`，拒绝时播报一次。零高度、零视觉，读屏用户仍拿到 WCAG 3.3.1 的错误识别。mobile 同形（`accessibilityLiveRegion="polite"` 的零尺寸节点）。

**不加触觉反馈**：连打时每个被吃的字符都震会变吵，可访问性已由上述通道覆盖。

### 4. 失焦量化保留——它罩的是回填，不是键入

闸只管**用户键入**。`Best` 键、mid 预填、百分比滑杆反推出的 size 都是**回填路径**，仍会产出非 tick / 非 lot 值，必须量化。ADR-0136 决策 5 因此在两侧都还活着，只是活的那一半从「兜手打」换成「兜回填」。

### 5. 提交期防御文案留着

`orderDraftIssueMessages.ts` / `perpsOrderFeedbackText.ts` 的 `invalidPrice` / `invalidSizeLot` / `invalidTrigger` 等在有闸的框上将永远触发不了，仍保留：① 决策 2 明确有一整类约束不入闸，那层不能空；② 回填与未来新入口的纵深防御；③ 用户已点下单后再静默，性质与输入期完全不同——那是黑屏。

### 6. 罩面 = 全仓「协议精度受限的数字输入」

含票据外的四个金额框：`RepayDialog` / `SupplyDialog` / `WithdrawDialogFeedback` / `CoreTokenSendDialog`。它们与票据框是同一类规则（decimals 上限），留在罩面外就是新造一处分裂。

### 7. prediction 例外

Polymarket 的 tick size **运行期可变且可能未加载**（`PredictionTicket.tsx` 有 "tick size changed" / "Loading the tick size" 两种态）。tick 未知时闸判不了 ⇒ 输入期闸仅在 tick 已知时生效，该面的提交期报错是必要通道，不删。

## 认下的代价

1. **价格闸的补位边角**：框里是 `2.5567`（合法）时想在前面补一位整数会被吃掉，因为 `25.5567` 超 5 位有效数字——用户须先删小数位。不开中间态豁免：开了就是把范围轴的模糊态漏进精度轴。perps 今日即如此，本 ADR 把它扩散到全部价格框。
2. **明眼用户零反馈**：按键无响应是唯一的信号。这是数字输入的通行做法（系统数字键盘、主流交易所 size 框同形），换来的是票据垂直空间与全屏一致的手感。
3. **SIGLA-767 被推翻**：一张已落地的票整件回退。

## 未决

- ~~现货侧闸补齐后，`SpotOrderInputs` 的失焦规整是否仍有活的回填路径~~——**已盘点（SIGLA-808）：非零，未清理**。两壳均有活的回填路径：`Best` 键（两壳，同侧最优价按 side 规整）、mid 预填（web `SpotPriceInput` 的 Mid 键）、Scale 起止价的 `correct`/`display`（两壳，`SpotScaleFields` / `SpotOrderDetails`）。结论与 perps 一致——回填不入闸，失焦量化留原样。
- 触觉反馈留作待观察，不在本 ADR 罩面内。
