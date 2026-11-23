---
status: accepted
date: 2026-06-30
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0094-locale-single-declarative-registry
  - 0095-web-copy-catalog-consolidated-into-shell
codified_in: []
---

# i18n catalog 约定式自动发现 + 按 locale lazy-load + 覆盖探针

> ⚠️ 路径注记：本文中的旧壳路径（`apps/web/src/app/*` / `apps/mobile/src/{auth,components,…}` 等）已按 [ADR-0053](./0053-shell-directory-structure-role-buckets.md) 目录重排——换算见其「路径追溯」表；正文保持历史原貌不改写。

{NOTE_TEXT}

## Status

accepted（2026-06-30，`/grill-with-docs` 会话产出）。**部分 superseded by [ADR-0094](./0094-locale-single-declarative-registry.md)**：本 ADR 的 catalog 约定式自动发现、按 locale lazy-load、覆盖探针**全部继续有效**；仅「语言清单由实有 catalog 派生（`AVAILABLE_LOCALES` 即支持清单）」这一层判据被 ADR-0094 的声明式 registry 取代——glob 保留、只降级为 loader 机制。**又部分 superseded by [ADR-0095](./0095-web-copy-catalog-consolidated-into-shell.md)**：自动发现与 lazy-load **机制全部保留**（且明确不许退回手工接线），仅发现产物从「每个包一条 catalog」变成「app 单 catalog 的多个 include」，`i18n-catalog-coverage` 探针判据随之从「包有无自己的 catalog」变形为「app catalog 有无指回该包的引用」+ 包内孤儿 catalog 检测。**落地 [ADR-0012](./0012-i18n-lingui-and-per-context-catalog-ownership.md) 决策2/5（per-context 自持 + 中央单 config 多 catalog）与 [ADR-0020](./0020-i18n-source-text-id-and-react-intl-removal.md) 决策4（按 locale lazy-load + 语言清单由实有派生）的目标态**，并补齐其缺失的接入护栏。库选型 Lingui、source-text-as-id、URL locale 前缀继续有效。

## 背景

线上 testnet 部署后整片文案渲染成裸 hash id（`ZU3zZC`/`qcaHft`…）。根因是 i18n 基建的结构性脆弱，非偶发：

1. **per-context catalog 接入 = 手工三处接线，零护栏**：每个 context 要同时改 ① 包加 `./i18n` subpath 导出全量同步对象、② `lingui.config.ts` catalogs 数组手列一条、③ `lingui.ts` 手 `import` + `i18n.load`。漏任一处即崩——`outcome`/`spot`/`account`/`widgets` 四个 context 用了 `<Trans>`/`t` 却三处全漏。
2. **dev/prod 行为不一致**：Lingui 宏在 dev 保留 `<Trans>` 的 inline fallback message，prod 剥离。缺 catalog 的 message 在 dev 渲染源文本、在 prod 渲染裸 hash id。本地、`i18n:check`、CI 全绿，**只在真部署后暴露**。
3. **`i18n:check` 有洞**：它只检测「已登记 catalog 的 drift」，检测不到「整个 context 没登记」——没登记的 context，extract 根本不扫它。
4. **ADR-0020 决策4 未兑现**：9 个 locale × 全部 context 的 `.po` 全量静态 `import` 进首屏 bundle，8/9 是死重。

## 决策

### 1. 约定式目录 + glob 自动发现（消除手工三处接线）

确立单一约定：**任何 context 在 `src/locales/{locale}/messages.po` 有 catalog 就自动接入**。

- `lingui.config.ts`（node 端）扫 `features/*` + `packages/*`，凡 src 用了 `@lingui/*/macro` 的包自动纳入 catalogs——`lingui extract` 自动为新 context 生成 `.po`。
- `apps/web/src/app/i18n/lingui.ts`（client）用 `import.meta.glob` 自动收集所有 context 的 `.po` 并 load，删掉手写的 `import` + `i18n.load`。
- 各包**删除** `./i18n` subpath 导出与 `src/i18n/index.ts` 全量同步对象（lazy-load 反模式）。
- 新 context 建了 `.po` 就自动被发现、extract、加载、lazy-split，**双侧零接线**。

### 2. 按 locale lazy-load（单维）

`import.meta.glob` 不 eager，Vite 为每个 `.po` 切独立 chunk；首包只下当前语言，切语言时动态拉新 locale 的全部 context PO。i18n 是纯客户端的（`AppRoot` 经 `__root` 的 lazy + `ClientOnly` 加载，prerender 不渲染它），故 lazy 无 SSR 时序问题；client 端由 `AppRoot` 的 ready gate 等 catalog 就绪再渲 `I18nProvider`（避免闪 hash）。**不做 locale×context 二维 route-split**（单 locale 全 context gzip 仅几 KB，YAGNI）。

### 3. catalog 覆盖探针（dev/prod 盲区根治）

`scripts/i18n-catalog-coverage.mjs`：扫所有用了 `@lingui` macro 的 `features/*`/`packages/*`，凡无非空 en-US catalog 即 `exit 1`；并断言 `ui.enabledLanguages`（routing 接受的 URL locale）与实有 app catalog 一致。进 **pre-push + CI**。刻意**独立扫描**（不复用 `lingui.config` 的发现逻辑），故兼抓「自动发现机制自身失效」。把「用了 macro 却无 catalog」从无声变 CI 红。

### 4. 语言清单由实有 catalog 派生（决策6）

`LangSwitch` 切换器列表由运行时 `AVAILABLE_LOCALES`（app 壳层 catalog 实有 locale）派生，顺序沿用 `languages.ts`（产品定义）；未来加/删 catalog 自动反映，消除「声明 19/实有 9」的 UX 谎言。决策3 的探针锁 `ui.enabledLanguages == 实有`，防切换器与 routing 漂移。

## 为什么（real trade-off）

- **glob 自动发现 vs 显式 registry vs per-locale 导出 map**：选 glob——真正零仪式。spike 验证 `@lingui/vite-plugin` 能 transform `import.meta.glob` 命中的 `.po` 且按 locale 切 chunk；若不通则退「构建期生成 manifest」（单一事实源 + 喂探针，多一步生成）。
- **app glob 各包 `.po` 是否破「禁深 import `@sigla/*/src/*`」铁律**：不破。i18n catalog 是平台中立 published 资源，app 是 ADR-0012 明定的「负责 merge/lazy-load 的壳」，扫各包 `locales/` 是本职，非跨 context 业务耦合。
- **护栏取两层正交而非冗余三层**：覆盖探针（源码级，抓接入缺失）+ `i18n:check`（抓文案 drift）已正交覆盖本 bug 的全部失败路径（有 catalog → runtime glob 必加载，机制保证）。原计划的「CI prod build 冒烟 grep 裸 hash」边际收益低、成本高（多跑一次 prod build），省去——精准而非堆砌。

## Consequences

- 这是技术基建决策，不进 `CONTEXT.md`。
- 新增 context 接 i18n 的心智负担降为零：写 `<Trans>` → 跑 `pnpm -F web i18n:extract` → 完。漏接由 pre-push/CI 探针拦在合并前。
- 各包不再有 `@sigla/*/i18n` 出口；任何深 import 它即编译失败（已无消费方）。
- 翻译灌注（其余 8 语言）是文案债，与本基建决策正交：source-text-as-id 下缺译回退 en-US 源文本，永不渲染 hash。
