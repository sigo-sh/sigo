# 日期时间：纯 `Intl` 够不够，以及 `intl-getcanonicallocales` polyfill 能否净删 — SIGLA-638

**票**：[SIGLA-638]（父票 SIGLA-606 · 裁决归后续 wayfinder grilling / 收口进 SIGLA-619 总 ADR）
**日期**：2026-09-11
**基线**：Expo SDK **57.0.21** / RN **0.86.3** / Hermes / React Compiler 已开（`node_modules/expo/package.json`、`node_modules/react-native/package.json` 实测）
**范围**：`apps/mobile` 及其复用内核（`contexts/*` / `packages/i18n-locales`）的**日期时间格式化**——funding 倒计时、历史成交 / 订单时间戳、locale 解析链路，以及 `@formatjs/*` 三个 Intl polyfill 的去留。
**没做的事**：未装任何依赖、未改 `apps/mobile` 任何代码（唯一写入 = 本文件）。未在 iOS/Android **真机或模拟器运行时**验证 Hermes 的 `Intl`——本轮走「引擎二进制 + 引擎源码 + 构建开关」三重证据，运行时实测留给实现票（§5.5）。

> ⚠️ **本文只摆事实与引证，不做裁决**。所有「代价 / 收益 / 差分」都写成可复核的数字与 URL；选型归 grilling 会话。

---

## 1. 结论摘要（事实，不含裁决）

| # | 问题 | 事实 |
|---|---|---|
| 1 | **`@formatjs/intl-getcanonicallocales` 能否净删** | **不能净删，可删一半。** 本仓 `expo export` 实测该包 = **2 个模块 / 485,905 B（474.5 KiB）**。其中 `polyfill-force.js`（**243,703 B / 238.0 KiB**）唯一 importer 是 `bootstrap.ts:28`，删掉即消失；另一半 `index.js`（**242,202 B / 236.5 KiB**）是 `@formatjs/intl-locale/polyfill-force.js` 的**静态依赖**，只要 `Intl.Locale` 还要 polyfill 就删不掉。详见 §5 |
| 2 | **新版 Hermes 有没有 `Intl.getCanonicalLocales`** | **有，双端都有。** RN 0.86.3 的两个 Hermes 产物都开了 `HERMES_ENABLE_INTL`；iOS 侧引擎二进制里 `getCanonicalLocales` 符号在场，legacy Hermes 0.17.0 CLI 实跑 `Intl.getCanonicalLocales(["EN-us","zh-hans-cn"])` → `["en-US","zh-Hans-CN"]`；Android 侧由 `Intl.java` 的 `getCanonicalLocales(List<String>)` 实现。详见 §4 |
| 3 | **Hermes 的 `Intl` 覆盖面** | **恰好四项**：`Collator` / `DateTimeFormat` / `NumberFormat` / `getCanonicalLocales`。**没有** `Locale` / `PluralRules` / `RelativeTimeFormat` / `DurationFormat` / `ListFormat` / `Segmenter` / `DisplayNames` / `supportedValuesOf` / `Temporal`。iOS（Apple 实现）与 Android（Java 实现）两套代码，覆盖面一致。详见 §4.2 |
| 4 | **另两个 polyfill 是不是必需** | **是，且互相咬合**：Hermes 无 `Intl.PluralRules`（Lingui 复数选择必需，`@lingui/core/dist/index.mjs:79,82` 直接 `new Intl.PluralRules`）；而 `@formatjs/intl-pluralrules` → `@formatjs/intl-localematcher` 在 best-fit 匹配里跑 `new Intl.Locale(...).maximize()`（`intl-localematcher/index.js:3274,3275,3437,3446`）⇒ `Intl.Locale` polyfill 是 `PluralRules` polyfill 的**运行时前提**，不是可选项 |
| 5 | **`Intl` 表达不了的场景** | 三处硬缺口：**相对时间**（`RelativeTimeFormat` 在 Hermes 不存在，且即使存在也只格式化「数值 + 单位」，选单位要自己写）、**duration 格式化**（`Intl.DurationFormat` Stage 4 但 Hermes 无）、**Temporal**（Stage 4、Chrome 144 已发，Hermes 无）。**时区换算不是缺口**——`Intl.DateTimeFormat` 的 `timeZone` + `formatToParts` 双端可用，仓内 `seriesWindows.ts:120-147` 已用它做 ET 挂钟算术 |
| 6 | **仓内今天有没有相对时间需求** | `apps/mobile` **零处**。唯一用 `Intl.RelativeTimeFormat` 的是 **web 壳**的评论列表（`apps/web/src/pages/prediction/detail/discussion/commentFormat.ts:98-118`）——mobile 侧无对应屏 |
| 7 | **funding 倒计时的现状** | 不是「相对时间」，是**递减秒数 → `HH:MM:SS` 定宽串**（`formatFundingCountdown.ts:6-13`，`Math.floor` + `padStart`，无 locale 维度）。任何日期库都不提供更短的写法；`Intl.DurationFormat` 提供的是「1 小时 46 分 40 秒」这种**语言敏感**形态，不是交易界面要的定宽跑表 |
| 8 | **候选库的账** | `dayjs` 1.11.23 / `date-fns` 4.4.0 均**零运行时依赖、纯 JS、双端天然对等**，判据①②③⑤ 无摩擦，判据⑥ 落 SIGLA-620 的**第③态**（`bundledNativeModules.json` 123 条里无收录）。真正的账在**模块格式**：dayjs 是 CJS/UMD 单文件（`main: dayjs.min.js`，无 `module`/`exports` 字段）⇒ Expo 的 tree shaking 明文**对 `require`/`module.exports` 无效**；date-fns 是 `type: module` + `sideEffects: false` + 1012 个单函数文件 ⇒ 模块级 DCE 有效。详见 §7 |
| 9 | **存量发现（超范围，报给大佬）** | `dayjs@^1.11.18` 写在 `apps/web/package.json:115`，但**全仓零 import**（`grep -rn dayjs --include=*.ts*` 在 `apps/` `packages/` `contexts/` `tooling/` `scripts/` 命中 0 处）⇒ 疑似死依赖 |

---

## 2. 边界：哪两条腿已经被答掉

票面写明本题从 SIGLA-606 的 fog「日期时间」毕业，前置依赖（「图表底座裁决后时间轴由谁负责」）已由 **SIGLA-617 / [ADR-0120](../../adr/0120-mobile-chart-two-axes-handrolled-svg-and-webview-tradingview.md)** 答完。本份**不覆盖**这两条：

1. **K 线时间轴归 TradingView 内部**——K 线跑在 `react-native-webview` 里的 vendored TradingView（`apps/mobile/src/screens/chart/kline/`），时间轴由库自己画。维持 WebView 的决策同时意味着这块**永远不需要本仓的日期库**。
2. **轻图时间轴已走 `i18n.date`**——`FundingRateChart.tsx:106-112` 用 Lingui 的 `i18n.date(ms, options)`（其内部即 `new Intl.DateTimeFormat(locale, options)`，见 `@lingui/core/dist/index.mjs:39`）。commit `1e0f1dab5` 把本地 `formatTime` 换成 `i18n.date` 就是这条的收敛。

