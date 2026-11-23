---
status: accepted
date: 2026-10-08
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 数字格式是用户偏好，经 kernel 单一门面出口（零 callsite 参数）

Status: accepted（2026-10-07，SIGLA-1038 triage grill 裁决 + 实现落盘）；扩展 [ADR-0132](./0132-quote-display-four-intent-gates-zero-optional-params-rounding-guard.md) 决策 4（`withThousands` 装饰）的语义，与 SIGLA-656 datetime 门面同构

## 背景

官方 HL 顶栏地球菜单有 **Number Formatting** 四档（`1,234.56` / `1.234,56` / `1234,56` / `1 234,56`），选中后应用内全部数字与 TradingView 价格轴同步切换；它与 Language 是**两个独立设置**（LS 键 `hyperliquid.locale` 与 `hyperliquid.locale-setting` 分开，Reset 只删前者）。SIGLA-1038 审计轮两站实测。

Sigla 侧没有这项偏好，且口径已分裂（develop `0dd6b8282` 核实）：

- 千分位写死逗号：`withThousands` 用 `replace(/\B(?=(\d{3})+(?!\d))/g, ",")`，小数点恒 `.`；
- earn 三处经 `localeSeparators(locale)` **按语言**取分隔符；
- 其余约 63 处裸 `toFormat(` + 22 处 `toLocaleString` / `Intl.NumberFormat` 各自为政。

即「同一 App、不同页、不同千分位」。

## 决策

1. **分隔符是用户偏好，与语言解耦。** 四档同官方，默认 `1,234.56`；持久化在 `@sigla/trade-settings` 的 `numberFormat` 字段（两壳都依赖该包，`hideBalances` 同款先例，ADR-0137），附一键 Reset（只回本字段，不波及同 tab 其它偏好）。取值即示例串本身（`"1.234,56"`），自解释且直接当选项文案。
2. **kernel 单一门面 `packages/shared-kernel/src/number/`**：`numberFormatConfig`（当前档位，模块级 get / set / subscribe）+ `withThousands`（canonical 串 → 偏好分隔符）+ `numberSeparators()`（给只吃分隔符的第三方 API）+ `relocalizeIntlNumber`（Intl 产物换回偏好分隔符，仅用于必须保住语言后缀的 compact 量）。偏好由 `trade-settings` 的 `startNumberFormatBridge()` 在首渲前注入并跟随变化——kernel 不依赖 trade-settings。
3. **零 callsite 参数**（ADR-0132 同一病灶）：「用哪种分隔符」若降级成每个 callsite 自己传，就会重演按页分裂。故 `withThousands` 签名不变、内部读门面；三个展示 quote 门、各 Market entity 的 `*Formatted` 方法、盘口档位标签都经它出口，**无一处传分隔符**。`formatPercent` 刻意**仍回 canonical 裸串**：它同时是输入回填（TP/SL «%» 框、保证金比例框）与 placeholder 的出口，内建本地化会把 `12,5` 写进可编辑框；展示位一律 `withThousands(formatPercent(...))`。名字沿用 `withThousands`（`1234,56` 档下无千分位，但出口仍是这一个）——改名会波及两壳全部 callsite 而不改变任何语义。
4. **只影响展示，输入解析不变。** 门面入参恒是 canonical 串（`.` 小数点、无分组），输出**不得再 parse 回数值**。输入框编辑态与失焦回填（`formatInputQuote`）仍是 canonical 裸串，只有非聚焦 `display` 侧经门面装饰；输入框继续只认 `.` 为小数点，不引入 `1.234` 歧义。凡需要把展示值回填进可编辑框的地方，取 canonical 源而不是反解展示串（如挂单改价 `OrderPriceCell`）。
5. **React 重渲染：以档位为 key 重挂路由树。** 展示数字全走无 hook 的纯函数，切档时 web 壳在 `AppRoot` 给 `<Outlet key={numberFormat} />`；provider / runtime 栈在 key 之上，订阅与 runtime 不重建。偏好切换是低频操作，重挂（含 TradingView 重载一次）代价可接受；换来的是展示 callsite 不必各自订阅偏好。前提是所有展示数字都住在 Outlet 之下——将来若有数字面挂到 key 之外（如 provider 层常驻浮层），要么移进来，要么自己订阅 `useNumberFormat()`。
6. **TradingView**：`custom_formatters.priceFormatterFactory` 每次 format 现读门面（BigNumber 定点后套 `withThousands`，不做浮点格式化）；构造期 `numeric_formatting.decimal_sign` 取当前档小数点，覆盖指标 / 成交量读数（vendor 只开放 `decimal_sign`）。
7. **护栏**：`quote-format-gate` 插件新增 `no-raw-number-grouping`——门面外禁 `.toFormat(...)` 与 `Intl.NumberFormat`（白名单只有门面本体 + e2e + 测试，**不含** contexts domain：domain 可合法舍位，但分隔符同样归门面），共用同一份 baseline 棘轮与红绿环。`toLocaleString` 不拦（语法上分不清 Date 与 number），交 review。
8. **空格档用 U+00A0**（不换行空格）：窄列里普通空格会把一个数字折成两行。

