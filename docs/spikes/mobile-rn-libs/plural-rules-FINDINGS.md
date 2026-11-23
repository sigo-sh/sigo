# 复数规则：539 KiB 的 `@formatjs` polyfill 栈能不能换成自带 CLDR 规则表 — SIGLA-671

**票**：[SIGLA-671]（从 wayfinder map SIGLA-606 毕业；前置 SIGLA-638 / SIGLA-644 / SIGLA-655 均 Done）
**日期**：2026-09-14
**基线 commit**：`f53820305`（纯文档提交，不影响 bundle）
**基线**：Expo SDK **57.0.21** / RN **0.86.3** / Hermes / React Compiler 已开 · Lingui **5.9.5** · `@formatjs/intl-pluralrules` **6.3.10**（npm latest **6.3.15**）
**判官**：CLDR **47 / 48**（`cldr-json` 实取）· Node **25.2.1** / ICU **77.1** / CLDR **47**（`process.versions`）· iPhone 17 simulator 上的 Hermes 运行时探针
**范围**：`apps/mobile` 的 `Intl.PluralRules` 来源、`@sigla/i18n-locales` 的规则表落点、两者的体积与正确性账。
**没做的事**：未动 `apps/web`（浏览器有原生 `Intl.PluralRules`）· 未动 SIGLA-627 的判据⑥ 登记 · Android 未测（队列裁决）。

> 本文是**事实 + 引证**；裁决落 [ADR-0127](../../adr/0127-mobile-plural-rules-self-hosted-cldr-table-replaces-formatjs-polyfill.md)。

---

## 1. 结论摘要

| # | 票面问题 | 事实 |
|---|---|---|
| 1 | **能不能换成自带的 CLDR 复数规则函数** | **能。** 17 个 locale 落 **17 条规则键**（16 个语言 + `pt-PT` 自成一条），Atlas 实测 **23 模块 / 552,086 B（539.1 KiB）→ 0**，换来 2 个新模块 / 16,641 B transformed（其中约六成是本仓风格的中文注释，去注释后源码 **6,866 B**）。见 §5 |
| 2 | **Lingui 的接口面** | **硬依赖全局，不可注入。** `plural()` 内部直接 `new Intl.PluralRules(...)`（`@lingui/core/dist/index.mjs:79,82`），`formats` 参数只喂 number/date 的**样式**，复数函数写死在 `getDefaultFormats` 里。⇒ 换实现只能是「往全局塞一个最小实现」，但这仍是**局部改动**（3 个文件），不是「只能继续 polyfill」。见 §3 |
| 3 | **正确性怎么保证** | 两道对拍闸，共 **62 例**：`packages/i18n-locales/src/pluralRules.test.ts` 拿 **Node 原生 ICU** 当判官，17 locale × cardinal/ordinal × **3,325 个样本**逐例相等 + 每个 locale 的类别集合与 `resolvedOptions().pluralCategories` 双向相等；`apps/mobile/src/platform/i18n/pluralRules.test.ts` 再与 `@formatjs` 对拍并跑通 Lingui 端到端。**外加 Hermes 上的运行时探针**（§7） |
| 4 | **判据⑥ 登记（SIGLA-627 正交）** | `@formatjs/intl-locale` 整包删除；`@formatjs/intl-pluralrules` 从 **dependency 降为 devDependency**（只当测试判官，不进 bundle）。**本票不动 627 的登记文本**，按票面要求留给它自己收 |
| 5 | 🔴 **顺带发现：现役实装本来就选错类别** | 两处**静默文案错误**，都不是本次改动引入的，而是本次改动顺手修掉的：① `@formatjs` 的 `GetOperands` 把小数点算进 `fv`，传给规则函数的串形如 `"1.0.5"` ⇒ **es / fil 的小数入参选错**（`es` 的 `1.5` 答 `one`）；② `bootstrap.ts` 只预置了 `locale-data/pt.js`，而 CLDR 的 `pt_PT` 与 `pt` 是**两条不同规则** ⇒ 欧洲葡语的 `0` 本该是 `other`，实装答 `one`。见 §4 |
| 6 | **今天有没有用户可见的影响** | **几乎没有**——仓内 Lingui 复数只有 mobile 的 `VaultTab.tsx:110`（`vault.ageDays`，整数）与 web 的 5 处 `<Plural>`（计数，整数），而两处 bug 一个只吃小数、一个只吃 `pt-PT` 的 `0`（金库不会 0 天）。⇒ 这是**潜伏**缺陷，不是线上事故。别拿它当「修了一个线上 bug」宣称 |