⇒ 本份只覆盖**与图表无关**的消费方：funding 倒计时、历史成交 / 订单时间戳、locale 解析，外加 polyfill 账。

---

## 3. 仓内现状盘点（`file:line`）

### 3.1 polyfill 入口（唯一一处）

| 位置 | 事实 |
|---|---|
| `apps/mobile/src/bootstrap.ts:18-27` | 注释写明「按 Lingui RN 配方用 FormatJS 预置 `Intl.getCanonicalLocales` / `Intl.Locale` / `Intl.PluralRules`——仅这三项」，并写明「`Intl.NumberFormat` / `DateTimeFormat` 不在此 polyfill（靠 Hermes 原生）」 |
| `apps/mobile/src/bootstrap.ts:28` | `import "@formatjs/intl-getcanonicallocales/polyfill-force.js"` ← **本票主线** |
| `apps/mobile/src/bootstrap.ts:29` | `import "@formatjs/intl-locale/polyfill-force.js"` |
| `apps/mobile/src/bootstrap.ts:30` | `import "@formatjs/intl-pluralrules/polyfill-force.js"` |
| `apps/mobile/src/bootstrap.ts:31-46` | 16 个语言的 `@formatjs/intl-pluralrules/locale-data/*.js`（覆盖 17 个受支持 locale 对应的 16 种语言，`zh` 一份盖 `zh-CN`/`zh-TW`） |
| `apps/mobile/src/platform/i18n/pluralRules.test.ts:14-48` | 兜底闸：**静态读 `bootstrap.ts` 源码**对 `@sigla/i18n-locales` registry 逐个断言（ADR-0094），因为副作用 import 漏一个是运行时抛错而非降级 |
| `apps/mobile/package.json:41-43` | 三个 polyfill 均为 `apps/mobile` 的**直接 dependency** |

`polyfill-force` 与 `polyfill` 的选择是 Lingui 官方给的建议（避免低端机慢启动，见 §9 引证 14），**与包体积无关**——两者都是静态 `import`，Metro 一样打进 bundle（§5.3）。

### 3.2 funding 倒计时链路（相对时间 + 递减）

| 位置 | 事实 |
|---|---|
| `contexts/perps/src/application/format/formatFundingCountdown.ts:6-13` | 秒数 → `HH:MM:SS`，`Math.floor` + `String.padStart(2,"0")`，文件级 `eslint-disable no-restricted-syntax` 注明「纯时间取整，不涉及金融算术」。**零 `Intl`、零 locale 维度** |
| `contexts/perps/src/headless/hooks/market-data/useHourlyFundingCountdown.ts:5-27` | 模块级单例时钟：一个 `setInterval(…, 1000)` + `listeners` 集合，经 `useDisplaySelection` 订阅（多消费方共用一个计时器） |
| `…/useHourlyFundingCountdown.ts:36-38` | `countdown = Math.max(0, Math.floor((nextHourlyFundingTs(now) - now) / 1000))`，输出 `countdownStr = " / HH:MM:SS"`（带前缀分隔符，与 web 行情条同源） |
| `contexts/perps/src/headless/hooks/market-data/useFundingCountdown.ts:17-40` | 第二个倒计时 hook（接受显式 `nextFundingTime`），同样复用 `formatFundingCountdown` |
| `apps/mobile/src/screens/trade/order-book/TradeFundingStrip.tsx:19,22,35-38` | 交易页行情条消费 `countdownStr`，缺值兜底 `" / --:--:--"` |
| `apps/mobile/src/screens/chart/ChartFundingTab.tsx:50-51,61` | 图表页 `Next funding` 行；`countdownStr.slice(3)` 去掉 `" / "` 前缀，缺值兜底 `"--:--:--"` |

🔴 **这条链路上没有任何 `Intl` 调用**，也没有相对时间语义——它是**定宽跑表**。`Intl.RelativeTimeFormat` 的输出（`5 minutes ago` / `in 3 hours`）与之不同型；`Intl.DurationFormat` 的输出（`1 hr, 46 min and 40 sec`）也不同型（§6.3）。

### 3.3 时间戳展示——🔴 仓内并存**两套口径**

| 口径 | 实现 | 消费点 |
|---|---|---|
| **locale 感知档** | `contexts/perps/src/application/format/datetime.ts:43-49` `formatTradeTimestamp(ms, locale?)`；传 locale 时走 `Intl.DateTimeFormat`（`:19-27` 的 `LOCALIZED_PARTS`，含 🔴 `calendar: "gregory"` 硬要求——th-TH 默认佛历会渲成 +543 年）；`:32-41` 按 `locale@timeZone` 缓存实例 | `screens/trade/positions/AccountOrderCard.tsx:118`、`screens/trade/positions/OrderCard.tsx:57`（均传 `i18n.locale`） |
| **固定档（不过 `Intl`）** | 同文件 `:46-48` 的 `DD/MM/YYYY - HH:MM:SS` 手拼分支（不传 locale 时）；以及 `contexts/portfolio/src/application/portfolioActivityFormat.ts:15-24` 的 `formatTimestamp(ms)`（独立实现，同一输出形态，纯 `getDate()/getMonth()/…` + `padStart`） | `screens/history/ChaseTab.tsx:49`（`formatTradeTimestamp(row.createdAt)`，**不传 locale**）；portfolio 活动/历史全线：`accountActivityPresentation.ts:156,178,197`、`projectPortfolioTradingActivity.ts:89`、`usePortfolioActivity.ts:178,188,201`、`usePortfolioTwapActivity.ts:60` → 渲染在 `screens/history/historyCards.tsx:178,221,256,294,312,361,423`（`HistoryScreen.tsx:110,115` 装配） |

即：**交易页挂单卡跟随 App locale，历史页全部不跟随**。两处的差异不是本票引入的，但任何「换日期库」的迁移成本都要按两套口径算。

### 3.4 其它 `Intl` 消费点

| 位置 | 用法 |
|---|---|
| `apps/mobile/src/platform/i18n/localeStore.ts:18` | `resolvePreferredLocale(Intl.DateTimeFormat().resolvedOptions().locale)` ← **系统 locale 的唯一来源**（本仓**未装** `expo-localization`，`grep` 在 `apps/mobile` 命中 0 处） |
| `apps/mobile/src/platform/i18n/resolveLocale.ts:23-35` | 把系统标签规约到 17 个受支持 locale；`zh` 按 `hant/tw/hk/mo` 分繁简；其余走 `LANGUAGE_FALLBACKS`（含 `tl → fil-PH`） |
| `apps/mobile/src/screens/prediction/predictionFormat.ts:33-55` | `formatEndDate`：`Intl.DateTimeFormat(locale, { calendar:"gregory", month:"short", day:"numeric" })`，按 `locale@timeZone` 缓存（`:36`）。消费：`detail/DetailStatStrip.tsx:30`、`browse/PredictionCard.tsx:55`、`browse/FeaturedBanner.tsx:70` |
| `apps/mobile/src/screens/prediction/detail/DetailStatStrip.tsx:34` | `view.commentCount.toLocaleString(locale)`（`Number#toLocaleString` → Hermes 原生 `NumberFormat`） |
| `apps/mobile/src/screens/earn/VaultDetailScreen.tsx:61` | `new Intl.DateTimeFormat(locale, { dateStyle: "medium" })`（**未加 `calendar:"gregory"`** ⇒ th-TH 下与上面两处不同历法；本票不改，报告） |
| `apps/mobile/src/screens/chart/FundingRateChart.tsx:106-112,188-194` | 轻图两端时间标签走 `i18n.date(ms, timeFormat)`（ADR-0120 已答的那条腿） |
| `contexts/outcome/src/domain/metadata/outcomeTimestamp.ts:1-23,62-73` | 四个**模块级常量** formatter：本地 `Mon D` / `h:mm`，UTC `Mon D, YYYY` / `HH:mm`（`hourCycle:"h23"` + `timeZone:"UTC"`）。locale 写死 `"en-US"` |
| `contexts/prediction/src/domain/value-objects/seriesWindows.ts:120-147` | 🔴 **真正的时区算术**：`Intl.DateTimeFormat("en-US", { timeZone: ET_TIME_ZONE, …, hourCycle:"h23" }).formatToParts(ms)` 反解出 ET 挂钟字段。这是「`Intl` 能做时区换算」在本仓的既有实证（`contexts/prediction/src/index.ts:357,366` 经 `.` 门导出） |