## 考虑过的替代

- **分隔符跟语言走（扩大 `localeSeparators` 用法）**：与官方「两个独立设置」不符，且 de-DE 用户想看 `1,234.56` 时无解。否决。
- **每个 callsite 传分隔符 / `useNumberFormat()` 逐处读**：ADR-0132 已证「每处自己记得传」必漏；且 entity / application 层是 React-free 的纯函数，读不了 hook。否决。
- **React context + 逐组件订阅**：展示数字散在数百个纯函数里，没有 hook 入口；React Compiler 下根部 rerender 也不会级联到未订阅的组件。否决，改为 key 重挂。
- **输入框也接受 `,` 小数点**：引入 `1.234` 歧义（千位还是小数），与官方行为也无对照。本 ADR 不做，需要时另起。

## 后果

- `localeSeparators` 不再公开导出，降为门面内部件（只服务 `relocalizeIntlNumber`）；earn 格式化函数随之去掉 `locale` 参数（两壳调用点同批清理）。mobile earn 因此在非英语 locale 下改按偏好默认档（`1,234.56`）出数——与 mobile 其余页面（早已恒逗号千分位）一致。
- mobile 壳尚无设置入口与注入桥，门面恒为默认档；入口与其余 callsite 迁移见 SIGLA-1084。mobile 现存 3 处 `toFormat` 已同批改为 `withThousands(toFixed)`（默认档输出逐字不变），新闸上线即零存量。
- `quote-format-gate` baseline 52 → 39，只减不增：prediction 的 `$` 金额改走 `formatOfficialQuote`（同为 HALF_UP 2dp，真减债）；份额（shares）类 `toFormat(N)` 改为 `toFixed(N)` + `withThousands`，因不是 quote 金额、按闸的出口 2 带理由 disable，不改名进 baseline。
- `no-raw-number-grouping` 只罩 `apps/**` 与 `contexts/*/src/**`（沿用 `QUOTE_FORMAT_GATE_FILES`）；`packages/widgets` / `packages/uikit` 不在罩面内，靠 review。手写分组正则与 `toLocaleString` 也抓不到。
- 仍有少量裸 `toFixed` 展示位（整数百分比、CSS 宽度等）不经门面——整数无分隔符可换，CSS 值本就不该本地化；web 与 widgets 的模板/JSX 中直接拼 `.toFixed(...)` 和 `%` 的展示位由 `quote-format-gate/no-raw-percent-display` 拦截（独立罩面，不扩大既有三闸）；style、尺寸与 gradient CSS 语义放行，独立 CSS offset helper 用带理由的单行 disable。
- 其它带小数的裸 `toFixed` 展示位（SIGLA-1279）：`quote-format-gate/no-bare-tofixed-display` 拦截模板串插值 / JSX 子节点里未经 `withThousands` 包裹的 `.toFixed(...)`（罩面同 `QUOTE_FORMAT_GATE_FILES`，无 baseline——落地即零存量）；回填输入框（非模板串 / JSX 属性值）天然不受管。曾判给「review」的残余由这条闸机器化，不再靠 review。

## Amendment（2026-10-10，[SIGLA-1109](https://linear.app/forsigner/issue/SIGLA-1109)）

决策 4「只有非聚焦 `display` 侧经门面装饰」作废：输入框非聚焦态也是 canonical 裸串，`display` 不经门面（见 [ADR-0132 Amendment](./0132-quote-display-four-intent-gates-zero-optional-params-rounding-guard.md#amendment2026-10-10sigla-1109)）。门面只服务只读展示；「输入框只认 `.` 为小数点、不反解展示串」不变。
