# platform/i18n — 复数与插值文案（ADR-0127）

实测账见 [`plural-rules-FINDINGS.md`](../../../../../docs/spikes/mobile-rn-libs/plural-rules-FINDINGS.md)。

- 🔒 **复数（Lingui `plural` / `<Plural>`）走本仓自带的 CLDR 规则表，`@formatjs` 已全族退役**（SIGLA-671，落 ADR-0127）：规则表在 `packages/i18n-locales/src/pluralRules.ts`（ADR-0094 的单一语言清单，`Record<PluralRuleKey, …>` 由 tsc 强制穷尽），全局 shim 在 `src/platform/i18n/pluralRules.ts`，由 `bootstrap.ts` 第一句 `installPluralRules()` 无条件覆盖。体积收益（Atlas 实测）见 [SIGLA-671](https://linear.app/forsigner/issue/SIGLA-671)。
  - 🔴 **加语言时规则表也要补**，tsc 会报错提醒；抄规则**看 CLDR 官方图表或 `plurals.xml`，别只看 `cldr-json` 的 `plurals.json`**——后者不含带区域的键，`pt-PT` 与 `pt` 在 CLDR 里是**两条不同规则**（旧实装正是在这里静默选错）。
  - 🔴 **shim 刻意只有构造器 + `select()`**：全量模块扫描证明除 Lingui 外零消费方（见 SIGLA-671）。第三方库若要 `resolvedOptions()` / `selectRange()`，正解是**补那个成员**，不是把 `@formatjs` 请回来。
  - ⚠️ **`@formatjs/intl-pluralrules` 还在 devDependencies**，身份是**对拍判官**（`src/platform/i18n/pluralRules.test.ts`），不进 bundle——别顺手当「死依赖」删掉。
  - ⚠️ 操作数按 `Intl.PluralRules` 默认选项取，舍入在最短十进制串上做 halfExpand。**别「顺手简化回 `Number#toFixed`」**：`1.0005` 两者结论不同，`ru` 会从 `other` 翻成 `one`。

## 文案写法

- 带插值的 label 走 `i18n._(msg({ message: \`… ${ph({ key: v })}\` }))` 具名占位（`ph` 从 `@lingui/core/macro` 导入；裸对象 `${{ key: v }}` 编译结果相同但会被 `lingui-ph-placeholder/prefer-ph` 拦下并 autofix），**别写 t`` 的 tagged template 插值**（React Compiler 对它 bailout，`react-doctor` 报 error；占位键必须是 identifier，见 ADR-0136 落地补记 6）；**带复数的文案走 `<Plural>`（`@lingui/react/macro`），🔴 别写 `i18n._(plural(…))`**——后者被 macro 展开成 `i18n._(_i18n._(descriptor))`，经全局 `i18n` 单例翻一遍再翻第二遍，单测里没激活 locale 直接抛（见 ADR-0136「落地补记（精度提示补位）」7；`screens/earn/vaults/browse/VaultTab.tsx` 那处存量是同一个双翻形状，别照抄）。

## catalog 是生成物（ADR-0332）

- `locales/*/messages.po` 由 `packages/i18n-catalog` 的 `pnpm i18n:split` 生成，🔴 **不手改**：改译文改 `packages/i18n-catalog/locales`，改源码后在根跑 `pnpm i18n:extract`。手改会被 `pnpm i18n:check` 拦。
- 壳内没有 `lingui.config`：metro transformer 与 macro 经 `metro.config.js` 设的 `LINGUI_CONFIG` 读 `packages/i18n-catalog/lingui.shells.config.ts`。