### 3.5 手写的 duration / 倒计时拼接（全仓清单）

| 位置 | 形态 |
|---|---|
| `contexts/perps/src/application/format/formatFundingCountdown.ts:6-13` | `HH:MM:SS` |
| `apps/mobile/src/screens/account/useResendCountdown.ts:8-30` | 60 秒重发冷却，输出**裸秒数**（`secondsLeft`），文案在调用方 |
| `apps/mobile/src/screens/trade/spot/SpotOrderConfirmSheet.tsx:64` | TWAP 运行时长：`value={\`${vars.minutes}\`}` + `sub={t\`minutes\`}`（单位词走 Lingui catalog，不走 `Intl`） |
| `packages/widgets/src/order-book/components/RecentTradesList.tsx:16,106` | 🔵 **web 壳**的手写 `formatTime(ms)`（`toTimeString().slice(0,8)` 型）——不在 mobile 路径上，列出仅为完整性 |

### 3.6 与 web 壳的分叉（存量事实）

| 事实 | 位置 |
|---|---|
| web 已装 `date-fns@^4.1.0`，mobile 没装 | `apps/web/package.json:114`、`packages/uikit/package.json:78` |
| web 的同名图表用 **date-fns `format`**，mobile 的用 **`i18n.date`** | `apps/web/src/pages/trade/chart/FundingRateChart.tsx:4,86` vs `apps/mobile/src/screens/chart/FundingRateChart.tsx:106-112` |
| web 维护一张 17 → date-fns locale 映射表，并因 **date-fns 4 无 `fil`** 显式回退 `enUS` | `apps/web/src/platform/i18n/dateFnsLocale.ts:1-40`（`:27-28` 注释写明） |
| `packages/uikit` 的 date-picker 依赖 date-fns（`format`/`setMonth`/`setYear`/`startOfMonth` + `Locale` 类型） | `packages/uikit/src/ui/date-picker.tsx:6,192` |
| `dayjs` 写在 web 的 `dependencies` 但**全仓零 import** | `apps/web/package.json:115` |

---

## 4. Hermes 的 `Intl` 实测矩阵（本轮采集）

### 4.1 RN 0.86.3 到底带几个 Hermes、开没开 Intl

| 事实 | 证据 |
|---|---|
| RN 0.86.3 默认用 **Hermes V1**（`hermes-v250829098.0.17`），legacy Hermes（`hermes-v0.17.0`）留作 `RCT_HERMES_V1_ENABLED=0` 的退路 | `node_modules/react-native/scripts/react_native_pods.rb:98-101`（注释原文「Enable Hermes V1 by default」）；`node_modules/react-native/sdks/.hermesv1version` = `hermes-v250829098.0.17`；`node_modules/react-native/sdks/.hermesversion` = `hermes-v0.17.0` |
| **iOS 构建开 Intl** | `node_modules/react-native/sdks/hermes-engine/utils/build-apple-framework.sh:103` 与 `utils/build-hermes-xcode.sh:79`：`-DHERMES_ENABLE_INTL:BOOLEAN=true` |
| **Android 构建开 Intl，且是无条件的** | `node_modules/react-native/ReactAndroid/hermes-engine/build.gradle.kts:356-358`，注释原文：「We intentionally build Hermes with Intl support only. This is to simplify the build setup and to avoid overcomplicating the build-type matrix.」+ `"-DHERMES_ENABLE_INTL=True"`（在 V1/legacy 分支**之外**的公共 args 块里）；`:420` 把 `lib/Platform/Intl/java` 挂进 `java.srcDirs` |
| ⚠️ 社区流传的「Android 的 Hermes 是省体积的非 Intl 变体，要自己换 artifact」在 0.86.3 上**已不成立**——`build.gradle.kts` 里不再有 intl / non-intl 双 variant | 同上（`grep -i intl` 全文件仅命中上述三处） |
| 🔵 RN 官方 docs 的 JS 环境页**完全不提 `Intl`** | <https://reactnative.dev/docs/javascript-environment>（Polyfills 清单里无 Intl 条目）⇒ 这条问题官方文档给不出答案，只能读引擎源码与构建脚本 |

### 4.2 API 覆盖面

**实测 A（可执行，legacy Hermes 0.17.0）**：从 Maven 拉官方产物 `hermes-ios-0.17.0-hermes-ios-debug.tar.gz`，用其 `destroot/bin/hermes`（自报 `Hermes release version: 0.17.0`，HBC 96）跑探针：

```
typeof Intl                       => object
Object.getOwnPropertyNames(Intl)  => Collator,DateTimeFormat,NumberFormat,getCanonicalLocales
Intl.RelativeTimeFormat           => undefined
Intl.PluralRules                  => undefined
Intl.Locale                       => undefined
Intl.DurationFormat               => undefined
Intl.ListFormat / Segmenter / DisplayNames / supportedValuesOf => undefined
typeof Temporal                   => undefined
new Intl.DateTimeFormat("zh-CN",{…,calendar:"gregory"}).format(…)      => 2025/08/17 23:15:26
new Intl.DateTimeFormat("th-TH",{year,month,day}).format(…)            => 17/08/2568   ← 佛历，印证 datetime.ts:16-17 的注释
new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",…}) → 11:15（同一 UTC 时刻，本地 23:15）
formatToParts(…)                  => [month:8, literal:/, day:17, literal:/, year:2025]
Number#toLocaleString("en-US")    => 1,234,567.891
```

**实测 B（Hermes V1 = 默认引擎）**：V1 的 iOS 产物**不含可执行 VM**（`destroot/bin/` 只有 `hermesc` / `hermes-lit`），故改用 `hermesvm.xcframework/ios-arm64/hermesvm.framework/hermesvm`（5,066,176 B）的字符串表：

| 探针字符串 | 出现次数 |
|---|---|
| `Intl` / `Intl.Collator` / `Intl.DateTimeFormat` / `Intl.NumberFormat` / `getCanonicalLocales` / `supportedLocalesOf` / `formatToParts` / `resolvedOptions` | **在场**（内部符号形如 `intlDateTimeFormatPrototypeFormatToParts`、`intlDatePrototypeToLocaleString`） |
| `RelativeTimeFormat` / `PluralRules` / `DurationFormat` / `ListFormat` / `Segmenter` / `DisplayNames` / `supportedValuesOf` / `Temporal` | **0 次** |

