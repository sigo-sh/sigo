---
status: accepted
date: 2026-08-12
supersedes: []
amends:
  - 0012-i18n-lingui-and-per-context-catalog-ownership
  - 0048-i18n-convention-based-catalog-autodiscovery-and-lazy-load
  - 0057-locale-source-of-truth-converge-retire-shell-ui-config
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0094: locale 真相源换成单一声明式 registry —— `@sigla/i18n-locales`

- 状态：Accepted
- 日期：2026-08-12
- 决策者：founder / web shell / mobile shell
- 关联 grill：本次 grill-with-docs 会话（"我们这个项目有多少种语言 / 要加到 16 种"）
- **部分 superseded by** [ADR-0127](./0127-mobile-plural-rules-self-hosted-cldr-table-replaces-formatjs-polyfill.md)（2026-09-14）：决策 4 第二条闸（`pluralRules.test.ts`「**刻意静态读源码而非跑 `new Intl.PluralRules(locale)`**」）**已翻转**——`@formatjs` 全族退役后 `bootstrap.ts` 里再没有 locale-data import 可数，该闸改为直接跑 `new Intl.PluralRules(locale)` 验行为（只余一条静态断言看「`bootstrap.ts` 有没有调 `installPluralRules()`」这条接线）。同时 registry 的管辖面**扩到**「每个 locale 的复数规则」（`src/pluralRules.ts`），且决策 4 那句「plural 规则按语言分」只对了一半——CLDR 的规则键含区域变体，本仓命中 `pt-PT`。其余决策原样有效。
- **修订 by** [ADR-0178](./0178-mobile-local-wallet-native-wysiwys-confirmation-and-atomic-batch-signing.md)（2026-10-18）决策 7：registry 的管辖面再**扩一类产物**——mobile 密钥金库**原生安全确认面文案**。源头 `apps/mobile/modules/sigla-key-vault/i18n/native-signing/<locale>.json`，locale 集合必须等于 registry（codegen 校验），构建期生成类型化 Swift / Kotlin 源码入库、CI `native-strings:check` 拦陈旧；**文案由原生持有，运行时不经 JS、不进 Lingui catalog**（威胁模型 = 运行时被攻破的 JS）。该面的语言取**系统 locale**，不取 App 内语言（后者存于 JS 侧）。加删语言时这类产物同样只改 registry 一处 + 补源头 JSON + 重生成，漏补由 codegen 报红。其余决策原样有效。
- 关联：**部分 supersede** [ADR-0057](./0057-locale-source-of-truth-converge-retire-shell-ui-config.md)（「locale 真相源 = 实有 catalog 派生」这一条判据被本 ADR 取代；0057 的其余决策——`shell/ui(-v2).ts` 退役、server-safe 分层约束——继续有效）、**部分 supersede** [ADR-0048](./0048-i18n-convention-based-catalog-autodiscovery-and-lazy-load.md)（其 catalog **自动发现 + lazy-load 机制**全部保留，仅「`AVAILABLE_LOCALES` 即支持清单」这一层判据被取代）、[ADR-0012](./0012-i18n-lingui-and-per-context-catalog-ownership.md)（Lingui + per-context catalog 归属不变）

## 背景

产品要把语言从 9 种加到 17 种（en-US / zh-CN / zh-TW / ko-KR / ja-JP / es-LA / tr-TR / de-DE / fr-FR / it-IT / pt-PT / fil-PH / th-TH / vi-VN / ms-MY / id-ID / ru-RU）。勘察发现**加一个语言要手改 7 个互不相干的地方，且没有任何闸**：

| 位置 | 形态 | 性质 |
|---|---|---|
| `apps/web/lingui.config.ts` `locales` | 硬编码 9 条 | CLI 抽取目标 |
| `apps/mobile/lingui.config.ts` `locales` | 硬编码 9 条 | 与上一处复制粘贴同步 |
| `apps/mobile/src/platform/i18n/i18n.ts` `CATALOGS` | 9 条静态 import | metro transformer 要求静态 |
| `apps/mobile/src/bootstrap.ts` | 8 条 plural locale-data 副作用 import | 漏一个 = 运行时抛错 |
| `apps/web/src/platform/i18n/languages.ts` | 19 条展示名字典 | 超集，10 条无 catalog |
| `apps/web/src/platform/i18n/dateFnsLocale.ts` | 18 条 `Record<string, Locale>` | 又一个不同长度的集 |
| `apps/web/src/platform/routing/deeplink.ts` | 正则 `/^\/[a-z]{2}-[A-Z]{2}/` | 第 7 处，且**只认两字母语言码** |

七处，七个不同的数字（9/9/9/8/19/18/∞），零个闸。ADR-0057 曾把其中若干处收敛到 `AVAILABLE_LOCALES`（`import.meta.glob` 派生的实有 catalog 集），但它在「已知残留」里显式 scope-out 了两个 `lingui.config.ts`——理由是 CLI 跑在 node、拿不到 `import.meta.glob`。本轮实测该理由不再成立：lingui 的 config 加载器能直接 import workspace TS 包，声明式源反而是两侧都能吃的那一个。

