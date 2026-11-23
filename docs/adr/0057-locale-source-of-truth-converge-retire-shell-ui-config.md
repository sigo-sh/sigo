---
status: accepted
date: 2026-07-04
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0094-locale-single-declarative-registry
codified_in: []
---

# ADR-0057: locale 真相源收敛到 catalog 派生 —— `shell/ui(-v2).ts` config 退役

- 状态：Accepted（**部分 superseded by [ADR-0094](./0094-locale-single-declarative-registry.md)**：本 ADR 的「真相源 = 实有 catalog 派生（`platform/i18n/locales.ts`）」判据被声明式 registry `@sigla/i18n-locales` 取代，`locales.ts` / `languages.ts` / `routing/routing.ts` 三个模块随之删除；`shell/ui(-v2).ts` 退役、server-safe 分层约束、以及「已知残留」里点名的两个 `lingui.config.ts` 收敛目标——0094 已把它们全部关闭——其余结论继续有效）
- 日期：2026-07-04
- 决策者：founder / web shell
- 关联 grill：本次 grill-with-docs 会话（"`ui-v2.ts` / `ui.ts` 是不是历史技术债，能不能清理"）
- 关联：[ADR-0048](./0048-i18n-convention-based-catalog-autodiscovery-and-lazy-load.md)（i18n catalog 约定式自动发现——本 ADR 复用其 `AVAILABLE_LOCALES`「无声明漂移谎言」基线）、[ADR-0053](./0053-shell-directory-structure-role-buckets.md)（壳目录五桶——`platform/i18n` 为 locale 归属桶）

## 背景

`apps/web/src/platform/shell/` 下两个巨型 config object 被当作"历史技术债"提出清理，勘察后发现二者**性质不同**：

- **`ui-v2.ts`（222 行，`uiV2Config`）= 100% 死代码。** 全仓 0 外部引用；却仍在被无意识改动（`df02cbb6` 颜色 re-canonicalize 往里删了 3 行——有人在给死代码灌功夫）。
- **`ui.ts`（249 行，`uiConfig`）= 99% 死，2 个活字段被埋。** 3 个 importer 只真正消费 `enabledLanguages` / `defaultLanguage` 两个 **locale** 字段；其余 ~247 行（全部 `*ClassName`、`positionTableClasses`、`toastLimit`、`pagination`、`homeEnabledLanguages`…）无人读。

**真正的问题不是"删不删文件"，而是这 2 个活字段本身是 locale 真相源的一处硬编码漂移副本。** 勘察发现"支持哪些 locale"散落 ≥5 处且已漂移：

| 源 | 内容 | 性质 |
|---|---|---|
| `shell/ui.ts` `enabledLanguages` | 硬编码 9 条 | 漂移副本（本 ADR 退役） |
| `shell/ui.ts` `homeEnabledLanguages` | 硬编码 9 条 | 死字段，0 读 |
| `i18n/languages.ts` | 19 条超集（含 ko-KR/tr-TR/pt-PT… 10 条未 ship） | 展示名字典 |
| `i18n/lingui.ts` `AVAILABLE_LOCALES` | **实有 `.po` catalog 派生** | ✅ 真相源（ADR-0048 建立） |
| `lingui.config.ts` `locales` | 硬编码 9 条 | Lingui CLI 编译目标（另一层） |

且 `useLocalizedPath.ts` 把全 19 条 `languages.map()` 当"supported locales"做路径识别（第 6 处漂移，把未 ship locale 也当合法路径前缀）。

**唯一真相源已存在**：`AVAILABLE_LOCALES`（`lingui.ts`，从实有 app catalog 派生，ADR-0048 立的"无声明漂移谎言"基线，LangSwitch 已在用）。散落各处只是它的过时硬编码副本。

## 决策

**不新建真相源，把散落的 locale 消费方全部收敛到已存在的 catalog 派生源，两个 config 文件整删。** 四条：

1. **抽出 server-safe 的 `platform/i18n/locales.ts` 作单一源。** `AVAILABLE_LOCALES`（glob 派生）+ `DEFAULT_LOCALE` 从 client-only 的 `lingui.ts` 上移至纯数据的 `locales.ts`（只做 `import.meta.glob` key 派生，不 import `@lingui/core`、不建 i18n 运行时）。
   - **动因 = server/client 分层约束**：`routing.ts` 是 **server-reachable**（`DEFAULT_LOCALE`/`SUPPORTED_LOCALES` 被路由文件 `routes/$locale.tsx`、`routes/index.tsx` 在 SSR/prerender 期消费），而 `lingui.ts` **刻意 client-only**（glob + i18n 单例，prerender 不渲染）。故 routing 不能直接 import lingui 的 `AVAILABLE_LOCALES`——真相源必须住在两侧都能安全 import 的纯数据模块。`import.meta.glob` 在 SSR 下亦 build-time 静态解析，server-safe。

2. **6 处消费方收敛到 `locales.ts`：** `lingui.ts`（改从 locales.ts 消费，删本地定义 + 硬编码 `"en-US"` 回退）、`routing.ts`（源换 locales.ts）、`AppRoot.tsx`（appLang 校验用 `AVAILABLE_LOCALES.includes`）、`localeStore.ts`（白名单校验用 locales.ts）、`useLocalizedPath.ts`（`languages.map(19)` → `SUPPORTED_LOCALES`，修漂移）、`LangSwitch.tsx`（`AVAILABLE_LOCALES` import repoint 到 locales.ts）。

3. **删 `shell/ui.ts` + `shell/ui-v2.ts`。** 249 + 222 行死代码清零。

4. **`languages.ts` 保留，降为纯「locale→展示名」字典。** 19 条超集不删——它只是名字查表，多余条目被 `AVAILABLE_LOCALES` 过滤掉、不构成"漂移谎言"（谎言是 `enabledLanguages` 另立门户宣称一套支持清单，已消除）。删名字属另一轴、无收益。

## 后果

- **正向**：locale"是否支持"只剩一个 catalog 派生真相，加/删 catalog 自动反映，永久消除 5 处硬编码副本的漂移；死代码 471 行清零；server/client 分层约束显式化（locales.ts 纯数据、lingui.ts 运行时）。
- **代价**：`locales.ts` 与 `lingui.ts` 各持一份 `import.meta.glob(同 pattern)`（前者取 key、后者取 loader）——Vite 静态解析、chunk 复用，无运行时重复成本；概念上多一个轻模块。

## 已知残留（本轮显式 scope-out）

- **`lingui.config.ts` 的 `locales: [...9]` 硬编码不动**：那是 Lingui **CLI 编译目标**，跑在 node 环境、拿不到 `import.meta.glob`，无法共享 `locales.ts` 的派生源。属"编译目标 vs 运行时派生清单"另一层 seam；理论上 CLI 抽取的 locale 集与运行时可见集应一致，但收敛需另一套（node 侧读目录）机制，非本轮 scope。
- **`languages.ts` 的 19 条超集**：保留为名字字典（见决策 #4），未收敛到只剩 ship 的 9 条。
