---
status: accepted
date: 2026-09-18
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0136: 原生输入原语换代为浮动 label，± 步进下岗，blur 量化补位

状态：Accepted（2026-09-18，`/grill-with-docs` 会话产出）。大佬逐项裁决了原语身份、命名、度量档制、动画范式、a11y 契约、搜索框去向、± 步进存废、屏内件存废、落地批次与 ADR 形状。

本决策只管 **`apps/mobile` 输入框的原语形态与其连带的价格量化入口**。领域口径、金融算术方向、写路径的 rounding 语义不在范围内——那归 [ADR-0134](./0134-price-intent-gates-side-aware-write-path-no-optional-rounding.md)，本 ADR 是它的**下游消费者**，不改它一个字。

关联：
- 🔴 **「sheet 内 / sheet 外两对原语」的形态已被 [ADR-0175](./0175-mobile-sheets-native-true-sheet-single-host.md) 合并**（SIGLA-1446）：sheet 底座换原生后键盘避让不再依赖输入本体，`Sheet*` / `Screen*` 三对合并为 `Input` / `Field` / `SearchField`。本 ADR 的浮动 label、度量档、a11y 契约、失焦量化等决策**全部不变**，只是落到合并后的那一件上。
  - **ADR-0176 订正**（2026-10-16）：底座回到 gorhom（[ADR-0176](./0176-mobile-sheets-back-to-gorhom-with-public-config-fixes.md)），sheet 内键盘避让重新依赖 `BottomSheetTextInput` 注册的 focus。合并后的 `Input` / `Field` / `SearchField` **API 保留**，由 `Input` 内部用 gorhom 公开的 `useBottomSheetInternal(true)` 判断宿主：sheet 内渲染 `BottomSheetTextInput`、sheet 外渲染 RN `TextInput`，调用点无感知。
- 🔴 **「落地补记（精度提示补位，SIGLA-767）」全节已被 [ADR-0140](./0140-numeric-input-admission-gate-silent-rejection-precision-hints-removed.md) 推翻**（框下常驻 hint 行删净，改为「输入期即合法 + 拒绝静默」）。本 ADR 其余部分不受影响；**决策 5 的失焦量化保留**——它罩的对象从「兜手打」换成「兜回填路径」。
- **部分取代 [ADR-0117](./0117-mobile-trade-surface-shape-arbiter-is-the-design-mockup.md)** —— 只取代「下单票据的输入框形态」这一面（含 ± 步进），其「判官是设计稿、现货是 perps 能力子集」的主结论**不变，且正是本 ADR 的依据**。
- **兑现 [ADR-0121](./0121-mobile-component-layer-rn-primitives-as-behavior-source-no-rnr-registry.md) 的未决项** —— 它的「未决」节把「sheet 外的通用输入原语」列为「本 ADR 暴露出的唯一真缺口……自建，不抄 RNR 的 `input`」，由 SIGLA-639 建成 `FieldBase` / `ScreenField` / `SheetField`。本 ADR 换的是那件东西的形态，不是推翻它的选型结论。
- **动画范式受 [ADR-0122](./0122-mobile-animation-layer-bare-reanimated-4-with-css-animations-no-declarative-wrapper.md) 决策 3 约束**（见决策 2）。
- **量化补位受 ADR-0134 决策 1 约束**（见决策 5）。
- 不与 [ADR-0063](./0063-mobile-sheets-imperative-bottomsheetmodal-single-host.md) 冲突：gorhom 单门不动，双输入本体的分叉理由原样保留。

## 背景

### 设计稿换了输入框的交互，且是整份换

`docs/design-system/mockups/Sigla/src/ui.jsx:695-796` 在 HEAD 那个 commit（`cb76d007e`）新增了 `FloatField`：**浮动 label** —— 空且未聚焦时 label 居中充当占位，聚焦或有值时缩放上移到左上角。

```js
// ui.jsx:695 —— 稿的原文注释
// Floating-label input: placeholder sits centered when empty & unfocused, shrinks to the
// top-left on focus (and stays there once a value exists).
```

度量钦定值：`180ms cubic-bezier(.22,.7,.24,1)` · label `restSize 13 → labelSize 10.5` · 值 `MONO 16/700`。

它不是某一屏的局部实验，而是**全稿 23 处 / 6 屏**在用：`screen-trade.jsx` 12 · `sheets-position.jsx` 7 · `screen-onboarding.jsx` / `screen-referrals.jsx` / `screen-vaults.jsx` / `screen-vault-detail.jsx` 各 1。

🔑 **`sheets-position.jsx` 那 7 处是关键**：`FieldBase` 文件头注释里写明它的两档度量「皆照 `sheets-position.jsx` 钦定」——而这份稿现在整屏改用了 `FloatField`。

### 但旧度量没有被改写，只有 label 形态变了

这点值得单独记，因为它决定了本 ADR 的动作是「换交互」而不是「重排版」：新稿用 props 把旧度量**原样传回来了**。

| 档 | 稿出处 | 度量 | 现役 `FieldBase` | 差异 |
| --- | --- | --- | --- | --- |
| sheet 主档 | `sheets-position.jsx:42-46` · `:176-180` · `:314-318` · `:654-658` | `height 52 / pad 14 / radius 12 / rest 14 / label 11` | `h-[52px] rounded-xl pl-3.5` | 无 |
| TP/SL 双列腿 | `sheets-position.jsx:834-836` · `:849-851` · `:971-973` | `height 46 / pad 13 / fontSize 14`，**不传 `radius` ⇒ 吃默认 8** | `h-[46px] rounded-[11px]` | 🟠 圆角 `11 → 8` |
| trade ticket | `screen-trade.jsx:563` 的 `field` = `radius 8`，`height` 取 `FloatField` 默认 **44** | `height 44 / radius 8` | **无此档** | 新增 |

### 现役实现是「一个原语 + 五个手搓」，且原语的消费点分布反直觉

原语侧（SIGLA-639 的成果）：`FieldBase.tsx` 是唯一实现，`ScreenField` / `SheetField` 只给它绑不同输入本体，宿主分叉的完整理由在 `textInputBody.ts`（sheet 内必经 gorhom 的 `BottomSheetTextInput` 才能触发 `keyboardBehavior="interactive"`）。

消费点侧：