**源码侧交叉验证**：

- iOS/macOS 走 `lib/Platform/Intl/PlatformIntlApple.mm` —— 实现 `getCanonicalLocales`、`CollatorApple`、`DateTimeFormatApple`、`NumberFormatApple`；**无** RelativeTimeFormat / PluralRules / Locale / DurationFormat / ListFormat / Segmenter。
- Android 走 `lib/Platform/Intl/java/com/facebook/hermes/intl/` —— `Intl.java` 有 `public static List<String> getCanonicalLocales(List<String> locales)`；类清单只有 `Collator.java` / `DateTimeFormat.java` / `NumberFormat.java` 三个 API 本体 + locale 解析工具类，**无** PluralRules / RelativeTimeFormat / ListFormat / Segmenter。
- Android 的 `DateTimeFormat.java` 有 `formatToParts(double)`，`timeZone` 选项经 `normalizeTimeZone` 处理；实现按 `Build.VERSION.SDK_INT >= N` 在 `PlatformDateTimeFormatterICU` / `PlatformDateTimeFormatterAndroid` 之间切换。

⇒ **iOS 与 Android 两套独立实现，API 覆盖面同为四项**。判据③（双端对等）在「Hermes 原生 Intl」这件事上成立。

⚠️ **本轮未做的**：没有在真机/模拟器里对 Hermes V1 跑过 JS 探针，也没有对 Android 的 `Intl` 做过任何运行时实测（SIGLA-609 已记：本机 Android 零真机）。上面 B 组是**二进制符号证据**，不是运行时证据。

### 4.3 `getCanonicalLocales` 三方差分（native vs polyfill vs V8）

同一组输入，三个实现（Hermes 0.17.0 CLI / `@formatjs/intl-getcanonicallocales@3.2.10` polyfill / Node 的 V8 作参照）：

| 输入 | Hermes 原生 | FormatJS polyfill | V8（参照） |
|---|---|---|---|
| FormatJS 自己的 `shouldPolyfill()` 判据 | **`false`**（= 不需要 polyfill） | — | `false` |
| `"EN-us"` | `en-US` ✅ | 🔴 `EN-US`（**语言子标签未转小写**） | `en-US` |
| `"ZH-hans-cn"` | `zh-Hans-CN` ✅ | 🔴 `ZH-Hans-CN` | `zh-Hans-CN` |
| `"iw"`（希伯来语旧码） | 🟠 `iw`（不做别名映射） | `he` ✅ | `he` |
| `"in-ID"` | 🟠 `in-ID` | `id-ID` ✅ | `id-ID` |
| `"cmn"` / `"aam"` | 🟠 `cmn` / `aam` | `zh` / `aas` ✅ | `zh` / `aas` |
| `"und-x-private"` | `und-x-private` | `und-x-private` | `und-x-private` |
| `["EN-us","en-US"]` | `["en-US"]`（归一后去重） | 🔴 `["EN-US","en-US"]` | `["en-US"]` |
| 非法标签 `"!!"` | 抛 `RangeError` | 抛 `RangeError` | 抛 `RangeError` |
| **本仓 17 个受支持 locale 全量** | 逐个原样返回，与 polyfill、V8 **三方完全一致** | 同 | 同 |

两条要点：

1. **两个实现各有偏差，不是「polyfill ⊇ native」**。Hermes 缺 CLDR legacy 别名映射；polyfill 缺语言子标签的大小写归一（`EN-us` → `EN-US`）——后者是 ECMA-402 canonical form 的硬要求，polyfill 现状**反而更不合规**。
2. **FormatJS 自己的 `shouldPolyfill()` 在 Hermes 上返回 `false`**：它只查三件事——`Intl` 不存在 / 无 `getCanonicalLocales` / `Intl.getCanonicalLocales("und-x-private")[0] === "x-private"`（V8 旧 bug）。Hermes 三条全过。本仓用的是 `polyfill-force`（无条件覆盖），所以这个判据今天**根本没被执行**。

---

## 5. 🔴 主线：`@formatjs/intl-getcanonicallocales` 的删除可行性

### 5.1 474.5 KiB 的构成（本仓 `expo export` 实测）

**采集口径**（与 SIGLA-609 同一套，见 `perf-baseline-FINDINGS.md` §4.1）：

```sh
cd apps/mobile
EXPO_ATLAS=1 npx expo export --platform ios --output-dir <scratchpad>/dist-ios
# 产物：dist-ios/_expo/static/js/ios/index-*.hbc  +  apps/mobile/.expo/atlas.jsonl（73 MiB，不得进仓）
```

本轮实测（2026-09-11，基线 commit `9057d292c`——该 commit 与其父 `ebf55cdfc` 均为纯文档提交，不影响 bundle；🔴 工作区有未提交改动，见 §10）：Metro options 为 `dev:false, minify:true, unstable_transformProfile:"hermes-stable", bytecode:"1", reactCompiler:"true"`；**iOS Hermes 字节码 19,993,912 B（19.07 MiB）/ 6,738 模块 / transformed 合计 28.82 MiB**（SIGLA-609 的 iOS 数字是 19,995,136 B / 6,732 / 28.70 MiB，差异见 §10）。

`@formatjs/*` 全族 **24 个模块 / 795,789 B（777.1 KiB）**，占 transformed 总量 **2.6%**：

| 模块 | transformed 字节 | KiB |
|---|---|---|
| `@formatjs/intl-getcanonicallocales/polyfill-force.js` | **243,703** | **238.0** |
| `@formatjs/intl-getcanonicallocales/index.js` | **242,202** | **236.5** |
| `@formatjs/intl-locale/polyfill-force.js` | 113,956 | 111.3 |
| `@formatjs/intl-localematcher/index.js` | 78,746 | 76.9 |
| `@formatjs/intl-pluralrules/polyfill-force.js` | 43,985 | 43.0 |
| `@formatjs/intl-supportedvaluesof/index.js` | 22,170 | 21.7 |
| `@formatjs/bigdecimal/index.js` | 16,937 | 16.5 |
| `@formatjs/fast-memoize/index.js` | 2,714 | 2.7 |
| `intl-pluralrules/locale-data/*.js` × 16 | 31,376 合计 | 30.6 |

⇒ **`intl-getcanonicallocales` 两模块合计 485,905 B = 474.5 KiB**，与 SIGLA-609 报的「474.5 KiB / 2 模块」**逐字吻合**。

### 5.2 模块图：谁 import 谁（atlas 的 `importedBy` 边，实测）

```
apps/mobile/src/bootstrap.ts
 ├─ @formatjs/intl-getcanonicallocales/polyfill-force.js   [238.0 KiB]  importedBy = {bootstrap.ts} 仅此一处，imports = ∅
 ├─ @formatjs/intl-locale/polyfill-force.js                [111.3 KiB]
 │   ├─ @formatjs/intl-supportedvaluesof/index.js          [ 21.7 KiB] → fast-memoize
 │   └─ @formatjs/intl-getcanonicallocales/index.js        [236.5 KiB]  importedBy = {intl-locale/polyfill-force.js} 仅此一处
 └─ @formatjs/intl-pluralrules/polyfill-force.js           [ 43.0 KiB]
     ├─ @formatjs/intl-localematcher/index.js              [ 76.9 KiB] → fast-memoize
     └─ @formatjs/bigdecimal/index.js                      [ 16.5 KiB]
```