---

## 2. 现状盘点（`file:line`）

| 位置 | 事实 |
|---|---|
| `apps/mobile/src/bootstrap.ts:41-58`（改动前） | 18 行副作用 import：`intl-locale/polyfill-force.js` + `intl-pluralrules/polyfill-force.js` + 16 份 `locale-data/*.js` |
| `apps/mobile/package.json:42-43`（改动前） | `@formatjs/intl-locale` / `@formatjs/intl-pluralrules` 均为**运行时** dependency |
| `apps/mobile/src/platform/i18n/pluralRules.test.ts`（改动前） | ADR-0094 决策 4 的兜底闸：**静态读 `bootstrap.ts` 源码**数 locale-data import 是否覆盖 registry |
| `packages/i18n-locales/src/index.ts:28` | `LOCALES` —— 17 个受支持 locale 的唯一声明（ADR-0094） |
| `apps/mobile/src/screens/earn/VaultTab.tsx:110` | mobile 唯一的 Lingui 复数用法：`i18n._(plural(vault.ageDays, { one: "# day", other: "# days" }))` |
| `apps/web/src/pages/prediction/**` | web 侧 5 处 `<Plural>`（`PredictionNav` / `CommentsPanel` / `OrdersTab` / `HotTopicsRail` / `PredictionSearchResultsPage` / `GameRowSection`），全部 `one` + `other` |
| 全仓 | **`selectordinal` 零使用**（`grep` 命中 0） |

---

## 3. 🔴 Lingui 的接口面：硬依赖全局，但换实现仍是局部改动

`@lingui/core@5.9.5` 的 `dist/index.mjs`：

```js
function plural(locales, ordinal, value, { offset = 0, ...rules }) {
  const _locales = normalizeLocales(locales);
  const plurals = ordinal ? getMemoized(
    () => cacheKey("plural-ordinal", _locales),
    () => new Intl.PluralRules(_locales, { type: "ordinal" })      // :79
  ) : getMemoized(
    () => cacheKey("plural-cardinal", _locales),
    () => new Intl.PluralRules(_locales, { type: "cardinal" })     // :82
  );
  return rules[value] ?? rules[plurals.select(value - offset)] ?? rules.other;
}
```

三条事实：

1. **没有注入点。** `interpolate()` 里 `formatters = getDefaultFormats(locale, locales, formats)`（`index.mjs:161`），而 `getDefaultFormats` 返回的对象里 `plural` / `selectordinal` 两个键**写死**调上面这个 `plural()`；调用方能传的 `formats` 只进 `style()`，作用是 number/date 的**样式档**。`i18n._(id, values, { formats })` 同理。
2. **Lingui 只用两个成员**：构造器 + `select()`。不用 `selectRange` / `resolvedOptions` / `supportedLocalesOf`。
3. **locale 永远是数组且尾部有 `"en"`**：`normalizeLocales` = `[...out, defaultLocale]`，`defaultLocale = "en"`（`index.mjs:7-11`）⇒ 实现里那条「一个 locale 都认不出就抛」的分支，Lingui 走不到。

官方文档只说「要 polyfill `@formatjs/intl-pluralrules`」，**没有**提供可插拔口：<https://lingui.dev/tutorials/react-native>（原文：As of 08/2024, we need to polyfill `Intl.PluralRules` using `@formatjs/intl-pluralrules`）。

⇒ 票面第 2 问的答案是「硬依赖全局」，但**不等于**票面暂停条件里那句「只能继续 polyfill」：自己塞一个最小实现进全局同样满足接口面，且改动面是 3 个文件。

### 3.1 除 Lingui 外，bundle 里没有第二个消费方

对 **改动前** 的 `atlas.jsonl` 全量 6,921 个模块做 transformed 源码全文扫描：

| 符号 | 命中模块数 | 非 `@formatjs` 的命中 |
|---|---|---|
| `PluralRules` | 22 | `@lingui/core/dist/index.mjs` + `bootstrap.ts` / `i18n.ts` 的**注释** |
| `Intl.Locale` | 4 | 仅 `bootstrap.ts` 的注释 |
| `selectRange` | 1 | 无（`@formatjs` 自己） |