| 件 | 消费点 | 形态 |
| --- | --- | --- |
| `ScreenField` | **仅 1 处** —— `MarketsScreen.tsx:118-129` | 搜索框（`tone="text"` + `left` 放大镜 + `onClear`） |
| `SheetField` | 5 处 —— `CloseSheet:261,264` · `OrderModifySheet:97,102` · `MarginAdjustSheet:144,147` · `PositionTpslSheetView:125` · `TradeSettingsSheetView:215` | 数值 + `unit` / `onClear` |
| 手搓 `TextInput` | `TicketPriceField` · `TicketQuantityField` · `OrderNumField` · `ChaseDistanceField` · `OrderPercentInput` · `MarketPickerSheet:485` · `IndicatorsSheet:43-55` · `TransferScreen` · `WithdrawForm` · `LoginEmailStep` · `OtpCodeInput` · `FundingRateChart:167` | 各屏各样 |

🔑 **sheet 外那件原语唯一的消费点是个搜索框** —— 即 ADR-0121 未决项要补的「下单票据 5 个裸 `TextInput`」至今没走它，下单票据仍在手搓。这不是执行不力，是形态不匹配：`FieldBase` 是 placeholder 形态，而 ticket 的稿（含旧稿）是「label 在上、值在下」。

### ± 步进：稿里没了，而它是当前唯一的「框内看到规整价」入口

新稿 `screen-trade.jsx` 里 `Stepper` 出现 **0 次**。价格框只剩「浮动 label + 值 + `Best` 键」。

而现役 `TicketPriceField` 带 ±，且 ± 是这条路径上**唯一**走协议量化门的交互之一：

```ts
// PerpsPriceInput.tsx:35-48 —— roundToValidTick 只挂在这两处
const stepPrice = (dir) => { ... value: market.roundToValidTick(next, draft.side) }
const onBest    = () => { ... value: market.roundToValidTick(bestPrice, draft.side) }
// ⇒ 手打进去的价格，在框内从不规整
```

`SpotOrderInputs.tsx:55,69,76` 同型。对照之下，**`OrderNumField.tsx:72-75` 早就有 blur 量化**：

```ts
// 失焦把价对齐 HL tick（仅正数；roundToValidTick(>0) 不抛，见 scaleLadder 注释）。
onChange(market.roundToValidTick(value, side));
```

⇒ 砍 ± 的后果不是「少个便利键」，是**把这条路径上仅剩的框内量化入口也拿掉**。用户手打 `3884.23`，框里一直显示 `3884.23`，到确认页/签名时变成 `3884.2`（HL 5 sig figs + tick）——这正是 ADR-0134 决策 1 明令禁止的形态：

> 回填值与最终提交值**必须是同一个数** …… 用户看到的和签掉的不是一个价。

## 决策

### 决策 1：`FieldBase` 原地换成浮动 label，不新建平行件，名字不换

三条路里选「原地换代」：

| 方案 | 裁决 |
| --- | --- |
| `placeholder` 与浮动 `label` 两态共存 | 否 —— 两者同格会打架（label 未上移时正压在 placeholder 位置上） |
| 新建 `FloatFieldBase` 与 `FieldBase` 并列，逐屏迁移 | 否 —— 长期并存两套形态，正是 SIGLA-639 收 `FieldBase` 要消灭的漂移 |
| **`FieldBase` 直接换形态，`placeholder` 槽废除** | ✅ |

配套三条：

1. **名字不换**，仍是 `ScreenField` / `SheetField` / `FieldBase`。「浮动 label」是实现细节，不是新领域概念——换代之后仓里**不存在**「非浮动的盒式输入框」要与它区分（搜索框见决策 4，它是另一个原语）。稿里叫 `FloatField` 只因 mockup 从零搭起、没有既有名可继承。
2. **`placeholder` 槽废除。** 连带认下一个副作用：`"0.00"` / `"0"` 这类**精度暗示**随之消失。若日后要补精度提示，位置是框下 hint 行或右侧单位区，**不是**把 placeholder 加回来。
3. **`Input` 注入（sheet 内/外双输入本体）原样保留。** 那是键盘避让的硬约束，与 label 形态正交；`textInputBody.ts` 的分叉理由与 ADR-0063 单门约束都不变。

### 决策 2：label 过渡走 Reanimated 4 **CSS transitions**，不开 shared value

ADR-0122 决策 3 的范式表对「state A→B 过渡」的裁定是硬的：

| 场景 | 范式 | 🔴 禁 |
| --- | --- | --- |
| state A→B 过渡 | CSS transitions：`transitionProperty` + `transitionDuration` | 为此新开 shared value |

浮动 label 的「空且未聚焦 ↔ 聚焦或有值」正是 A→B 两态 ⇒ **`transitionProperty` + `transitionDuration` + `transitionTimingFunction`，载体是 `Animated.View` / `Animated.Text`**。🔴 **不得**写 `useSharedValue` + `withTiming`。

两条实现细则：

- **动的是 `transform`（`scale` + `translateY`），不是 `fontSize`。** 改字号会触发文本重排，安卓上表现为抖动；`scale` 比值取稿的 `10.5 / 13`。
- **新增 `motionTokens.fieldLabel = 180`**，不复用 `motionDurations.indicator`（虽然同值 180ms）。语义独立才能防「调 tab 指示条顺手改了全仓输入框」。easing 取稿的 `cubic-bezier(.22,.7,.24,1)` —— 这是本仓**第一处** easing（ADR-0122 实测 `Easing` 全仓 0 使用），故同样落 token，不写字面量。

### 决策 3：度量收三档枚举 + 一个 `bare` 变体，不开放数值 props

档制：

| 档 | 度量 | 稿出处 |
| --- | --- | --- |
| `md`（默认） | `52 / pad 14 / radius 12 / rest 14 / label 11` | `sheets-position.jsx:42-46` 等 4 处 |
| `sm` | `46 / pad 13 / fontSize 14 / **radius 8**` | `sheets-position.jsx:834-836` 等 3 处 |
| `ticket` | `44 / radius 8` | `screen-trade.jsx:563` + `FloatField` 默认高 |

🟠 **`sm` 圆角 `11 → 8`** 是照新稿的**行为变更**，不是笔误。