源码侧对应（`node_modules/@formatjs/intl-locale/polyfill-force.js:2`，两个模块文件的第 2 行相同）：

```js
import { emitUnicodeLanguageId, emitUnicodeLocaleId, isStructurallyValidLanguageTag, isUnicodeLanguageSubtag,
         isUnicodeRegionSubtag, isUnicodeScriptSubtag, likelySubtags, parseUnicodeLanguageId, parseUnicodeLocaleId }
  from "@formatjs/intl-getcanonicallocales";
```

`pnpm --filter mobile why @formatjs/intl-getcanonicallocales` 实测：

```
@formatjs/intl-getcanonicallocales@3.2.10
├─┬ @formatjs/intl-locale@5.3.9
│ └── mobile@0.0.0 (dependencies)
└── mobile@0.0.0 (dependencies)
```

⇒ **既是直接依赖，也是 `@formatjs/intl-locale` 的传递依赖**（`intl-locale` 的 `package.json` 钉死 `"@formatjs/intl-getcanonicallocales": "3.2.10"`）。

### 5.3 三态结论

> 📌 **落地补记（SIGLA-655，2026-09-12）**：第一行「有条件可删」已执行——`bootstrap.ts` 的
> `intl-getcanonicallocales/polyfill-force.js` import 与 `apps/mobile/package.json` 的直接依赖均已摘除，
> 实装自此与 §5.4 的 Lingui 配方一致（两项）。缺的运行时实测已补：iOS 模拟器上 polyfill 之前
> `Object.getOwnPropertyNames(Intl)` = `getCanonicalLocales,Collator,DateTimeFormat,NumberFormat`，
> `getCanonicalLocales("und-x-private")[0] === "und-x-private"`；Android 侧仍未跑（证据面同 §4.2）。
> atlas 实测 2 模块 / 485,905 B → 1 模块 / 242,202 B，确定性 JS bundle（`--no-bytecode`）iOS
> −161,841 B / Android −161,449 B；`.hbc` 反而 +20~38 KB 且 run-to-run 抖动同量级，印证下方口径警告。
> ⇒ 本文档余下对 `bootstrap.ts` 行号、「三行 polyfill」「三项」「实装比配方多了一个」的描述，
> 均按**落地前**状态阅读。

| 目标 | 判定 | 条件与代价 |
|---|---|---|
| 删掉 `bootstrap.ts:28` 那一行 import（并从 `package.json:41` 摘掉直接依赖） | **有条件可删** | 条件 = Hermes 双端原生 `getCanonicalLocales` 可用（§4 三重证据已给，缺**运行时实测**这一环）。收益 = **-243,703 B / -238.0 KiB transformed，-1 模块**（占 transformed 总量 0.81%）。行为代价 = 失去 CLDR legacy 别名映射（`iw`/`in`/`cmn`/`aam`…）；行为收益 = 语言子标签大小写归一恢复合规（§4.3）。**本仓 17 个 locale 在三方实现下输出完全一致**，别名只在用户系统 locale 返回 legacy 码时才被触及 |
| 把整个 `@formatjs/intl-getcanonicallocales` 从 bundle 里净删 | **删不掉** | 它的 `index.js`（236.5 KiB）是 `@formatjs/intl-locale/polyfill-force.js` 的静态 import。要删它必须先删 `intl-locale` polyfill，而 `intl-localematcher/index.js:3274,3275,3437,3446` 在 best-fit 匹配里跑 `new Intl.Locale(...).maximize()`，`intl-pluralrules` 又依赖 `intl-localematcher` ⇒ 删 `Intl.Locale` polyfill 会让 **`Intl.PluralRules` polyfill 在运行时炸**，而 Hermes 没有原生 PluralRules（Lingui 复数必需） |
| 用 `polyfill`（条件版）替代 `polyfill-force` 来省体积 | **省不到** | 两者都是静态 `import`，Metro 静态图无条件把模块打进 bundle；`polyfill.js`（215,432 B 源码）甚至比 `polyfill-force.js`（215,160 B）略大。条件版只改**运行时是否覆盖**，不改字节数 |
| ⬆️ 若只想砍最大的那块 | （事实，不作建议） | 真正的大头不在 `Intl`：SIGLA-609 实测 `viem`+`ox`+`@noble/curves`+`@scure/bip39`+`abitype` ≈ **22.1%**，是 `@formatjs/*` 全族（2.6%）的 8 倍 |

🔴 **口径警告**：以上全是 **transformed 源码字节数**（Metro 转换后、Hermes 编译前）。Hermes 编译不保持逐模块线性关系 ⇒ 「删掉 238 KiB 模块 = `.hbc` 小 238 KiB」**不成立**，只能作相对量级用。同一警告 SIGLA-609 已立。

### 5.4 副产物：Lingui 官方配方只列**两个** polyfill

Lingui 的 React Native 教程原文：

> "React Native's JS engine may not support all `Intl` features out of the box. As of 08/2024, we need to polyfill `Intl.Locale` using `@formatjs/intl-locale` and `Intl.PluralRules` using `@formatjs/intl-pluralrules`."
> "Please note that importing the `Intl` polyfills can significantly increase the amount of JS that needs to be `require`d by your app... Import polyfills from `/polyfill-force` to avoid slow initialization time on low-end devices."

该页**全文未提** `@formatjs/intl-getcanonicallocales`。`bootstrap.ts:18` 的注释写的是「按 Lingui RN 配方」，但实装比配方多了一个。

### 5.5 验证方法（交实现票，本轮未跑）

1. **运行时实测（补上缺的那环）**：在 `bootstrap.ts` 的三行 polyfill **之前**插一句临时探针 `console.log(Object.getOwnPropertyNames(Intl))`，iOS 模拟器 + Android 模拟器各跑一次（`run-mobile` skill），确认 `getCanonicalLocales` 在场且 `Intl.getCanonicalLocales("und-x-private")[0] !== "x-private"`。这是唯一能证伪 §4 的方法。
2. **包体积 A/B**（同一 commit、同一干净工作区、同一命令跑两次，只差一行）：
   ```sh
   cd apps/mobile
   EXPO_ATLAS=1 npx expo export --platform ios --platform android --output-dir <out-before>
   # 删掉 bootstrap.ts:28 那一行 + package.json 的直接依赖，pnpm i
   EXPO_ATLAS=1 npx expo export --platform ios --platform android --output-dir <out-after>
   # 比对：.hbc 字节数、atlas 模块总数（应 -1）、per-package 归因表里该包是否只剩 index.js
   ```
   验收断言：`atlas` 里 `intl-getcanonicallocales` 从 **2 模块 / 474.5 KiB** 变成 **1 模块 / 236.5 KiB**；`.hbc` 变小（幅度不预设）。
3. **回归闸**：`apps/mobile/src/platform/i18n/pluralRules.test.ts` 现有断言仍须绿（它静态读 `bootstrap.ts` 源码，删的是 `getcanonicallocales` 行、不是 `pluralrules` 行 ⇒ 不受影响，但要跑一次确认）。
4. **17 locale 冒烟**：切到 `th-TH`（佛历陷阱）、`zh-TW`、`fil-PH`（三方实现里最冷门的一个）各渲一次挂单卡 + 历史页。