⇒ 删掉 `Intl.Locale` polyfill 安全；最小实现只提供构造器 + `select()` 也安全。运行时复验见 §7（`typeof Intl.Locale === "undefined"` 而 App 正常）。

---

## 4. 🔴 正确性：被替掉的那份实现本身是错的

### 4.1 `@formatjs` 的 `GetOperands` 把小数点算进了 `fv`

`node_modules/@formatjs/intl-pluralrules/index.js:793-831`（`polyfill-force.js:818-825` 同码）：

```js
} else {
    iv = s.slice(0, dp);
    fv = s.slice(dp, s.length);   // 🔴 应为 dp + 1：这里把 "." 也切进来了
    f = ToNumber(fv);             // ".5" → 0.5（CLDR 的 f 该是 5）
    v = fv.length;                // 2（CLDR 的 v 该是 1）
}
```

后果在 `PluralRuleSelect`（`index.js:942-944`）爆出来——它把操作数拼回字符串再喂给每个 locale 的规则函数：

```js
return PluralRules.localeData[locale].fn(
  NumberOfFractionDigits ? `${IntegerDigits}.${FractionDigits}` : String(IntegerDigits), …);
```

`1.5` ⇒ `IntegerDigits = 1`、`FractionDigits = 0.5` ⇒ 传进去的是 **`"1.0.5"`**。实测（拦截 `fn` 打印实参）：

```
CALLED WITH ["1.0.5",false,0]     → es.select(1.5) = "one"
FIL CALLED WITH ["0.0.4",false,0] → fil.select(0.4) = "one"
```

规则函数本身是对的（`parseFloat("1.0.5")` → `1` ⇒ `es` 的 `n = 1` 命中 `one`）。错的是喂进去的串。

**权威判据**：UTS #35 §Language Plural Rules 的操作数表写明 `v` = "the number of visible fraction digits in N, with trailing zeros"、`f` = "the visible fraction digits in N, with trailing zeros, expressed as an integer"（<https://www.unicode.org/reports/tr35/tr35-numbers.html#Language_Plural_Rules>）⇒ `1.5` 的 `v = 1`、`f = 5`。并且 CLDR 自己发布的样本集对 `es` 的 `other` 类明写 `@decimal 0.0~0.9, 1.1~1.6, …` ⇒ `1.5` 属 `other`，`@formatjs` 答 `one` 与 CLDR 数据直接矛盾。

**升版本修不掉**：npm 上的 latest **6.3.15** 同一行仍是 `fv = s.slice(dp, s.length)`（`https://unpkg.com/@formatjs/intl-pluralrules@6.3.15/index.js:1148` 实取）。

**波及范围**：只影响规则里读 `n` / `f` 的语言——本仓 17 个 locale 里是 **es / fil**（`tr` 的 `n = 1` 也读 `n`，但 `"1.0.5"` 解析出的 1 与真值 1.5 只在「值本身等于 1」时才分叉，`tr` 不受影响）。读 `i` / `v` 的语言（en/de/ru/it/pt…）因为 `parts[1]` 恰好取到第一段小数而侥幸对上。

### 4.2 `pt-PT` 回退到 `pt` 的规则

CLDR 把 **`pt`** 与 **`pt_PT`** 列为两条规则：

| 键 | `one` |
|---|---|
| `pt` | `i = 0..1` ⇒ `0` 是 `one` |
| `pt_PT`（European Portuguese） | `i = 1 and v = 0` ⇒ `0` 是 `other` |

出处：CLDR 47 的 language_plural_rules 图表 <https://www.unicode.org/cldr/charts/47/supplemental/language_plural_rules.html>（"Portuguese (pt)" 与 "European Portuguese (pt_PT)" 两行）。ICU 77 同向：`new Intl.PluralRules("pt-PT").resolvedOptions().locale === "pt-PT"`（**不是** `pt`），`select(0) === "other"`。`@formatjs` 也另发了一份 `locale-data/pt-PT.js`。

而改动前的 `bootstrap.ts` 只 import 了 `locale-data/pt.js` ⇒ `ResolveLocale("pt-PT")` 回退到 `pt` ⇒ 欧洲葡语按巴西葡语的规则选类别。