**不开放 `height` / `pad` / `radius` / `fontSize` 数值 props** —— 那等于把 `FieldBase` 打回手搓外框时代（曾出现 52/46/py-1 三套高度）。稿自己用数值 props 是因为 mockup 没有 token 层，不是它在推荐这种 API。

`bare` 变体（`pad 0` + 无填充背景 + 大字号两档 `lg 20` / `xl 24`）罩两处：`screen-vaults.jsx:748-752`（48/pad0/fs20）与 `screen-vault-detail.jsx:801-804`（52/pad0/fs24）。它们在稿里**就是 `FloatField`**，只是无内距无背景 ⇒ 是同一原语的样式变体，不是新件。

🔑 **`TransferScreen` 的大字金额框不在此列**：`screen-transfer.jsx:441-459` 是**裸 `input`**（`fontSize 30` / `MONO 600` / `transparent` / label 另起一行在框上方），连 label 都不在框内。它只有一个消费点，**保持屏内手搓**，不抽、不塞进 `bare` 变体。

### 决策 4：搜索框迁出为独立 `SearchField`，`FieldBase` 因此**变窄**

现役三个搜索框形态各异（`MarketsScreen` 走 `ScreenField` / `MarketPickerSheet:485` 手搓 / `IndicatorsSheet:43-55` 手搓 `h-11`），而稿里三处**一致**：`surface2` / `radius 12` / `padding 10-13` / 左放大镜 / 有值时清除 ×（`screen-markets.jsx:85-107` · `screen-transfer.jsx:765-780`）。

⇒ 单开 `SearchField`，同样走 `Input` 注入双本体。**附带收益是 `FieldBase` 的 `left` 槽 / `tone="text"` / `onClear` 三个参数全部退役**——浮动 label 框从此只服务数值输入，原语变窄而不是变宽。

这也是决策 1「旧形态不留」的唯一出口：搜索框不是「旧形态残留」，是另一个原语。浮动 label 与「左放大镜 + 即时过滤」语义冲突（label 占位会挤掉搜索语义），稿也没把它改成 `FloatField`。

### 决策 5：± 步进下岗，**同一个 PR 内**补 blur 量化

两件事绑定裁决，不许拆：

1. **± 步进下岗**（照稿，`screen-trade.jsx` 零 `Stepper`）。
2. **`TicketPriceField` 补 `onBlur` → `roundToValidTick(value, side)`**，照 `OrderNumField.tsx:72-75` 的现成写法。

🔒 **第 2 条是第 1 条的连带义务，不是可选优化。** 只做 1 不做 2 是净退步：它把这条路径上仅剩的框内量化入口拿掉，让手打价在框里一路不规整到签名，直接违反 ADR-0134 决策 1 的「所见 = 所签」。

屏内件存废：

| 件 | 裁决 | 理由 |
| --- | --- | --- |
| `TicketQuantityField` | **删** | ± 与居中 label 都没了之后，它只剩 `ScreenField` + 一颗单位键，是空壳 |
| `TicketPriceField` | **留** | 承载两件绑定层不该重复写的事：框外 `Best` 的横向布局（`flex-row items-stretch gap-1.5`）+ 新增的 blur 量化挂钩；而它有 **perps / spot 两个消费点**（`PerpsPriceInput` / `SpotOrderInputs`），删了就是同一段逻辑写两遍 |

**`Best` 键的两种形态都留，组件层不统一**：trade 屏是框外独立键（`screen-trade.jsx:1163-1183`，框窄要给数值吃满宽），sheet 内是框内 `right` 槽 + 一条 1px `T.hair` 竖分隔线（`sheets-position.jsx:182-190`，框宽）。宿主宽度不同导致的形态差异是稿的意图，把它统一掉才是违稿。原语只提供 `right` 槽（已有）+ 一个可选 `divider` 布尔。

### 决策 6：`label` 收 `string` 并默认充当 `accessibilityLabel`

现状是同一句文案写两遍：

```tsx
// PerpsPriceInput.tsx:57-58
label={<Trans>Price (USDC)</Trans>}
accessibilityLabel={t`Price (USDC)`}
```

裁定：**`FieldProps.label` 收 `string`（调用方用 `t\`\`` 不用 `<Trans>`），`accessibilityLabel` 默认取 `label`，仅在可读名 ≠ 可见名时才显式传。**

理由是前提变了：`textInputBody.ts` 那条「`accessibilityLabel` 必填」的依据是「本仓的输入框多半只有一个外框、没有可见 label，缺了读屏只念得到当前值」——浮动 label 让可见 label 从「通常没有」变成「恒有」。

🔑 **`TextInputBodyProps` 那一层的必填不动**（它是输入本体层，ADR-0121 决策 2 判据 2 判 RNR `input` 出局的那条判据仍在）。变的只有 `FieldProps` 这一层：约束从「每个消费点必填」下沉成「原语内部保证」。

### 决策 7：罩面与排除面钉死

**罩进浮动 label**：trade ticket 三框 · `LoginEmailStep`（稿 `screen-onboarding.jsx:477-483` email 确是 `FloatField` + `mono={false}`）· referrals 邀请码（`screen-referrals.jsx:326-332`，`bg="transparent"`）· 5 个 `SheetField` 消费点。

**排除，逐条记理由**（免得后人当漏改）：

| 排除项 | 理由 |
| --- | --- |
| `OtpCodeInput` | 分格验证码，无 label 概念 |
| `MarketsScreen` / `MarketPickerSheet` / `IndicatorsSheet` 三个搜索框 | 归决策 4 的 `SearchField` |
| `FundingRateChart.tsx:167` | **不是输入框** —— 只读 `TextInput`，UI 线程直写读数（`accessible={false}`，Reanimated 免 re-render 的技巧） |
| `TransferScreen` 大字金额框 | 归决策 3 末段，屏内手搓 |
| `WithdrawForm` | 同上；稿的 transfer 屏两个框一个是大字金额、一个是搜索，都不是 `FloatField` |

### 决策 8：两步落地，**按 QA 门切**，不按屏切