---

## 6. `Intl` 的表达边界（每格附 URL）

| 能力 | 规范/浏览器状态 | Hermes（RN 0.86.3） | 本仓现状 |
|---|---|---|---|
| 日期/时间格式化 | ECMA-402 `Intl.DateTimeFormat`（MDN） | 🟢 双端原生 | `i18n.date` / `formatTradeTimestamp` / `formatEndDate` / `outcomeTimestamp` |
| 字段级拆解 `formatToParts` | MDN | 🟢 双端原生（Android `DateTimeFormat.java` 有实现） | `seriesWindows.ts:120-147` 的 ET 挂钟反解 |
| **时区换算** | `timeZone` 选项接受「any IANA time zone name…including `"UTC"`, `"America/New_York"`, and `"Etc/GMT+8"`, and offset identifiers」（MDN）；省略则取 runtime 时区 | 🟢 实测可用（`timeZone:"America/New_York"` 正确换算） | `outcomeTimestamp.ts:11-23`（UTC 档）、`seriesWindows.ts:120`（ET 档）。**不是缺口** |
| 历法 | `calendar` 选项 | 🟢 原生；⚠️ 默认历法随 locale（`th-TH` → 佛历 2568，实测） | `datetime.ts:19`、`predictionFormat.ts:41` 已硬写 `calendar:"gregory"`；`VaultDetailScreen.tsx:61` **没写** |
| 数字格式化 | `Intl.NumberFormat` | 🟢 双端原生 | `Number#toLocaleString`（`DetailStatStrip.tsx:34`）；金额走 BigNumber `toFormat`，不经 `Intl` |
| 复数选择 | `Intl.PluralRules` | 🔴 **无** | polyfill（`bootstrap.ts:30` + 16 份 locale-data） |
| locale 对象 | `Intl.Locale` | 🔴 **无** | polyfill（`bootstrap.ts:29`），且是 PluralRules polyfill 的运行时前提 |
| **相对时间** | `Intl.RelativeTimeFormat`；`format(value, unit)`，`unit ∈ year/quarter/month/week/day/hour/minute/second`；**不自动选单位**——「The `format()` method does not automatically select the unit」(MDN) | 🔴 **无** | mobile 零处；web 有一处（`commentFormat.ts:98-118`，且**「从两个时间戳算出该用哪个单位」那段是本仓自己写的**：`:53-57` 的 `elapsed < MINUTE_MS / HOUR_MS / DAY_MS` 阶梯） |
| **duration 格式化** | `Intl.DurationFormat` **Stage 4**（「This proposal reached Stage 4 at the 2024 December TC39 meeting」，proposal README；tc39.es 上的规范草案页头仍印 "Stage 3 Draft / February 26, 2025"）；MDN 标 **Baseline 2025 – Newly available**（2025-03 起） | 🔴 **无**（V1 二进制 0 命中） | 手写（`formatFundingCountdown.ts` 的 `HH:MM:SS`、TWAP 的 `${minutes} minutes`） |
| Temporal | **Stage 4**；已发 Firefox 139 / Chrome 144 / Node 26（proposal README） | 🔴 **无**（实测 `typeof Temporal === "undefined"`） | 无消费方 |
| `ListFormat` / `Segmenter` / `DisplayNames` / `supportedValuesOf` | ECMA-402 | 🔴 **无** | 无消费方（但见下：`DurationFormat` polyfill 需要 `ListFormat`） |

### 6.1 若要补相对时间，polyfill 的价钱（实测 npm 产物字节）

`@formatjs/intl-relativetimeformat@12.3.13`（2026-07-16 发布，依赖 `@formatjs/intl-localematcher`——本仓已在 bundle 内）：

| 项 | 字节 |
|---|---|
| `polyfill-force.js` | 15,742 |
| 16 份 `locale-data/*.js`（en/zh/ko/ja/ru/de/es/fr/it/tr/pt/fil/th/vi/ms/id） | 207,016 |
| 合计（源码口径，未过 Metro） | **222,758 B ≈ 217.5 KiB** |

⇒ **补相对时间的价钱 ≈ 省掉 `getcanonicallocales/polyfill-force` 的收益**（238.0 KiB，transformed 口径）——两者同一量级。

### 6.2 若要补 duration 格式化，polyfill 的价钱

`@formatjs/intl-durationformat@0.11.0`（2026-09-10 发布）：`polyfill-force.js` = 52,507 B，但它在运行时用 **`new Intl.ListFormat`**（+ `NumberFormat` / `PluralRules` / `getCanonicalLocales`）。Hermes 没有 `ListFormat` ⇒ 还要再叠一个 `@formatjs/intl-listformat` + 其 locale-data。**且它的输出形态是「1 hr, 46 min and 40 sec」，与 funding 跑表的 `00:12:34` 不同型**（§3.2）。

---

## 7. 候选库：`dayjs` / `date-fns` 过准入六判据

判据⑥ 用 **SIGLA-620 裁定的三态措辞**：矩阵无收录 ⇒ 由判据①②④独立举证 + 登记复核触发条件。
本仓矩阵 = `node_modules/expo/bundledNativeModules.json`（expo 57.0.21，**123 条**）——`dayjs` / `date-fns` / `luxon` / `moment` **均无收录**，`@formatjs/*` 三个 polyfill 也无收录（即现有 polyfill 本身就落在第③态）。

| # | 判据 | `dayjs` 1.11.23 | `date-fns` 4.4.0 |
|---|---|---|---|
| 1 | New Architecture（Fabric/TurboModule）官方支持 | 🟢 n/a — 纯 JS，零原生模块（npm `dependencies: none`） | 🟢 n/a — 同左 |
| 2 | Expo config plugin 可用或纯 JS | 🟢 纯 JS，不碰 prebuild | 🟢 纯 JS |
| 3 | iOS + Android 双端对等 | 🟢 无平台分支 | 🟢 无平台分支 |
| 4 | 近 12 个月有维护活动 | 🟢 latest **1.11.23 / 2026-08-17**（npm registry） | 🟢 latest **4.4.0 / 2026-05-29** |
| 5 | 可退出（替换成本能估出来） | 🟢 若只用于展示格式化，退出面 = 调用点数量 | 🟢 同左；但若用到 `Locale` 类型（web 已如此），退出面扩到类型层 |
| 6 | 不得成为升 Expo SDK 的单点阻塞（三态） | 🟠 **第③态**：矩阵无收录 ⇒ 由 ①②④ 独立举证（三条均 🟢），须登记复核触发条件 | 🟠 **第③态**：同左 |

### 7.1 包体积与 tree-shaking（这是真正的账）

🔴 **以下数字全部是「库发布产物的字节数」或「官方声明」，不是本仓 `expo export` 实测**——本仓没装这两个库，要实测必须先装（本票未装）。

