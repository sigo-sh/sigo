---
status: accepted
date: 2026-09-14
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# mobile 复数选择换自带 CLDR 规则表 + 最小 `Intl.PluralRules` 全局 shim，退役 `@formatjs` polyfill 栈

## Status

accepted（2026-09-14，[SIGLA-671](https://linear.app/forsigner/issue/SIGLA-671)）。

事实底座 = [`docs/spikes/mobile-rn-libs/plural-rules-FINDINGS.md`](../spikes/mobile-rn-libs/plural-rules-FINDINGS.md)。本题从 wayfinder map [SIGLA-606](https://linear.app/forsigner/issue/SIGLA-606) 毕业，[SIGLA-619](https://linear.app/forsigner/issue/SIGLA-619) 收口时判定它**超出该 map 的 destination**——这是 i18n 架构的地盘，不是第三方依赖准入。前置 [SIGLA-638](https://linear.app/forsigner/issue/SIGLA-638)（Hermes `Intl` 覆盖面实证）/ [SIGLA-644](https://linear.app/forsigner/issue/SIGLA-644) / [SIGLA-655](https://linear.app/forsigner/issue/SIGLA-655)（删 `intl-getcanonicallocales/polyfill-force`）均已 Done。

**扩展** [ADR-0094](./0094-locale-single-declarative-registry.md)：registry 的管辖面从「支持哪些 locale」扩到「每个 locale 的复数规则」，并**取代其决策 4 的第二条闸**（`pluralRules.test.ts` 原本静态读 `bootstrap.ts` 源码数 locale-data import——那些 import 已不存在）。
**澄清** [ADR-0012](./0012-i18n-lingui-and-per-context-catalog-ownership.md)：库选型 Lingui **不变**，本 ADR 只裁 Lingui 之下那一层 `Intl.PluralRules` 从哪来。
**不 supersede** 任何 ADR。与 [ADR-0126](./0126-mobile-third-party-dependency-admission-criteria-and-first-batch.md) 的交界见「后果」。

## 背景

Hermes（RN 0.86.3）的 `Intl` 恰好四项：`Collator` / `DateTimeFormat` / `NumberFormat` / `getCanonicalLocales`（SIGLA-638 引擎实证 + SIGLA-655 iOS 运行时探针 + 本轮再次复验）。**没有** `Intl.PluralRules`，而 Lingui 的复数选择直接 `new Intl.PluralRules(...)`（`@lingui/core/dist/index.mjs:79,82`）。

SIGLA-655 删掉 `@formatjs/intl-getcanonicallocales/polyfill-force`（238.0 KiB）之后，剩下的那条链仍在 bundle 里，Atlas 实测 **23 模块 / 552,086 B（539.1 KiB）**、占 transformed 总量 **1.78%**：

```
bootstrap.ts
 ├─ @formatjs/intl-locale/polyfill-force.js      [111.3 KiB]
 │   ├─ @formatjs/intl-supportedvaluesof         [ 21.7 KiB] → fast-memoize
 │   └─ @formatjs/intl-getcanonicallocales/index [236.5 KiB]
 ├─ @formatjs/intl-pluralrules/polyfill-force.js [ 43.0 KiB]
 │   ├─ @formatjs/intl-localematcher             [ 76.9 KiB] → fast-memoize
 │   └─ @formatjs/bigdecimal                     [ 16.5 KiB]
 └─ locale-data/*.js × 16                        [ 30.6 KiB]
```

而它买到的东西是**静态数据**：CLDR 的复数规则每语言一个判定函数，本仓只支持 17 个 locale。

### 两条在调研中才浮出来的事实，它们改变了这道题的性质

1. 🔴 **被替掉的实现本身是错的。** `@formatjs/intl-pluralrules` 的 `GetOperands` 把小数点算进了小数位串（`index.js:800` 的 `fv = s.slice(dp, …)` 应为 `dp + 1`），导致喂给规则函数的串形如 `"1.0.5"` ⇒ **`es` 的 `select(1.5)` 答 `one`**（CLDR 自己发布的样本集写明 `1.1~1.6` 属 `other`）、`fil` 的 `select(0.4)` 答 `one`。npm latest **6.3.15** 同一行未修。
2. 🔴 **`pt-PT` 在 CLDR 里不跟 `pt` 走。** `pt` 的 `one` 是 `i = 0..1`，`pt_PT` 的 `one` 是 `i = 1 and v = 0`。旧实装只预置了 `locale-data/pt.js` ⇒ 欧洲葡语的 `0` 被判成 `one`。

⇒ 这道题不是「花 539 KiB 买正确性」，而是「花 539 KiB 买了一份**会静默选错**的实现」。复数错是文案错，不崩、不报警。

（两处今天的用户可见影响都接近零：仓内 Lingui 复数只有 mobile `VaultTab.tsx:110` 与 web 5 处 `<Plural>`，全是整数计数。这是**潜伏**缺陷，不是线上事故。）

## 决策

### 1. CLDR 复数规则表自带，落 `@sigla/i18n-locales`

`packages/i18n-locales/src/pluralRules.ts` 持两张表（cardinal / ordinal），键是 **`PluralRuleKey = Language | LocaleWithOwnRules`**，由 `Locale` 字面量联合派生 ⇒ registry 加语言而表里不补，**tsc 直接报错**。每条规则上方的注释是 CLDR 规则原文，逐字抄自 `cldr-json` 的 `plurals.json` / `ordinals.json`。

落在这里而不是壳里，是 ADR-0094 的硬约束：「加删语言只改一处」。旧实装那 16 行 `locale-data` 副作用 import 恰是反例——tsc 看不见，只能靠单测数源码。

**`ordinal` 一并备齐**，尽管全仓 `selectordinal` 零使用：缺了就是日后静默走 `other`，而补全的代价是十几行。

### 2. 🔴 规则键不全是语言：`pt-PT` 自成一条

ADR-0094 决策 4 里那句「plural 规则按语言分，`zh` 一份盖 `zh-CN`/`zh-TW`」**只对了一半**。CLDR 的规则键里有区域变体，本仓当前命中一个：`pt-PT`。

解析顺序因此是**整条标签优先、再退语言子标签**（`pt-PT` → `pt-PT`；`pt-BR` → `pt`；`zh-Hans-CN` → `zh`）。

⚠️ 抄这条**别只看 `cldr-json`**：它的 `plurals.json` 在 47 / 48 两版里都不含任何带区域的键，区域变体只在官方图表与 `plurals.xml` 里。

### 3. 全局 shim 最小到只有构造器 + `select()`，落 `apps/mobile`

Lingui 不给注入点（`getDefaultFormats` 把 `plural` / `selectordinal` 写死），所以只能往全局塞。塞的是 `apps/mobile/src/platform/i18n/pluralRules.ts` 的 `MinimalPluralRules`，由 `bootstrap.ts` 第一句 `installPluralRules()` **无条件覆盖**（沿用被它替掉的 `polyfill-force` 语义，保证双端一致、不随引擎版本漂移）。

**不提供** `selectRange` / `resolvedOptions` / `supportedLocalesOf`：改动前的 iOS bundle 全量 6,921 个模块源码扫描证明，除 Lingui 外零消费方。将来真有人调，得到的是 `TypeError: not a function` 这种**当场响**的失败，而不是一份悄悄答错的假 polyfill。同理，一个 locale 都认不出时抛 `RangeError`，不静默回退英语规则。

shim 落壳、规则表落 registry：前者是 Hermes 专属补丁（web 侧浏览器自带原生实现），后者是语言清单的一部分。

### 4. 操作数按 `Intl.PluralRules` 的默认选项取，且舍入在最短十进制串上做

两条容易写错、且都被对拍逮到过的语义：

- **先格式化再取操作数**（`minimumFractionDigits: 0` / `maximumFractionDigits: 3`）：`en` 的 `select(1.0000001)` 是 `one`，不是 `other`。
- **舍入基准是 `String(value)` 的最短往返十进制，不是精确二进制展开**：`Number#toFixed(3)` 对 `1.0005` 给 `"1.000"`（double 实际是 1.000499999999999989…），ICU 给 `"1.001"` ⇒ `ru` 会从 `other` 翻成 `one`。故实现自己做 halfExpand 字符串进位，**禁止「顺手简化回 `toFixed`」**。

### 5. 正确性由对拍闸守，判官是 ICU 不是 `@formatjs`

两份测试（共 62 例）：

- `packages/i18n-locales/src/pluralRules.test.ts`：判官 = **Node 原生 `Intl.PluralRules`**（ICU 77 / CLDR 47）。17 locale × {cardinal, ordinal} × **3,325 样本**逐例相等；每个 locale 实际产出的类别集合与 ICU 的 `pluralCategories` **双向相等**；并先断言「判官本身是 full-ICU 的」（small-icu 会让所有 locale 退化成恒 `other`，那样对拍全是假绿）。
- `apps/mobile/src/platform/i18n/pluralRules.test.ts`：**取代** ADR-0094 决策 4 的静态源码闸。验 `installPluralRules()` 之后 Lingui 端到端出正确的俄语三态、registry 每个 locale 都构造得出、并与 `@formatjs`（现为 devDependency）逐样本对拍——**分歧处一律要求「我们 == ICU」**，并钉住上面两处已知错。⚠️ 行为断言全是本文件自己调 `installPluralRules()` 得出的，**证不了壳有没有把它接上**，故保留一条静态断言读 `bootstrap.ts` 源码看那一句调用在不在（红绿双证过：注释掉即红）。判官的 locale-data 清单**从 registry 派生**，不在测试里手写第二份语言清单。

⚠️ 两份都跑在 full-ICU 的 Node 上，证的是「实现正确」不是「RN 上能跑」。后者靠 FINDINGS §7 的 Hermes 运行时探针，且**只有 iOS**。

### 6. `@formatjs/intl-locale` 删除，`@formatjs/intl-pluralrules` 降为 devDependency

前者整包出局（它只是 `intl-pluralrules` 的运行时前提）。后者留着**只当测试判官**，不进 bundle——对拍要求「自写实现 vs `@formatjs` 的输出」，删干净就没有判官了。

## 后果

- **正向（体积）**：Atlas 实测 `@formatjs` 全族 **23 模块 / 552,086 B → 0**；bundle 总量 6,921 → 6,900 模块、transformed **−536,183 B（−523.6 KiB）**；iOS Hermes 字节码 **20,596,644 B → 20,108,263 B（−477.0 KiB / −2.37%）**。新增两个模块合计 16,641 B transformed，其中约六成是注释（进不了 `.hbc`），去注释源码 **6,866 B**。
- **正向（正确性）**：`es` / `fil` 的小数入参与 `pt-PT` 的全部取值自此与 ICU 一致；`Intl.Locale` / `Intl.getCanonicalLocales` 两项 polyfill 双双退场，`Intl` 的补丁面从「三项 polyfill」收敛成「一项自带最小实现」。
- **正向（闸的质量）**：ADR-0094 决策 4 那条闸从「数源码里有几行 import」升级成「每个 locale 真的构造得出并选对类别」。⚠️ 但**静态读源码这件事没有全废**：壳有没有把 shim 接上，行为断言证不了（它们自己调 `installPluralRules()`），那一条仍靠读 `bootstrap.ts` 源码。
- **代价（自持数据）**：CLDR 规则从此是**本仓的存量数据**，不再随 `@formatjs` 升版本更新。复数规则是极慢变量（CLDR 47 与 48 两版对本仓 16 种语言的规则**逐字相同**，实测），但**不是不变**。复核触发条件两条：① registry 加语言 ⇒ tsc 报错，照 CLDR 图表补规则（**不是**只看 `cldr-json`，见决策 2）；② 升 Node 大版本导致对拍判官的 ICU/CLDR 版本变化 ⇒ 若 `pluralRules.test.ts` 红，先判「是 CLDR 改了规则还是我们写错了」，前者按新 CLDR 更新表 + 在本 ADR 追记。
- **代价（非标准 polyfill）**：全局里那个 `Intl.PluralRules` 不是合规实现，缺三个成员。第三方库若在 RN 侧用到它们会**抛错**（不会静默）。引新依赖时若命中，选择是「补那个成员」而不是「把 `@formatjs` 请回来」。
- **代价（≥1e21 的行为是自定义的）**：该量级下 `i` 早已越过 `Number.MAX_SAFE_INTEGER`，本实现按整数处理，与 ICU / `@formatjs` 三方各不相同。复数计数不会走到那个量级；边界已在测试里钉死。
- **与 ADR-0126 判据⑥ 的交界**：`@formatjs/*` 三个包的第③态登记归 [SIGLA-627](https://linear.app/forsigner/issue/SIGLA-627)，与本题正交。本 ADR 只陈述事实——`intl-locale` 已不在依赖里、`intl-pluralrules` 已降为 devDependency ⇒ 那三条登记的对象在运行时侧不复存在。**登记文本本身不由本票改**。
- **不解决的**：`apps/web` 不受影响（浏览器有原生 `Intl.PluralRules`），web 侧 `<Plural>` 继续走引擎。**Android 未验**（本轮队列裁决不跑），证据面与 SIGLA-638 / 655 同型：iOS 有运行时实证、Android 靠「双端同一份 JS + 同一个 Hermes 缺口」推定。