| 步 | 面 | QA 门 |
| --- | --- | --- |
| ① 原语 | `FieldBase` 换形态 + 三档 + `bare` + `SearchField` 建件 + 5 个 `SheetField` 消费点 + 3 个搜索框消费点 | `verify-mobile` 自查即可（纯形态、零业务语义、`unit`/`onClear` 槽不变） |
| ② ticket | ± 下岗 + blur 量化 + `TicketQuantityField` 删除 + `TicketPriceField` 重组 + `LoginEmailStep` / referrals | 🔴 **testnet QA 必过**（动的是下单价格的量化路径，按根 `CLAUDE.md` 现状约束） |

混一个 PR 会产生最糟的耦合：「形态想回滚」牵连「量化改动」。这与 ADR-0134 单拎 SIGLA-744 的理由同型。

## 被否决的方案

- **`placeholder` 与浮动 label 两态共存** —— 见决策 1，两者同格打架。
- **新建平行件逐屏迁移** —— 长期并存两套无稿背书的形态，SIGLA-639 刚消灭过一次。
- **叫 `FloatField` / `ScreenFloatField`** —— 换代后不存在「非浮动的 Field」要区分，多一个名字只多一次「该用哪个」的犹豫。
- **照稿开放 `height` / `pad` / `radius` / `fontSize` 数值 props** —— 把原语打回手搓外框时代；稿用数值是因为 mockup 无 token 层。
- **trade 的 44 并到 `sm` 的 46，记 2px 偏离** —— 稿是钦定度量，为省一个枚举值去认偏离不值当。
- **`useSharedValue` + `withTiming` 实现 label 位移** —— ADR-0122 决策 3 对 A→B 过渡明令禁止新开 shared value。
- **复用 `motionDurations.indicator` 当 label 时长** —— 值同语义不同，会让「调 tab 动画」误伤全仓输入框。
- **三个大字金额框统一进一个 `AmountField` 新原语** —— 其中两个在稿里就是 `FloatField` 的 `pad 0` 变体、与 `FieldBase` 同构；只有 transfer 那个真不同构。抽在一起会造出一个「什么都能变」的万能件，回到被否的数值 props 方案。
- **搜索框留在 `FieldBase` 里用 `tone="text"` 表达** —— 那会让浮动 label 框永远背着 `left` / `onClear` / `tone` 三个只有搜索用的参数，原语越用越宽。
- **只砍 ± 不补 blur 量化** —— 见决策 5，净退步且违反 ADR-0134 决策 1。
- **删 `TicketPriceField`，绑定层各自组装** —— perps / spot 两消费点会各写一遍 `Best` 布局与 blur 挂钩。
- **把两种 `Best` 形态统一** —— 稿的形态差异源于宿主宽度，统一即违稿。
- **一个 PR 全改 / 按屏切 N 个小 PR** —— 前者把 testnet 门扩散到纯形态改动上，后者让原语在中间态停留多轮。
- **拆成两条 ADR（形态一条、量化入口一条）** —— 三个决策是同一个权衡的三个面：照稿换形态 ⇒ ± 没了 ⇒ 量化入口必须补。拆开会让未来读者读到「± 下岗」时看不到补偿动作，正是 ADR 要防的失忆。
- **改 ADR-0134 正文来承载 blur 量化** —— 它的决策 1 是本 ADR 的**约束来源**，不是被推翻方，只加交叉引用。

## 影响

- **行为变更面**：所有罩进来的输入框交互形态变（placeholder 消失、label 浮动）；`sm` 档圆角 `11 → 8`；trade ticket **失去 ± 步进**、**获得 blur 自动规整**（手打价失焦即对齐 HL tick，这是可见的数值变化，不是纯视觉）。
- **精度暗示丢失**：`"0.00"` / `"0"` placeholder 没了，用户看不出该输几位小数。已认，不用 placeholder 补。
- **测试改动面小于预期**：`-decrement` / `-increment` 两个 testID **只出现在 `TicketPriceField.tsx` 自己**；16 个碰 `order-price-input` 的 maestro flow **零个**点 ±；placeholder 废除也没有 maestro 断言引用 `"0.00"`。需改的只有 `SpotOrderInputs.test.tsx` 一处点 ± 的单测。
- **新增**：`SearchField`（+ 双本体绑定件）· `motionTokens.fieldLabel` · 本仓第一处 easing token · `TicketPriceField` 的 blur 量化挂钩。
- **删除**：`FieldBase` 的 `placeholder` / `left` / `tone` / `onClear` 四个参数 · `TicketQuantityField` 整件 · `TicketPriceField` 的 ± 两颗键。
- **dead code（本 ADR 前即存在，不夹带清理）**：`apps/mobile/src/ui/Stepper.tsx` **零消费点**，只剩 `ui/index.ts` 的 barrel 导出——现役 ± 是 `TicketPriceField` 手搓 `Pressable` + `Ionicons`，从来没走过这个原语。它不是本次改动造成的孤儿，处置另开票由大佬定。
- 🟠 **未实测**：浮动 label 的 CSS transitions 在开启「减弱动效」的设备上表现如何——ADR-0122 决策 4 已记本仓从未在该场景验证过任何动画（SIGLA-650）。本 ADR 不新增该缺口，也不声称已覆盖。

## 落地序（实现票待切）

| 步 | 面 | blocked by |
| --- | --- | --- |
| ① | `FieldBase` 浮动 label + 三档 + `bare` 变体 + `label: string` / a11y 下沉 + motion token | — |
| ② | `SearchField` 建件 + 3 个搜索框消费点迁移（含两处手搓收拢） | ① |
| ③ | 5 个 `SheetField` 消费点跟随 + `verify-mobile` 自查 | ① |
| ④ | trade ticket：± 下岗 + blur 量化 + `TicketQuantityField` 删除 + `TicketPriceField` 重组，**签名活路径，单拎，testnet QA** | ①③ |
| ⑤ | `LoginEmailStep` + referrals 邀请码 | ① |

④ 单拎的理由照 ADR-0134 拆 SIGLA-744 的先例：改的是下单价格量化，testnet QA 跑通才能上生产，不与纯形态面混进同一个 PR。

## 落地补记（步 ①+③，SIGLA-764，2026-09-19）

实现时撞上五处「正文与仓内事实 / 稿不符」。**以本节为准**，正文原句一字不改地留着存推理链——不是笔误，是当时的盘点漏了消费点。