⚠️ **抄这条规则别只看 `cldr-json`**：`cldr-json` 的 `plurals.json` / `ordinals.json` 在 **47 与 48 两版**里都**不含任何带区域的键**（实测 `Object.keys(...).filter(k => k.includes("_"))` 为空数组），区域变体只在图表 / `plurals.xml` 里。本次就是先照 JSON 抄漏了，再被 ICU 对拍逮住。

### 4.3 操作数取自**格式化后**的数，且舍入按最短十进制

两条容易写错的语义，都已在实现里落成注释 + 测试：

1. **先按默认选项格式化再取操作数**（`minimumFractionDigits: 0` / `maximumFractionDigits: 3`）。`en` 的 `select(1.0000001)` 是 **`one`**（格式化成 `"1"` ⇒ `v = 0`），不是 `other`。ICU 实测同向。
2. **舍入基准是 double 的最短往返十进制，不是精确二进制展开**。`Number#toFixed(3)` 对 `1.0005` 给 `"1.000"`（因为 double 实际是 1.000499999999999989…），ICU 给 `"1.001"` ⇒ `ru` 会从 `other` 翻成 `one`。故实现在 `String(value)` 上做 halfExpand 字符串进位，**不用 `toFixed`**（`packages/i18n-locales/src/pluralRules.ts` 的 `roundFractionHalfExpand`）。这条是本轮对拍第一次跑就红出来的。

---

## 5. 体积：Atlas 口径前后实测

**采集口径**（SIGLA-609 / SIGLA-638 同一套）：

```sh
cd apps/mobile
EXPO_ATLAS=1 npx expo export --platform ios --output-dir <scratchpad>/atlas-{before,after}
# 产物：.../_expo/static/js/ios/index-*.hbc + apps/mobile/.expo/atlas.jsonl（73 MiB，不得进仓）
```

两次 export 的 Metro options 逐字相同：`{"dev":false,"minify":true,"type":"module","unstable_transformProfile":"hermes-stable","customTransformOptions":{"engine":"hermes","routerRoot":"app","bytecode":"1","reactCompiler":"true"},"platform":"ios"}`。

### 5.1 总账

| 指标 | before | after | Δ |
|---|---|---|---|
| 模块数 | 6,921 | 6,900 | **−21** |
| transformed 合计 | 30,950,204 B | 30,414,021 B | **−536,183 B（−523.6 KiB）** |
| iOS Hermes 字节码 `.hbc` | 20,596,644 B | 20,108,263 B | **−488,381 B（−477.0 KiB / −2.37%）** |

### 5.2 `@formatjs` 全族：23 模块 / 539.1 KiB → 0

| 模块 | before | after |
|---|---|---|
| `@formatjs/intl-getcanonicallocales/index.js` | 242,202 | 0 |
| `@formatjs/intl-locale/polyfill-force.js` | 113,956 | 0 |
| `@formatjs/intl-localematcher/index.js` | 78,746 | 0 |
| `@formatjs/intl-pluralrules/polyfill-force.js` | 43,985 | 0 |
| `@formatjs/intl-supportedvaluesof/index.js` | 22,170 | 0 |
| `@formatjs/bigdecimal/index.js` | 16,937 | 0 |
| `@formatjs/fast-memoize/index.js` | 2,714 | 0 |
| `intl-pluralrules/locale-data/*.js` × 16 | 31,376 合计 | 0 |
| **合计** | **552,086 B / 539.1 KiB / 占 transformed 1.78%** | **0** |

与票面「删完 SIGLA-655 之后仍剩约 539 KiB」逐字吻合。

### 5.3 新增的两个模块

| 模块 | transformed | 源码字节 | 去注释后 |
|---|---|---|---|
| `packages/i18n-locales/src/pluralRules.ts` | 13,300 B | 13,513 B / 305 行 | **5,670 B / 152 行** |
| `apps/mobile/src/platform/i18n/pluralRules.ts` | 3,341 B | 3,284 B / 68 行 | **1,196 B / 37 行** |
| `packages/i18n-locales/src/index.ts`（加了转出） | +558 B | | |
| `apps/mobile/src/bootstrap.ts`（删了 18 行 import） | −1,460 B | | |

⚠️ **两个口径别混**：Atlas 的 transformed **保留注释**（minify 发生在序列化阶段），而本仓风格是大段中文注释 ⇒ 13,300 B 里约六成是注释，进不了 `.hbc`。票面推算的「~2 KiB」量级对应的是**规则本体**；真正落地的 shipped 数字是 §5.1 那行 `.hbc` **−477.0 KiB**。

