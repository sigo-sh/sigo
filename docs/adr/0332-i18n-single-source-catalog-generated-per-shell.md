---
status: accepted
date: 2026-11-18
supersedes: []
amends:
  - 0095-web-copy-catalog-consolidated-into-shell
  - 0012-i18n-lingui-and-per-context-catalog-ownership
  - 0243-bot-shared-two-shell-copy-in-context
superseded_by: []
amended_by: []
codified_in:
  - packages/i18n-catalog/lingui.config.ts
  - packages/i18n-catalog/scripts/i18n-split.mjs
  - packages/i18n-catalog/scripts/i18n-check.mjs
  - scripts/i18n-po-duplicates.mjs
  - docs/localization/README.md
  - apps/web/src/platform/i18n/AGENTS.md
  - apps/mobile/src/platform/i18n/AGENTS.md
  - .agents/skills/coding-standards/references/react.md
---

# 0332. i18n 单一源 catalog：一份 `.po` 只翻一遍，按壳生成运行时 catalog；同形异义靠 `msgctxt`

Date: 2026-11-18

## Status

Accepted（2026-11-18，SIG-53 打磨会话代拍板，大佬授权「不背历史包袱、按最佳实践代拍板」）。落地票 SIG-53 的 i18n 子票。两壳收敛的其余决定见 `0331-two-shell-convergence-mirror-logic-in-context-headless-and-symmetric-feature-tree`。

- **修订** `0095-web-copy-catalog-consolidated-into-shell` 决策 6「两个壳各自 extract 自己渲染到的串」与判据「谁渲染文案就归谁的壳」：翻译源只有一份，壳拿到的是按渲染者生成的子集（§1–§2）。自动发现（`0048`）保留。
- **修订** `0012-i18n-lingui-and-per-context-catalog-ownership` 决策 2：catalog 不按 context 分，也不按壳分，全仓一份。
- **修订** `0243-bot-shared-two-shell-copy-in-context` §2：mobile 不再手工把 `contexts/bot/src` 加进 `include`。
- 不动：source-text-as-id（`0020`）、locale registry（`0094`）、`apps/server` 推送文案与 `apps/desktop` 主进程确认文案各自的 catalog（措辞面向通知与安全确认，单独维护）。

## 背景（2026-11-18 实测，develop `52a63591e8`）

- web catalog 6077 条 msgid，mobile 5699 条，交集 3516 条。17 个 locale 里每个交集 msgid 被翻了两遍。
- 交集里两壳译文不同：zh-CN 162、zh-TW 179、ja-JP 54、es-LA 57、tr-TR 52、fil-PH 51、fr-FR 47、it-IT 47、ms-MY 46、id-ID 41、pt-PT 39、de-DE 36、ko-KR 33、ru-RU 33、th-TH 32、vi-VN 32（en-US 0）。
- zh-CN 162 条分类（按下文 §4 的判官顺序机器分类）：同形异义 27（`Close` 关闭 / 平仓、`Open` 未成交 / 开仓、`Send` 发送 / 转账、`Manual` 手动 / 助记词手抄……）、glossary / style-guides 可判 7、CONTEXT.md 术语可判 18（其中 6 句随「钉住」词条传播）、措辞规则 4、纯措辞 81、需大佬定的术语 9 组（波及 25 条）。同形异义在两份 catalog 里互不相见，合成一份后会撞——今天没撞只是因为分开放。
- `scripts/i18n-sync-shared-translations.mjs` 无任何引用。web 用 `discoverMacroPackageSources()` 自动收 `contexts/*` / `packages/*` 的 macro 源；mobile 在 `lingui.config.ts` 手列 `contexts/bot/src`，没有探针兜底。

## 决定

### 1. 一份源 catalog

- 新包 `packages/i18n-catalog`（`private: true`，无运行时代码）：`lingui.config.ts` 一份、`locales/{locale}/messages.po` 每 locale 一份。`include` = `apps/web/src`、`apps/mobile/src`、`apps/mobile/app` + 自动发现的用了 macro 的 `contexts/*/src` 与 `packages/*/src`（`discoverMacroPackageSources` 从 `apps/web/lingui.config.ts` 搬到本包）。
- 落 `packages/` 而不是扩 `packages/i18n-locales`：后者是「支持哪些语言」的 registry（`0094`），被两壳运行时与 Worker 依赖；catalog 是翻译数据与工具链，不进任何运行时依赖图。
- 翻译、回填、审校、质量闸、landing pack 一律只读写这份源（`docs/localization/README.md` 的「单一事实源」改指这里）。

### 2. 按壳生成运行时 catalog（design-it-twice）