1. **决策 4 的「`left` / `tone` / `onClear` 三个参数全部退役」只兑现两个**（退的是 `placeholder` + `tone`）。背景节那张消费点表把 `PositionTpslSheetView` 记成 1 处（`:125` 的 Fixed Size 框），实际该屏有 **4 个** `SheetField`；漏掉的止损腿金额框正用 `left` 放 `−` 号（稿 `sheets-position.jsx:849-851` 同样给 `FloatField` 传 `left`），另 `CloseSheet` / `MarginAdjustSheet` / `OrderModifySheet` 三处的清除 × 走 `onClear`——决策 8 步 ① 自己也写着「`unit`/`onClear` 槽不变」。⇒ `left` / `onClear` 有活消费点，删了只会让四个消费点各手搓一遍 `Pressable + Ionicons`。「原语变窄」的收益仍在，只是窄两个槽不是三个；决策 4 那句「只服务数值输入」不变。

2. **决策 7 罩面里的 `TradeSettingsSheetView` Max slippage 不套盒式件。** 那一格框外已有可见标题「Max slippage」+ 说明句，框内再印一遍 = 读屏念两遍；且框宽 112pt 装不下 13px rest-size 的 label（会截成「Max slippa…」）。**稿里它本就不是 `FloatField`**——`screen-trade.jsx:2076-2100` 是一个裸小 `input` + 「%」。⇒ 该处用 `SheetTextInput` 自行组小框（不是回到裸 `TextInput`，输入本体门不破），登记为**具名例外**，同决策 3 末段对 `TransferScreen` 大字金额框的处置。**再加第二处要先说清理由**，别把它当通用出口。

3. **`bare` 变体推迟，形态结论不变。** 决策 3 为它留的两个消费点（vault 存入 / 申购）在 mobile 尚未实现（`earn` 屏零输入框）⇒ 当前零消费点，建了就是死代码。等那个功能落地时再开。

4. **`md` 档的 label 缩放比是 `11 / 14`，不是决策 2 写的 `10.5 / 13`。** 后者是稿 `FloatField` 的**默认值**，只对 `sm` / `ticket` 两档成立；`md` 档由决策 3 的度量表自己钦定 `rest 14 / label 11`（`sheets-position.jsx:42-46` 显式传 `restSize={14} labelSize={11}`）。两句不矛盾，是「默认值 vs 该档显式传参」的层级差——点明免得后人当笔误「修」掉。

5. **带 `unit` 的框右留白 ~12pt → 14pt。** 换代前是「有右附件就收窄外框右内距（`pr-1.5`）+ 单位自带 `pr-1.5`」两段拼出来的；换代后外框照稿走三档等距内距（`ui.jsx` FloatField 是 `padding: 0 ${pad}px`），单位只留左内距。这 2pt 是对齐稿的结果，不是回归。

## 落地补记（步 ④，SIGLA-765，2026-09-19）

决策 5 落地时的六处判断，**以本节为准**，正文原句不改。