（三次 export 的口径说明：`before` / `after` 取自实现提交，`after` 一列已按 code-review 收尾后的代码重跑。中间那版与本版相差 232 B transformed / 705 B `.hbc`，两者都在 §5.4 的抖动量级之内。）

### 5.4 ⚠️ 两条口径噪声，别算进收益

1. **`.hbc` 有 run-to-run 抖动**。SIGLA-655 实测过同一份源码两次 export 的 `.hbc` 能差几十 KB。本次 −477.0 KiB 远高于该量级，但**别把这个数字当精确到字节**。
2. **`@noble/curves` 的路径迁移与本题无关**。`pnpm install` 之后它从 hoist 根挪进 `@scure/bip32/node_modules/`（16 个模块），逐模块字节数**完全相同**、净变化为 0；它出现在 diff 里是 `node-linker=hoisted` 的重新提升，不是本次改动的效果。

---

## 6. 实现形态（落地后）

```
packages/i18n-locales/src/pluralRules.ts        规则表（17 条规则键）+ 操作数推导 + resolvePluralRuleKey/selectPluralCategory
  ↑ 由 src/index.ts 从包根转出（ADR-0094 的单一语言清单，Record<PluralRuleKey,…> 由 tsc 强制穷尽）
apps/mobile/src/platform/i18n/pluralRules.ts    MinimalPluralRules（构造器 + select）+ installPluralRules()
  ↑ apps/mobile/src/bootstrap.ts 第一句调用，无条件覆盖 globalThis.Intl.PluralRules
```

三条形态上的取舍，都写在了代码注释里：

- **规则表落 `@sigla/i18n-locales` 而不是壳**：ADR-0094 硬约束，「加删语言只改一处」。`Record<PluralRuleKey, PluralRule>` 的键由 `Locale` 派生 ⇒ registry 加语言、表里不补，**tsc 直接报错**（旧实装那 16 行副作用 import 是 tsc 看不见的，只能靠单测数源码）。
- **全局 shim 落壳**：它是 Hermes 专属的补丁，web 侧浏览器自带原生实现，不该进零依赖的 registry 包。
- **只实现构造器 + `select()`**：§3.1 证明 bundle 内零第二消费方。将来真有人调 `resolvedOptions()`，拿到的是 `TypeError: not a function` 这种**当场响**的失败，而不是一份悄悄答错的假 polyfill。同理，认不出 locale 时抛 `RangeError`（与旧实装缺 locale-data 时同口径），不静默回退英语规则。

---

## 7. Hermes 运行时实测（iPhone 17 simulator，`agent-device` + CDP eval）

metro dev bundle reload 之后，在 App 自己的 Hermes runtime 里直接求值：

| 探针 | 结果 |
|---|---|
| `Object.getOwnPropertyNames(Intl)` | `["getCanonicalLocales","Collator","DateTimeFormat","NumberFormat","PluralRules"]` —— 四项原生 + 我们塞的那一项 |
| `Intl.PluralRules.name` | `"MinimalPluralRules"` |
| `typeof Intl.Locale` | **`"undefined"`** —— polyfill 已删且 App 正常，复验 §3.1 的「零第二消费方」 |
| `en-US` cardinal `[0,1,2]` | `["other","one","other"]` |
| `ru-RU` cardinal `[1,2,5,11,21]` / `1.5` | `["one","few","many","many","one"]` / `"other"` |
| `pt-PT` cardinal `[0,1,1000000]` | `["other","one","many"]` —— 旧实装这里答 `one`（§4.2） |
| `fil-PH` cardinal `[0.4,3,4]` | `["other","one","other"]` —— 旧实装 `0.4` 答 `one`（§4.1） |
| `es-LA` cardinal `[1,1.5,1000000]` | `["one","other","many"]` —— 旧实装 `1.5` 答 `one`（§4.1） |
| `en-US` ordinal `[1,2,3,4,11]` | `["one","two","few","other","other"]` |
| `zh-TW` cardinal `2` | `"other"` |
| `new Intl.PluralRules("he-IL")` | 抛 `RangeError`（设计如此） |
| `new Intl.PluralRules(["en-US","en"]).select(1)` | `"one"`（Lingui 实际传参形态） |

全部与 ICU 一致。