同时 0057 的判据本身在本轮暴露了方向问题。「支持哪些 locale = 哪些 `.po` 存在」隐含前提是 `.po` 有译文；产品明确选择**先上架、后翻译**（8 个新 locale 全是空 catalog），前提消失后该判据只剩「文件存在」这一件事，与「产品声明支持它」不是同一个命题。更实际的问题是**方向反了**：派生式判据无法表达「登记了但还没建 catalog」这个错误——它会静默地把该 locale 从产品里抹掉，而不是报红。

`deeplink.ts` 那条正则是这套散落的直接代价：新增 `fil-PH` 是三字母语言码，正则匹配不到 → locale 前缀剥不掉 → 整条 deeplink 判定静默失效。加语言的人没有任何理由会想到去看它。

## 决策

**新建零依赖包 `@sigla/i18n-locales` 作单一声明式 registry；「支持哪些 locale」只在这里声明一次，其余七处要么派生、要么由 tsc 强制穷尽、要么由单测钉死。**

1. **registry = 声明，不是派生。** `LOCALES` 是 `{ lang, name }` 的 `as const` 数组（`name` 为母语写法 endonym，**永不翻译**），导出 `Locale` 字面量联合、`SUPPORTED_LOCALES`、`DEFAULT_LOCALE`、`isSupportedLocale`。包内零依赖、零框架、不 import 任何 i18n 运行时——它同时被两个壳的**运行时**与**构建期** lingui config 消费。

2. **glob 降级为「怎么加载」。** `lingui.ts` 的 `import.meta.glob` 保留（ADR-0048 的 lazy-load chunk 切分不变），但不再兼任「支持哪些」的判据。`platform/i18n/locales.ts`（0057 引入的 glob 派生模块）与 `platform/i18n/languages.ts`、`platform/routing/routing.ts` 一并删除——三者在 registry 之后都只是纯转发。

3. **能派生的派生，不能派生的用类型闸。** 两个 `lingui.config.ts` 直接铺开 `SUPPORTED_LOCALES`；`dateFnsLocale.ts` 与 mobile `i18n.ts` `CATALOGS` 的键类型改成 `Record<Locale, …>`——registry 加语言而这两处不补，**tsc 直接报错**。

4. **两道单测兜住类型系统够不着的地方。**
   - `packages/i18n-locales/src/catalogs.test.ts`：registry ↔ 四套 catalog 目录**双向**相等。两个方向都要断——「registry 有 catalog 无」用户切过去加载不到任何东西，「catalog 有 registry 无」是孤儿目录、extract 不再维护它、慢慢腐烂成假译文。
   - `apps/mobile/src/platform/i18n/pluralRules.test.ts`：`bootstrap.ts` 的 plural locale-data 恰好覆盖 registry 全部语言。**刻意静态读源码而非跑 `new Intl.PluralRules(locale)`**——vitest 跑在 full-ICU 的 node 上，后者对任何 locale 都绿，对 RN 包零证明力。

5. **`deeplink.ts` 的形状正则换成 registry 判据。** 顺带修 `fil-PH` 的静默失效。

6. **切换器不再过滤。** `LangSwitch` 直接渲染 `LOCALES` 全集（0057 时代它 `filter(AVAILABLE_LOCALES.includes)`）。过滤只会把「登记了却没建 catalog」藏起来，而这正是决策 4 要抓的错误。同时 `switchTo` 的 URL 前缀判定从「全 19 条 `languages`」改为 `isSupportedLocale`——此前它与路由闸 `$locale.tsx` 对同一 URL 结论相反（0057 修了 `useLocalizedPath` 的同类漂移，漏了这一处）。

7. **registry 只留 17 条，`hi-IN` / `kk-KZ` / `uk-UA` 删除。** 三者从未有 catalog、从未对用户可见，在声明式 registry 下留着就等于声明支持却无法交付。要恢复它们的成本 = 加回一行 + 跑 extract。

## 后果

- **正向**：加/删一个语言从「手改 7 处、无闸」变成「改 registry 一行 + `pnpm i18n:extract`」，漏改的四类后果（catalog 缺失、date-fns 缺键、mobile catalog 缺键、plural data 缺失）分别由单测/tsc/tsc/单测报红。7 处漂移副本清零，`deeplink` 三字母 locale bug 一并修掉。
- **代价**：多一个 workspace 包（4 文件、零依赖）；两个 `lingui.config.ts` 现在依赖 workspace TS 包能被 config 加载器 import——本轮已实测通过，但它是一条隐性约束，若将来换 lingui config 加载链路需重新验证。
- **不解决的**：译文覆盖率。17 个受支持 locale 里只有 en-US（源）与 zh-CN（约 50%）有实质翻译，其余为空 catalog、逐条回退英文。这是刻意的产品选择（先上架后翻译），术语上由 `CONTEXT.md` 的 **Supported Locale** vs **Translated Locale** 两个词条区分，**不要用前者的数字对外宣称后者**。
- **顺带修**：`apps/web/lingui.config.ts` 的 context catalog 自动发现扫的桶是 `["features", "packages"]`，而仓库三桶是 `apps/` / `contexts/` / `packages/`——`features/` 根本不存在，注释却写着「扫 contexts/\* + packages/\*」。今天无害（票95 后 `contexts/*` 零 lingui macro），但任何 context 加一句 `<Trans>` 都会被静默漏掉。已改为 `contexts`。