1. **决策 5 的罩面实际是「票据里所有数字框」，不止三框。** 触发价框的实现是 `OrderNumField`——那一件同时服务 Scale 区间 / 子单数 / skew、TWAP 时长、TP-SL 双腿、现货 `SpotOrderDetails`，共 20 个消费点。它是**一件**，换形态就是整件换，不存在「只让触发价浮起来」的做法（两种形态并存在同一屏正是决策 1 否掉的）。稿同向：`screen-trade.jsx:1147/1198/1215/1225/1596/1627/1640` 这些框在稿里**本来就是 `FloatField`**。
2. **认下这些框的字号偏离：稿 `fontSize 14 / pad 11`，本仓落 `ticket` 档的 `16 / pad 12`。** 决策 3 明令不开放数值 props，而为这一档单开第四个枚举值不值当（同决策 3 否掉「44 并进 46 记 2px 偏离」时的口径，只是这次结论相反：**偏离 2px 字号 < 多一个枚举值**，因为这些框与价格框同屏相邻，字号跟着价格框走反而更整齐）。
3. **`placeholder` 退场分两类处置，不是一刀丢。** 纯精度暗示（Scale 的 `"2"` / `"1.0"`）按决策 1 点 2 直接丢，不补 hint 行。但 TP-SL 金额框的 `Enter size first` **不是精度暗示、是状态**（`$` 档没数量时框不可编辑），丢了只剩一个点不动的空框 ⇒ 改成把这句话直接当 `label` 印：空且未聚焦时浮动 label 正居中充当占位，**渲染形态与换代前的 placeholder 同位**。这是「placeholder 的活还在、槽没了」的正解，不算把 placeholder 走后门加回来。
4. **`TicketQuantityField` 删了，但抽出一颗 `TicketUnitButton`。** 决策 5 的表只判了「那个**框**是空壳」；单位键本身有 perps / spot 两个消费点，照决策 5 留 `TicketPriceField` 的同一条理由（两消费点的东西不写两遍）单独成件，由两个消费点各自塞进 `ScreenField` 的 `right` 槽。档位集仍归各自绑定层。
5. **现货侧 blur 规整的 `isValidPriceTick` 前置守卫撤掉了。** 换代前 `SpotOrderInputs` 的 `normalizePrice` 写的是「值合法**才**规整」= 对手打的非法价原地不动（合法价再规整是恒等），± 在场时这不要紧；± 下岗后它是唯一的框内量化入口，守卫留着就等于决策 5 明令禁止的那个净退步。
6. **`Price ({0})` 的 msgid 变成了 `Price ({quote})`，16 语译文已手工迁移。** 链条是：`label` 收 `string` ⇒ 原来的 `<Trans>Price ({market.quote})</Trans>` 要改成 macro ⇒ tagged template 带插值会撞 React Compiler 的 `Handle tagged template with interpolations` bailout（`react-doctor` 报 error），只能走本仓既有的 `msg({ message: \`… ${{ key: v }}\` })` 对象占位符写法 ⇒ 而对象键**必须是 identifier**（`${{ 0: … }}` 被 Lingui macro 拒绝：`Expected to have one object property with property key as identifier`）⇒ msgid 只能改名。译文不是丢了重翻，是从废弃条目逐语迁过来的（`{0}` → `{quote}`）。**后人再遇到「macro 化一个带插值的 `<Trans>`」时按这条走，别先写 t\`\` 再被 react-doctor 打回。**

7. **失焦量化挂钩落在 `TicketPriceField` 内部，`market` / `side` 收必填。** 决策 5 的原文是「`TicketPriceField` 补 `onBlur` → `roundToValidTick`」，两种读法都成立（挂钩在件内 / 件只开一个 `onBlur?` 槽由绑定层接）。取前者：± 下岗后这是**唯一**的框内量化入口，留成可选槽等于「第三个消费点漏接也不报错」，而决策 5 正把「漏了就是净退步」写成硬条件 ⇒ 用类型系统当闸（同 ADR-0134 决策 2、同 `OrderNumField` 价格档把 `market`/`side` 抬成必填）。守卫与回填口径另收进 `screens/trade/priceTickQuantizer.ts` 单点，`TicketPriceField` 与 `OrderNumField` 共用——否则同一条「空 / 非正数不回填」会在两处写出两种形状（实现中途确实写出过：一处 `value === "" || !gt(0)`、一处 `isFinite() && gt(0)`）。
8. **框外 `Best` 键的圆角 `12 → 8`、横内距 `12 → 14`，这是票面 AC「框外 `Best` 布局不变」之外的一处偏离。** 理由：稿 `screen-trade.jsx:1167-1183` 那颗键吃的是同一个 `field` 常量（`radius 8`），而价格框换到 `ticket` 档后圆角正是 8——不跟着改就是同一行里两种圆角。**布局（框外独立键 / 横向并排 / 等高）一字未动**，改的只有圆角与内距。决策 5「两种 `Best` 形态都留、不统一」不受影响。

9. 🔴 **背景节那句「手打进去的价格，在框内从不规整」对 perps 侧不成立——它有一道更早的实时输入闸。** `acceptsOrderPriceInput`（`contexts/perps/src/application/order/ticket/OrderInputPolicy.ts`）把非法 tick **逐字符拒绝**：`draft.price` 里从来不会出现非 tick 值，键盘上多打的那个字符直接被吃掉（打 `112.567` 只看得到 `112.56`）。故 perps 的失焦规整**打不出来**，它在那一侧是纵深防御（挡的是回填路径与未来新入口），不是用户能碰到的交互。**现货侧没有这道闸**，失焦规整在那边才是活路径——testnet QA 正是在 spot 上完整复现了买 floor / 卖 ceil（`25.5678` → buy `25.567` / sell `25.568`）。
   - 这不改变决策 5 的结论：ADR-0134 决策 1 的「所见 = 所签」在两侧都成立，只是 perps 靠实时闸、spot 靠失焦规整；把入口补上仍是对的（**少一侧靠运气** 不是可接受的状态）。但正文那句话是**盘点漏了这道闸**，别照它推断 perps 的现状。
   - ⚠️ **两侧不对称本身没被本票裁决**（perps 严格拒绝非法中间态 / spot 允许并靠 blur 兜底）。两条路最终都不会提交非法价，故不是 bug；要不要统一是产品决策，**另开票由大佬定**，本票不动。
   - ⚠️ **QA 方法论坑**：HL **整数价永远合法**，不受 5 位有效数字上限约束（[官方文档](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size)「Integer prices are always allowed, regardless of the number of significant figures」，本仓实现见 `packages/shared-kernel/src/price/HyperliquidPriceFormat.ts`）。拿 `809055` 这种整数当「非法价」去验规整**必然误判成 bug**——要造非法价得带小数。

## 落地补记（步 ⑤，SIGLA-766，2026-09-19）

`LoginEmailStep` 换代时的四处判断，**以本节为准**，正文原句不改。

1. **`auth` 成了第四个度量档（56 / pad 18 / radius 16 / 值 16 / rest 16 / label 12），不是让登录框去挤 `md`。** 决策 3 那张表只盘了 `sheets-position.jsx` 与 `screen-trade.jsx`，漏了本决策 7 自己点名的 `screen-onboarding.jsx:477-483`——稿在那里显式传的就是这组值，与三档里任何一档都不同（`md` 是 52/14/12/15/14/11）。两条路对照：套 `md` 要认下高 4pt、圆角 4pt、静息 label 2pt 三处偏离，而**换代前屏内手搓的那个框已经是 56/16/16**，降档等于在「纯形态票」里制造一次可见的视觉退步，且违稿（ADR-0117：判官是设计稿）。这与落地补记（步 ④）第 2 点「偏离 2px 字号 < 多一个枚举值」不矛盾——那里偏离是 2px 且两框同屏相邻，这里偏离是三处、且没有相邻框要对齐。**判据留给后人**：稿里显式钦定了一组与现有档都不同的度量，且该面不与任何现有档的框相邻 ⇒ 开新档；只差一两 px 且与现有档的框同屏 ⇒ 认偏离。
2. **`mono` 开成布尔 prop（默认 `true`），不是给 `auth` 档钉死非等宽。** 稿的 `FloatField` 自己就是 `mono` 布尔（`ui.jsx:701`），邮箱那处传 `mono={false}`；两者正交——`auth` 档将来若装别的大字数值框仍要等宽。非等宽走 `font-semibold`（稿 `fontWeight 600`），等宽仍是 `font-mono-bold`（稿 700）。决策 4 那句「浮动 label 框从此只服务数值输入」由此**收窄为「主要服务数值输入」**：邮箱是罩面里唯一的非数值消费点，决策 7 本来就把它罩进来了。
3. **键盘类型 / 自动填充 / 提交键这一组开成白名单 `Pick<TextInputProps, …>`（`FieldInputBehavior`），逐个条件透传。** 票面 AC 要求「输入属性不退化」，而原语此前只透传 `inputMode` / `editable`。开放的是「怎么打字」这一轴（8 个），**没有**开放 `style` / `className` / `placeholderTextColor`——那才是决策 3 否掉的数值 props 形态。`inputMode` 的联合类型同时加了 `"email"`。
   - 🔴 **实现坑，别重踩**：这组 prop 一开始写成 rest 解构 `...inputBehavior` 再整体 spread，**结果是每帧新对象打掉 React Compiler 的 memo**，输入本体跟着宿主每帧重渲——`SpotOrderInputs.integration.test.tsx` 的「当前行情变化不推动输入」用例当场变红（改前绿）。修法是照本文件既有写法逐个 `{...(x === undefined ? {} : { x })}`（`exactOptionalPropertyTypes` 下不能显式传 `undefined`）。单测覆盖到了这条，但**是那个隔离用例抓的，不是 `ScreenField` 自己的用例**。
4. **referrals 邀请码框本票不动 —— mobile 尚未实现该面。** 决策 7 罩面里的第二项（`screen-referrals.jsx:326-332`）在本仓是 `ReferralsRoute` 的一句「Referral rewards are coming soon.」占位屏，零输入框 ⇒ 无处可换。且稿那处是 `bg="transparent"` / `pad 0` / `height 40`，属决策 3 的 `bare` 变体——而 `bare` 已按落地补记（步 ①+③）第 3 点推迟。该面实现时连同 `bare` 一起落，不在本票制造死代码。

## 落地补记（精度提示补位，SIGLA-767，2026-09-19）

决策 1 点 2 认下的那个副作用（`"0.00"` / `"0"` 的精度暗示随 `placeholder` 槽一起消失）由本票补回。ADR 只给了两个候选位置没有定案，**定案与五处判断记在这里**，正文原句不改。

1. **位置定案：框下 hint 行，右侧单位区出局。** 两版对照的结论是「右侧单位区**装不下对称的两个框**」：换代后价格框的右槽是空的（`Best` 按决策 5 留在框外），而数量框的右槽被 `TicketUnitButton` 占着——那是个**可点的** tap target，把说明文字塞进去既挤又让点击语义变浑。走右槽 ⇒ 两个框长成两种形态，直接违票面 AC「价格框与数量框各自显示对应的精度约束」。框下 hint 行两个框同形，且还能继续承载别的约束（最小下单量等），代价是每框多约 16pt。
2. **排版照稿唯一的 hint 范式（`pred-funding.jsx:50-54`，12 / 500 / `text3`），但从「label 行右端」平移到「框下右对齐」。** 全稿只有这一处 hint 范式，且它在预测板块不在票据；`screen-trade.jsx` 的 `FloatField` 连 hint / description / error 槽都没有。稿把 hint 摆在 label 行的右端，而浮动 label 换代后**框外已无 label 行**可挂 ⇒ 只能下移。字号 / 字重 / 色槽一字未改。
3. **hint 不进原语，落在票据装配层（`TicketPrecisionHint`，`screens/trade/` 区块根）。** 两条理由：① `FieldBase` 是**定高盒**，加 hint 就得多包一层 wrapper，而 `className` 现在恒挂在盒本身（`TicketPriceField` 传 `flex-1`、`OrderNumField` 传报红 `border`）——分裂成「盒的 className / 外层的 className」正是决策 3 否掉的「原语越用越宽」。② 价格框的 hint 必须**横跨框 + 框外 `Best`**：挂在框那一列里会被 `items-stretch` 拉着 `Best` 一起变高。
4. **位数是元数据派生，且价格用 `priceScaleDecimals(mid)` 而不是 `priceMaxDecimals`。** HL 的价格规则是「小数位上限 ∧ 5 sig figs」取更严，故**允许位数随价量级变**：ETH（szDecimals 4）的 `priceMaxDecimals` 是 2，但 mid 2400 时实际只能输 1 位——印 2 就是错的。数量侧直接用 `szDecimals`。价量级参考由绑定层把 `mid` 喂进 `TicketPriceField`（两侧 ticket 的 fields 里都有 `mid`）。
   - 🔴 **刻意不拿框里的 `value` 当参考**：那会让提示随每一次敲键在「4 位 → 3 位 → 2 位」之间跳。用户要知道的是这个市场此刻的规矩，不是自己半截输入的规矩。
5. **数量框的提示只在 `orderBasis === "size"` 那一档出现。** 切到 USDC / Margin（现货是计价币）档时输进去的是**金额**，`szDecimals` 不是它的约束，照印就是假信息 ⇒ 撤下。价格框的提示不受计数单位影响。
6. **`OrderNumField` 的价格档（触发价 / TP-SL 腿 / Scale 区间）本票不补，是有意留白。** 票面 AC 逐字只要「价格框与数量框」；而那一件有 20 个消费点，其中 TP-SL 腿是 `sm` 档双列紧凑排版，加一行会改版面，整数档（子单数 / TWAP 时长）更没有小数位可言 ⇒ 要补得逐档裁决，另开票。
7. 🔴 **复数走 `<Plural>`（`@lingui/react/macro`），不写 `i18n._(plural(…))`。** 后者被 macro 展开成 `i18n._(_i18n._(descriptor))`——先经**全局 `i18n` 单例**翻一遍、再拿翻好的串当 id 翻第二遍；单测里没激活 locale 就直接抛 `Attempted to call a translation function without setting a locale`（本票实现中途真的红过 50 个用例）。`<Plural>` 展开成 `<Trans {...descriptor}/>`，只经 React context 的 i18n 翻一次。**仓里既有的 `i18n._(plural(…))` 写法（`screens/earn/VaultTab.tsx`）是同一个双翻形状**，只因那条路径上全局 i18n 恒已激活才没炸——别照它抄。

## 落地补记（孤儿清理，SIGLA-763，2026-09-19）

本批收口票。裁决是**删**（票面挂 `ready-for-human` 的那个判断题），连带扫掉两处零消费点。正文原句不改。

1. **`Stepper` 原语整件删除（含单测与 barrel 导出），不保留、不标 deprecated。** 删前已核实消费点归零：全仓 `Stepper` 的代码侧引用只剩 `ui/index.ts` 的一行导出与它自己的单测，现役 ± 是 `TicketPriceField` 手搓的 `Pressable + Ionicons`（已随 SIGLA-765 下岗）。理由：ADR-0136 决策 5 之后本仓**再无「离散步进」形态**，留着它既无消费点也无待接的界面（稿 `screen-trade.jsx` 零 `Stepper`）；标 deprecated 只是把同一个判断题推给下一任，而它的复活成本是几十行 `View + Pressable`——**重建比保管便宜**。
2. **连带删掉触觉的第四档 `step`（`AndroidHaptics.Clock_Tick`）。** 它唯一的消费点就是 `Stepper`，留下即是「白名单里挂着一条没有动作的语义」，与 SIGLA-641 的白名单治法相悖（白名单罩的是**动作**，不是可能性）。`HapticSelectionKind` 收窄为三档，`feel-layer-FINDINGS.md` §4.2 的对应行标为已下架。
3. **`FieldBase` 的 `divider` 布尔一并删除——它是 SIGLA-764 建出来就零消费点的死代码。** 决策 8 为稿 `sheets-position.jsx:182-190` 的「框内 `Best` + 1px 竖分隔线」形态留了这个槽，但**本仓 sheet 侧至今没有框内 `Best`**（唯一的 `Best` 是 trade 屏框外那颗，走的是 `right` 槽 + 框外布局）。处置与落地补记（步 ①+③）第 3 点对 `bare` 变体的口径一致：**零消费点的槽就是死代码，等真有那一屏时再开**。守它的那条单测同删。
4. **不动的：`left` / `onClear` / `unit` / `right` 四个槽均有活消费点**（TP/SL 止损腿的 `−`、三处清除 ×、单位文本、`TicketUnitButton`），与落地补记（步 ①+③）第 1 点的盘点一致。`@formatjs/intl-pluralrules` 这类「看着像死依赖实为对拍判官」的东西也不在本票罩面内。

## Addendum（2026-10-14）：圆角改由高度派生，ticket 档 44 → 48

稿 `e90b0223b` 引入圆角刻度 `RAD` / `rFor(h)`（`ui.jsx`），`FloatField` 缺省圆角改为 `rFor(height)`、缺省高 `44 → 48`，票据的 `field` 样式去掉了 `borderRadius: 8`。各调用点都不传 `radius`。

- `FIELD_METRICS` 去掉 `radius` 列，`FieldBase` 一律 `radiusForHeight(height)`：md 52→**14**、sm 46→**12**、ticket→**12**、auth 56→**14**（原 12 / 8 / 8 / 16）。决策 3 「不开放数值 props」不变——圆角从「钦定常量」变「派生量」，仍不归调用方。
- ticket 档高 `44 → 48`；框外 `Best` 键随之 `rounded-xl` + `surface` 面（稿 `rFor(48)` / `T.surface`）。
- `radiusForHeight` 从 `ui/buttonRadius.ts` 移到 `ui/radius.ts`，与 `RAD` 同居；按钮高度表改名 `ui/buttonSize.ts`。

## Addendum 2（2026-10-14，SIGLA-1415）：圆角收为 `RAD` 单一 token 源 + `controlShape` + 结构闸

上条 Addendum 只把原语层对齐到稿的圆角刻度，`apps/mobile/src` 里仍有 `rounded-[Npx]` 任意值、NativeWind 默认档（`xl` / `2xl` / `3xl`）、`borderRadius: N` 字面量与 `<Card radius={N}>` 四条旁路。本条把它们一次收口：

- **tailwind 圆角档 = `RAD` 的唯一投影**：`apps/mobile/tailwind.config.js` 的 `theme.borderRadius` **整体覆写、不走 extend**，只剩 `none / xs 4 / sm 6 / md 8 / lg 10 / card 14 / sheet 20 / full 999`。NativeWind 默认档（裸 `rounded`、`xl` / `2xl` / `3xl`、旧 2/6/8 的 `sm` / `md` / `lg`）就此不存在。与 `RAD` 的逐字对齐由 `src/ui/radius.test.ts` 钉死（同 `palette.test.ts` 先例：直接读 config 本体，不抄第二份清单）。
  - ⚠️ 覆写的代价是**静默位移**：`rounded-sm` / `md` / `lg` 类名不变、值从 2/6/8 变 6/8/10，闸抓不到。迁移时全部命中逐处对稿判定（清单附 SIGLA-1415 PR），此后新代码按新刻度写即可。
- **固定高度控件的高度与圆角同源**：`ui/radius.ts` 新增 `controlShape(height) → { height, borderRadius: radiusForHeight(height) }`。按钮 / pill / 输入行 / chip 一律经它出高度和圆角，不再 `h-[34px]` 配 `rounded-*` 分开写——高度漂了圆角自动跟着改。容器（卡片 / sheet / banner / 骨架块 / 图标底座）用 `rounded-<RAD 档名>`。
- **`Card` 的 `radius` 改收 `keyof typeof RAD`**（默认 `"card"`），数值 prop 删除：卡片取 `card`、sheet 级大容器取 `sheet`，不在刻度上的 12 / 16 / 18 / 22 不保留近似档。
- **结构闸**（`src/ui/radius.test.ts`）：扫 `apps/mobile/src/**/*.{ts,tsx}`（排除测试文件与 `ui/radius.ts`），`rounded` 类只准 `rounded(-side)?-<none | RAD 档名>`——比票面列的禁止式更严，用白名单顺带拦住覆写后不再编译出任何圆角的裸 `rounded` / `rounded-t`；另禁 `borderRadius: <数字>` 与 `radius={<数字>}`。唯一逃生口是同行或上一行的 `// radius-exempt: <理由 + 稿出处>`，预批只有 `PositionShareCard` 导出位图内部一类（稿里有分享卡则按稿用 token，豁免作废）。头像 / 圆点用 `rounded-full` 或 `RAD.full`，不算豁免。

## Addendum 3（2026-10-22，SIGLA-1587）：字号改读 mobile 字号阶梯

`Field` 度量表的三个字号（值 / 静息 label / 上浮 label）不再写数字，改读 `typeRamp`（ADR-0186，源 = design-tokens 的 `MOBILE_TYPE_RAMP`），旧值按 ADR-0186 映射落档：

| 档 | 值 | 静息 label | 上浮 label | 缩放比 |
|---|---|---|---|---|
| `md` | 15 → 16（`title`） | 14（`body`） | 11（`caption`） | 11 / 14 |
| `sm` | 14（`body`） | 13 → 14（`body`） | 10.5 → 11（`caption`） | 11 / 14 |
| `ticket` | 16（`title`） | 13 → 14（`body`） | 10.5 → 11（`caption`） | 11 / 14 |
| `auth` | 16（`title`） | 16（`title`） | 12（`label`） | 12 / 16 |

决策 2 的「`restSize 13 → labelSize 10.5`」与「`scale` 比值取 `10.5 / 13`」、落地补记 4 的「`10.5 / 13` 只对 `sm` / `ticket` 成立」随之失效：四档里三档的缩放比现在都是 `11 / 14`。「动 `transform` 不动 `fontSize`」不变。