| 事实 | 来源 |
|---|---|
| dayjs 官方首页：「Fast **2kB** alternative to Moment.js with the same modern API」 | day.js.org 首页 |
| dayjs 发布产物实测（`node_modules/dayjs@1.11.13`，min 未 gzip）：`dayjs.min.js` **7,160 B**；`plugin/relativeTime.js` **1,422 B**；`plugin/duration.js` **4,845 B**；`plugin/timezone.js` **2,190 B** | 本机 `wc -c` |
| dayjs 的 16 份语言包（en/zh-cn/zh-tw/ko/ja/ru/de/es/fr/it/tr/pt/th/vi/ms/id）合计 **20,899 B**；🔴 **无 `fil`**（只有 `tl-ph`） | 本机 `wc -c` + `ls node_modules/dayjs/locale` |
| 🔴 dayjs 的模块格式是 **CJS/UMD 单文件**（`main: "dayjs.min.js"`，**无** `module` / `exports` / `sideEffects` 字段） | npm registry |
| Expo tree shaking：「Enabled by default in SDK 54 and later」，但「Tree-shaking only runs in production bundles and **can only run on modules that use `import` and `export` syntax. Files that use `module.exports` and `require` will not be tree-shaken**」 | Expo 官方 docs |
| ⇒ dayjs 的「按需」靠的是**插件分文件 + 显式 import**，不是 tree shaking；这一点与打包器无关 | 上两行的直接推论 |
| date-fns 4.4.0：`type: "module"`、`sideEffects: false`、`exports` 逐函数（`"./add"`、`"./max"`…），包内 **1012 个文件**，unpackedSize **10,902,084 B** | npm registry + 本机 `ls \| wc -l` |
| date-fns README：「Pick what you need. Works with webpack, Browserify, or Rollup and also supports tree-shaking」「Built using pure functions and always returns a new date instance」 | date-fns README |
| ⇒ date-fns 是**模块级 DCE 友好**的形状（一函数一文件 + `sideEffects:false`），Expo SDK 54+ 默认开的 tree shaking 对它有效 | 上两行的直接推论 |
| date-fns 单语言 locale 目录的 ESM 源码量：`en-US` **34,421 B**、`zh-CN` **46,864 B**、`ru` **71,223 B**（整目录；实际只引用到的子模块如 `formatDistance` 会被 DCE 掉其余部分） | 本机 `find … \| xargs wc -c` |
| 🔴 date-fns **无 `fil` / `tl` locale** —— web 壳已因此显式回退 `enUS` | `apps/web/src/platform/i18n/dateFnsLocale.ts:27-28` |
| 🔵 **本轮实测到的一个 tree-shaking 反例**：`@formatjs/intl-getcanonicallocales/index.js` 只被用到 9 个具名导出，但 atlas 里它仍是完整的 **236.5 KiB 一个模块**——因为整个包被上游打成**单文件模块**，模块级 DCE 没有更细的粒度可切。这正是「date-fns 一函数一文件」与「dayjs/formatjs 单文件」的分野所在 | §5.1 的 atlas 数据 |

### 7.2 能力对位（对本仓已知消费面）

| 消费面 | 纯 `Intl` 能否表达 | dayjs | date-fns |
|---|---|---|---|
| funding `HH:MM:SS` 跑表 | 🟢 今天就在跑（手写 13 行，无 `Intl`） | `duration` 插件 + 自己拼（`humanize()` 形态不同型） | 无直接对应，仍需自拼 |
| 历史/挂单绝对时间戳 | 🟢 `Intl.DateTimeFormat`（本仓已用，且带 `calendar:"gregory"` 防佛历） | `format()` + locale 文件 | `format()` + locale 对象（**无 fil**） |
| 相对时间（今天 mobile 无消费方） | 🔴 Hermes 无 `RelativeTimeFormat`；补 polyfill ≈ 217.5 KiB（§6.1） | `relativeTime` 插件 1,422 B + 语言包（含在 20,899 B 内） | `formatDistance` + 该 locale 的 `formatDistance` 子模块 |
| 时区换算 | 🟢 `timeZone` 选项（本仓 `seriesWindows.ts` 已用） | `timezone` 插件——🔴 **它自己就是 `Intl.DateTimeFormat` 的包装**：源码里 `new Intl.DateTimeFormat('en-US', {hour12:false, timeZone, …})` + `dtf.formatToParts(date)` + `Intl.DateTimeFormat().resolvedOptions().timeZone` ⇒ **不能替代 `Intl`，只是换个 API 形状** | `date-fns/tz`（v4 的时区支持）同样建立在宿主 `Intl` 之上 |

### 7.3 已知的 Hermes 摩擦

- `date-fns` #1272「Formatting dates does not work with the hermes runtime」：2019-07-31 开、**已关闭**，问题是 `format('12-20-1988', …)` 在 Hermes 上抛 invalid time（Hermes 早期 `Date` 解析宽容度差异），影响 date-fns v1/v2 时代。**当前版本未见等价 open issue**（本轮只查到这一条历史 issue，未做穷举）。
- `dayjs`：本轮未查到 Hermes 相关的 open issue（同样未穷举）。
- 🔵 **一条与两个库都无关、但与本仓相关的上游事实**：FormatJS #4463（Lingui 文档亲自链的那条）记录 polyfill 在低端机上初始化慢——这是本仓用 `polyfill-force` 而非条件版的原因，与包体积无关。

---

## 8. 悬而未决 / 需要 grilling 拍板

1. 🔴 **删 `bootstrap.ts:28` 之前要不要先补一次运行时实测？** §4 是「引擎二进制 + 引擎源码 + 构建开关」三重证据，但**没有一次真机/模拟器的 `Object.getOwnPropertyNames(Intl)`**。Android 侧连模拟器实测都没有（SIGLA-609 已记：本机零 Android 真机）。
2. 🔴 **CLDR legacy 别名映射丢了算不算回归？** 删掉 polyfill 后 `iw`/`in`/`cmn` 不再被规范化。本仓 locale 只从 `Intl.DateTimeFormat().resolvedOptions().locale`（Hermes 自己产出）与 `@sigla/i18n-locales` registry 两处来，两者都不会产 legacy 码——但这是**推理**，不是实测；iOS/Android 在用户把系统语言设成希伯来语/印尼语时到底回什么标签，未验。
3. 🟠 **polyfill 的大小写不合规（`EN-us` → `EN-US`）今天有没有在咬人？** 它会经 `intl-localematcher` 影响 PluralRules 的 locale 解析。本轮未在真机复现过任何症状，也未查 FormatJS 是否已在更新版本修掉。
4. 🟠 **两套时间戳口径（§3.3）要不要统一？** 交易页挂单卡跟随 locale、历史页全部不跟随。超出本票范围，但任何「换库」都要按两套算迁移成本。
5. 🟠 **`VaultDetailScreen.tsx:61` 缺 `calendar:"gregory"`** —— 同一个佛历陷阱，另两处已防。存量瑕疵，报给大佬定。
6. 🟠 **`dayjs` 是 web 的死依赖（§1 第 9 条）** —— 报告，不动手。
7. 🟠 **判据⑥ 第③态的登记义务**：本票若引任何日期库，要照 SIGLA-620 的三态在总 ADR 的登记表里写「态③ + ①②④ 独立举证 + 复核触发条件」。**顺带**：现有三个 `@formatjs/*` polyfill 今天也在第③态且**无登记**，属 SIGLA-620 §附带产出 2 点的「存量回溯审计」范围。
8. 🟡 **相对时间这个能力面到底要不要**：mobile 今天零消费方；web 有一处（评论列表）。若 prediction 评论屏将来上 mobile，账就是 §6.1 的 217.5 KiB（或换 dayjs `relativeTime` 的 ~22 KiB 量级）——**这是本份唯一一处两个候选库有明显数量级优势的地方**。