- 甲 · 两壳整份加载同一 catalog：最简单，但 web 每个 locale 多背约 2200 条只在 mobile 出现的串，mobile 同理；且 web 包体闸（`0331` §6）会被与 web 无关的改动推红。
- 乙（**选**）· `pnpm i18n:split` 按 `#:` 引用行把源 catalog 拆成两壳各自的 `.po`：引用落在 `apps/web/**` 的进 web，落在 `apps/mobile/**` 的进 mobile，落在 `contexts/**` / `packages/**` 的进两边。产物写到两壳现有路径（`apps/web/src/locales/lingui/{locale}/messages.po`、`apps/mobile/src/platform/i18n/locales/{locale}/messages.po`），文件头注明「生成物，改 `packages/i18n-catalog`」。两壳的 loader、Vite 插件与 metro transformer 不改一行。
- 生成物入库（同 `routeTree.gen.ts` 与 tokens 产物）：EAS 本地构建、vitest、metro 都直接读到，不用在每条构建链前插生成步骤。闸 `i18n:check` = extract + split + `git diff --exit-code`，手改生成物即红。
- 两壳的 `lingui.config.ts` 与 `i18n:extract` 脚本删除；`apps/web/scripts/i18n-backfill.mjs` 等指向壳 catalog 的工具改指源 catalog。

### 3. 同形异义一律 `msgctxt`

- 合成一份后，同一英文在不同语义下必须带 `context`（`msg({ message, context })` / `<Trans context=…>`）。context 取语义名（`order-status`、`position-action`、`dialog-action`、`chat-action`、`funds-action`……），不取壳名。
- `scripts/i18n-target-quality-*-rules.mjs` 的 `ambiguousCopy` 去掉 `owner` 字段，只按 `context` 断言。
- 闸：`i18n-po-duplicates` 改为对源 catalog 断言「同一 (msgctxt, msgid) 只有一条」——lingui 本身保证；新增断言「引用同时落在两壳、且两壳调用点所在功能目录不同的短 msgid（≤ 2 个词）必须带 context」，存量冻结 baseline。

### 4. 存量冲突的机器合并

判官顺序（先命中先用）：

1. **同形异义**（P）→ 不是冲突：按调用点加 `msgctxt`，两边译文各自保留。
2. **`docs/localization/glossary.csv` 与 `style-guides.md`**（G）。
3. **CONTEXT.md 术语**（C）：根 `CONTEXT.md` 与 `contexts/*/CONTEXT.md` 里该概念的中文名，按出现次数取主流写法（如「强平价」24 次 vs「清算价」0 次）。词条命中即传播到含该词的整句（如「钉住」波及全部 skill 版本句）。
4. **本票定的措辞规则**（S）：技能量词用「个」（「份」用于文档）。
5. **纯措辞**（T）：两边都对、只是说法不同 → 取 web（web catalog 是 `i18n-target-quality` 规则的主要基线，且条目更多，取它改动面最小）。
6. **定不了**（H）→ 列给大佬，裁定前保留 web 译文，不阻塞合并。

- zh-TW 走同一分类；H 项沿用大佬对 zh-CN 的裁定，按 `style-guides.md` 的 zh-TW 用词转写。
- 其余 14 个 locale（均为 `draft`）：P 同上；有 `docs/localization/reviews/<locale>.md` 术语基线行的按基线；其余取 web。大佬对 zh-CN 的裁定不外推到其它语言。
- 合并只在源 catalog 生成那一刻做一次，脚本与分类表随子票提交到 `.scratch/`，不进 `scripts/`。

## Considered Options

- **两份 catalog + 同步脚本**（`i18n-sync-shared-translations.mjs` 的路子）：仍是两份事实源，同步是人工步骤，正是 `0048` 被「人工接线漏一处」教训过的形状。否决。
- **按 context 分 catalog**（`0012` 原决策 2）：壳的 JSX 文案没有 context 归属，且 `0095` 已证明多 catalog 合并在运行时只会产生死数据。否决。
- **生成物不入库、构建前现生成**：仓库更干净，但 web Vite、mobile metro / EAS 本地构建、vitest、typecheck 每条链都要接生成步骤，漏一条就是裸 hash id。否决。

## Consequences

- `docs/localization/README.md`、两壳 `src/platform/i18n/AGENTS.md`（或对应文档）、`coding-standards` skill 的 i18n 段由落地子票改写，并补本 ADR 的 `codified_in`。
- `scripts/i18n-sync-shared-translations.mjs` 删除。
- 被修订 ADR 的 `amended_by` 由 SIG-54 的 frontmatter 补齐子票按本文 `amends` 回填。