**UI 侧**：`sigla://earn` 的金库列表 Age 行——zh-CN 显示 `1,294 天` / `1,235 天`，切到 English 后显示 `1,294 days` / `1,235 days`（`VaultTab.tsx:110` 的 Lingui `plural`，`#` 由 Hermes 原生 `Intl.NumberFormat` 加千分位）。

**口径限制**：simulator 非真机；**Android 未测**（队列裁决不跑）；`one` 分支的 UI 侧没拿到（没有 1 天龄的金库），该分支由 §4 的单测与上表的 `select(1)` 覆盖。

⚠️ **本轮的环境噪声，与本题无关**：reload 期间 LogBox 反复弹 `SQLiteErrorException: Error code 5: database is locked`（`marketSelectorStorage.ts:37` / `expo-sqlite` 的 `finalizeAsync`）。那是 dev reload 期两个 JS runtime 抢同一个 kv-store DB 的老问题，降级到内存态；本次改动一行存储代码都没碰。

---

## 8. 对拍闸的形态（两份，共 62 例）

| 文件 | 判官 | 断言 |
|---|---|---|
| `packages/i18n-locales/src/pluralRules.test.ts` | **Node 原生 `Intl.PluralRules`**（ICU 77 / CLDR 47） | ① 先证判官是真的（small-icu 的 Node 会让所有 locale 退化成恒 `other`，那样对拍全是假绿）；② 17 locale × {cardinal, ordinal} × **3,325 样本**逐例相等（40 例）；③ 每个 locale 实际产出的类别集合 ↔ ICU 的 `pluralCategories` **双向相等**（少一类 = 规则漏写一支，多一类 = 写出了 CLDR 里没有的类别）；④ 非有限值、`maximumFractionDigits: 3` 边界、≥1e21、规则键解析各一条 |
| `apps/mobile/src/platform/i18n/pluralRules.test.ts` | **`@formatjs/intl-pluralrules`**（devDependency）+ 原生 ICU | ① `bootstrap.ts` 源码里 `installPluralRules()` 那一句在不在（**唯一保留的静态断言**：下面的行为断言全是本文件自己调出来的，证不了壳的接线；红绿双证过）；② `installPluralRules()` 之后 Lingui 端到端出正确的俄语三态；③ registry 每个 locale 都构造得出（**取代** ADR-0094 决策 4 那条「数 locale-data import」的闸）；④ 与 `@formatjs` 逐 locale × 210 样本对拍（22 例），**分歧处一律要求「我们 == ICU」**；⑤ 钉住 §4 那两处已知错 |

样本集覆盖每条规则真正分叉的地方：小整数、`% 10` / `% 100` 各余数、百万倍数（`es`/`fr`/`it`/`pt` 的 `many`）、一到四位小数（`v` / `f`）、舍入边界、负数。

⚠️ **两份都跑在 full-ICU 的 Node 上**，证的是「实现正确」，不是「RN 上能跑」——后者的证据在 §7，且**只有 iOS**。

⚠️ 对拍用的是 `@formatjs/intl-pluralrules` 的 `.` 门（`PluralRules` 类）而非 `polyfill-force`，并手动把 `globalThis.__FORMATJS_PLURALRULES_DATA__` 喂给它的 `__addLocaleData` ⇒ **不碰全局**，原生实现留着当裁判，三方互不干扰。

---

## 9. 超范围发现（报给大佬，本票不处理）

1. **`@formatjs` 的 `GetOperands` bug 值得报上游**：`fv = s.slice(dp, …)` 应为 `dp + 1`，6.3.15 仍在。本仓已不依赖它的运行时，但 `apps/web` 不受影响（浏览器原生）。
2. **`VaultTab` 的 Age 文案在切语言后不会立即重渲染**：实测切到 English 后该行仍是 `1,294 天`，导航一次才更新。`VaultTab.tsx:110` 走 `i18n._()` 而没有订阅 locale 变化（没用 `useLingui()`）⇒ 属 Lingui 用法问题，**与复数实现无关**，未修。
3. **改 `apps/mobile/package.json` 的依赖会带出无关的 lockfile churn**：本次 `pnpm install` 顺带把 commitlint 的 `@types/node` 从 22.20.1 重解析到 20.19.43、storybook 的 `esbuild` peer 从 0.28.1 到 0.27.7。实测「不动任何 manifest 时 `pnpm install --lockfile-only` 零 churn」⇒ 是 pnpm 在 manifest 变更时重算 peer 边的行为，不是本次有意为之。