---

## 9. 引证清单

**引擎 / 平台（本仓 `node_modules` 与官方产物，实测）**

1. RN 默认 Hermes V1：`node_modules/react-native/scripts/react_native_pods.rb:98-101`；`sdks/.hermesv1version` / `sdks/.hermesversion`
2. iOS Hermes 开 Intl：`node_modules/react-native/sdks/hermes-engine/utils/build-apple-framework.sh:103`、`utils/build-hermes-xcode.sh:79`
3. Android Hermes 开 Intl（无条件）：`node_modules/react-native/ReactAndroid/hermes-engine/build.gradle.kts:356-358,420`
4. Hermes 官方产物（Maven Central）：<https://repo1.maven.org/maven2/com/facebook/hermes/hermes-ios/0.17.0/hermes-ios-0.17.0-hermes-ios-debug.tar.gz> · <https://repo1.maven.org/maven2/com/facebook/hermes/hermes-ios/250829098.0.17/hermes-ios-250829098.0.17-hermes-ios-release.tar.gz>（sha256 `2967ee51b41bd433b3027dda875e96194354e2b4d715f9f186fd0c04ccef309d`）
5. Hermes Intl 源码目录：<https://github.com/facebook/hermes/tree/hermes-v0.17.0/lib/Platform/Intl>
6. Apple 侧实现：<https://github.com/facebook/hermes/blob/main/lib/Platform/Intl/PlatformIntlApple.mm>
7. Android 侧 `getCanonicalLocales`：<https://github.com/facebook/hermes/blob/hermes-v0.17.0/lib/Platform/Intl/java/com/facebook/hermes/intl/Intl.java>
8. Android 侧 `DateTimeFormat`（`formatToParts` / `timeZone` / API-24 分支）：<https://github.com/facebook/hermes/blob/hermes-v0.17.0/lib/Platform/Intl/java/com/facebook/hermes/intl/DateTimeFormat.java>
9. RN JS 环境页（**不提 Intl**）：<https://reactnative.dev/docs/javascript-environment>

**规范 / 标准**

10. `Intl.RelativeTimeFormat.prototype.format`（不自动选单位）：<https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/RelativeTimeFormat/format>
11. `Intl.DateTimeFormat()` 的 `timeZone` 选项：<https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat/DateTimeFormat>
12. `Intl.DurationFormat`（Baseline 2025 – Newly available）：<https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DurationFormat> · 提案 Stage 4：<https://github.com/tc39/proposal-intl-duration-format> · 规范草案页：<https://tc39.es/proposal-intl-duration-format/>
13. Temporal（Stage 4；Firefox 139 / Chrome 144 / Node 26）：<https://github.com/tc39/proposal-temporal>

**库 / 工具官方文档**

14. Lingui React Native 教程（只列两个 polyfill + `polyfill-force` 理由）：<https://lingui.dev/tutorials/react-native> · 其链接的慢启动 issue：<https://github.com/formatjs/formatjs/issues/4463>
15. Expo tree shaking（SDK 54 默认开；CJS 不可 shake）：<https://docs.expo.dev/guides/tree-shaking/>
16. Expo 包体积分析（Atlas，SIGLA-609 已立的口径）：<https://docs.expo.dev/guides/analyzing-bundles/>
17. Expo Localization（本仓未装，列出仅为对照）：<https://docs.expo.dev/versions/latest/sdk/localization/>
18. day.js 首页「2kB」声明：<https://day.js.org/> · relativeTime 插件：<https://day.js.org/docs/en/plugin/relative-time> · timezone 插件：<https://day.js.org/docs/en/plugin/timezone> · timezone 插件源码（`new Intl.DateTimeFormat` / `formatToParts` / `resolvedOptions().timeZone`）：<https://github.com/iamkun/dayjs/blob/dev/src/plugin/timezone/index.js>
19. date-fns README（tree-shaking / pure functions / v4 时区）：<https://github.com/date-fns/date-fns/blob/main/README.md> · Hermes 历史 issue：<https://github.com/date-fns/date-fns/issues/1272>
20. npm registry（版本 / 发布时间 / 依赖 / `sideEffects` / `exports`，2026-09-11 查）：<https://registry.npmjs.org/dayjs> · <https://registry.npmjs.org/date-fns> · <https://registry.npmjs.org/@formatjs/intl-relativetimeformat> · <https://registry.npmjs.org/@formatjs/intl-durationformat>

**本仓内部**

21. 包体积口径与首测：`docs/spikes/mobile-rn-libs/perf-baseline-FINDINGS.md`（SIGLA-609）
22. 判据⑥ 三态措辞：SIGLA-620 的结论 comment（收口进 SIGLA-619 总 ADR）
23. 图表两轴定案（本票边界的来源）：`docs/adr/0120-mobile-chart-two-axes-handrolled-svg-and-webview-tradingview.md`（SIGLA-617）
24. locale registry 单一真相源：`packages/i18n-locales/src/index.ts:28-46`（17 个 locale）+ ADR-0094

---

## 10. 限制

1. **工作区不干净**：采集时 `git status` 有 `apps/mobile/package.json`（新增 `expo-atlas` devDep）与 `pnpm-lock.yaml` 两处未提交改动，基准 commit `9057d292c` 无法逐字复现本轮 `.hbc`。与 SIGLA-609 的同类限制同源。
2. **本轮 export 是 iOS 单平台**（SIGLA-609 是 ios+android 一次跑完）。iOS `.hbc` 19,993,912 B vs SIGLA-609 的 19,995,136 B（**+1,224 B**）、6,738 vs 6,732 模块（**+6**）——差异未逐条归因，但 `@formatjs/*` 的 474.5 KiB / 2 模块两轮**完全一致**，主线结论不受影响。
3. **`EXPO_ATLAS=1` 改变 Metro 序列化路径** ⇒ 本轮的 bundle 耗时不作性能基线（沿用 SIGLA-609 的同一条限制）。`.expo/atlas.jsonl`（本轮 73 MiB）含每模块原始与转换后源码，**未进仓**（`apps/mobile/.gitignore:2` 已忽略 `.expo/`）。
4. **Hermes V1 无可执行 CLI** ⇒ §4.2 的 V1 证据是**二进制字符串表**，不是运行时求值。legacy Hermes 0.17.0 的 CLI 实跑结果来自 **macOS 构建**（与 iOS 共用 `PlatformIntlApple.mm`，但不是同一二进制）。
5. **Android 侧零运行时实测**（连模拟器都没跑），全部结论来自源码与构建脚本。
6. **date-fns / dayjs 的体积数字不是本仓 `expo export` 实测**——两个库均未安装。要拿本仓数字必须先装，本票未装（§7.1 已逐行标注来源）。
7. **Hermes 的 `Intl` 行为差分只测了 `getCanonicalLocales` 与 `DateTimeFormat` 的少数几条**，`Collator` / `NumberFormat` 的 ICU 版本差异未测。
