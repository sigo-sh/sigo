---
status: accepted
date: 2026-06-06
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 每个 bounded context 一个包(垂直切片 + 三层 React-free)

> ⚠️ 路径注记：本文中的旧壳路径（`apps/web/src/app/*` / `apps/mobile/src/{auth,components,…}` 等）已按 [ADR-0053](./0053-shell-directory-structure-role-buckets.md) 目录重排——换算见其「路径追溯」表；正文保持历史原貌不改写。

{NOTE_TEXT}

## Status

accepted（2026-06-06，`/grill-with-docs` 会话产出）

## 决策

把 Sigla 前端按 `app.hyperliquid.xyz` 全功能面分解为多个 bounded context（Account & Authorization、Perps、Spot、Vaults、Staking、Funds Movement，外加纯读投影 Portfolio + Shared Kernel），**每个 context 落成一个 `packages/<ctx>` 包**。包的 `index.ts` 导出即该 context 的 Published Language——跨 context 只能 import 对方 index，物理够不到 internals。

每个 context 包是**垂直切片**：内含 `domain/ application/ infrastructure/ ui/`，UI（React）随 context 进包，`apps/web` 退化为只做路由 / 全局 layout / 跨 context 拼页的薄 shell。

**铁律**：context 包内 `domain/application/infrastructure` 禁止 import React，React 只准进 `ui/`（lint 强制）。

## 为什么(real trade-off)

考虑过两条路：

- **A 垂直切片（采纳）**：UI 进 context 包。
- **B headless core 包 + UI 留 `apps/web/modules/`**：core 纯净，但一个特性劈成两棵树，且 modules 间是软边界。

决定性理由是 **AI-coding 时代的 working-set 局部性**：给 agent 派「实现 perps TP/SL 下单」时，A 让其工作集锁定到 `packages/perps/` 单包，边缘有 index 当契约，越界 import 即编译失败——错误被编译器挡下而非靠 review。B 则要求 agent 同时驾驭 core 包与 app module 两棵树，上下文不局部、软边界易越界。

A 常被误解为「牺牲 core 纯净度」，实则不然：包内三层仍 React-free（铁律 + lint），所以 A 一次拿满**金融核纯净 + 特性局部 + 跨 context 硬边界**三者，B 只有第一项。

## Consequences

- 每个 context 包要配 React+JSX+CSS build——用共享 `typescript-config` preset 把每包配置压到几行 `extends`，一次性成本。
- dev 期包以 TS 源码经 Vite workspace alias 消费（不预构建），HMR 跨包正常，无迭代手感损失。
- 推翻了原 `trade-core` 单大包 + `apps/web/modules` 的混合现状（该现状本就 A/B 两种模式并存，不一致）。
- 配套推翻 CONTEXT.md 中 perps-only / 单账户收窄等旧决策——见 CONTEXT-MAP.md 与后续 glossary 拆分。

## Addendum（2026-06-07）：context 包从 `packages/` 迁到 `features/`

本 ADR 的核心决策（每个 bounded context = 一个垂直切片包、三层 React-free、index 即 Published Language、working-set 局部性）**完全不变**——以下只细化这些 context 包的**物理落点**，不推翻任何上述结论。

- **决策**：业务 bounded context 从 `packages/<ctx>` 移到顶层 `features/<ctx>`（与 `apps/`、`packages/` 平级）。移动集：`perps`、`account`、`spot`、`staking`、`vaults`、`funds`、`portfolio`。横向技术底座（`shared-kernel`、`uikit`、`utils`、`charting-library`、`typescript-config`、`hyperliquid-auth`、`hyperliquid-funding` 等）留在 `packages/`。`trade-core`（legacy，正被 perps 取代）留 `packages/` 待废弃。
- **判据 = 业务 vs 技术**，而非「被共享 vs 叶子」：`account` 虽是被所有交易 context 依赖的上游 Supplier，本质仍是业务 context → 进 `features/`；`shared-kernel` 是技术共享基座 → 留 `packages/`。`features/` 内部允许有向无环的 context 依赖（Context Map 的 upstream/downstream），`perps → account` 即正常协作，非分层违规。
- **动机**：`packages/` 一词暗示「可复用库」，与「app 专属业务切片」语义错位；扁平命名空间把纵向业务上下文与横向 plumbing 混在一起，可读性差。三桶（`apps/` 可部署 / `features/` 业务 / `packages/` 技术）各语义单一。
- **不变项**：npm 包名 `@sigla/*` 全部保留，故所有 import 零改动；根/web `tsconfig` references/paths、typecheck/eslint baseline 均未引用迁移包的物理路径，故无需改。
- **迁移副作用（已处理）**：`apps/web/src/style/global.css` 的 Tailwind `@source` 由写死 `packages/perps` 改为 glob `features/*/src/**`（覆盖所有 features 业务包 UI，未来新增上下文免补行）；`pnpm-workspace.yaml` 增 `features/*`；根 `CONTEXT.md` / `CONTEXT-MAP.md` 物理映射链接同步更新。
- **本 Addendum 不改上文正文**（正文保留 2026-06-06 accepted 原貌，`packages/<ctx>` 字样为历史记录）；物理落点以本 Addendum 为准。

## Addendum #2（2026-06-08）：铁律 lint 必须随 context 物理落点迁移 + 防漂移护栏

本 Addendum 校正上一个 Addendum 的一处**错误断言**，并把「铁律 lint 与 context 物理落点同步」固化成可机器自检的约定。核心决策不变。

- **校正**：上一 Addendum（2026-06-07）第 40 行称「eslint baseline 均未引用迁移包的物理路径，故无需改」——**此断言为假**。`eslint.config.mjs` 的铁律块（三层 React-free、跨 context 只走 index）**硬编码**了 `packages/{shared-kernel,account,perps,spot,vaults,staking,funds,portfolio}/src/...` 物理路径。迁移把这些包搬到 `features/*` 后，glob 对 7/8 个 context **静默匹配空集**——ESLint 不会因某 config 块匹配 0 文件而报警，故失活无声、迁移漏改无人发现。同一 Addendum 第 41 行已正确地把 Tailwind `@source` 从写死 `packages/perps` 改成通配 `features/*/src/**`（Tailwind 抓到了，eslint 漏了）。
- **决策（防漂移，与 Tailwind 修法同构）**：
  1. **通配 glob 代替硬编码包名串**：铁律块的 files glob 改为 `features/*/src/{domain,application,infrastructure}`（+ `packages/shared-kernel/src/...`），新增 / 移动 context 自动被罩，杀掉枚举漂移。
  2. **CI 空集断言探针**：加一个小脚本断言每条「架构关键」eslint glob 至少匹配 1 个文件，空集即响亮报错（可挂 `eslint.yml` 或 `doc-gardening.yml`）。这是对「glob 静默失活」这一精确失败模式的兜底。
- **配套机器护栏（同源根因，代码改另起一轮）**：金融浮点禁令（`FINANCIAL_FLOAT_SELECTORS` + `Math.ceil/floor/round`）当前仅 scope 到 `packages/trade-core`，须撑到 `features/*/src/{domain,application,infrastructure}`（calculator 真家）；`apps/web/src` 作为最大跨 context 消费方须补「禁深 import `@sigla/*/src/*`」护栏；已死的 `apps/web/src/modules/perpetuals` 边界 lint（block 12/E/F）与 phantom 包 axios 规则清理。
- **根因教训**：context 物理落点是**多处锚点**（eslint glob / Tailwind `@source` / CLAUDE.md 路由 / tsconfig）的隐式契约；纯文档化迁移清单（人工纪律）正是本次失败的原因。约定改为「物理落点用文件系统派生的通配，并以 CI 探针兜底静默失活」，而非靠迁移者逐处记得改。
- **本 Addendum 只校正断言 + 记录约定**，不改上文两节正文。

## Addendum #3（2026-07-01）：context 包顶层目录从 `features/` 改名为 `contexts/`

本 Addendum 只调整上两节确立的物理落点里的**目录字面量**，不改变 context 包的层级结构、React-free 铁律、Published Language 门等任何决策，也不改写 Addendum #1/#2 正文（两节内 `features/<ctx>` 字样为历史记录，原样保留）。

- **决策**：顶层目录 `features/<ctx>` 改名为 `contexts/<ctx>`（与 `apps/`、`packages/` 平级）。8 个业务 context 全部随动：`perps`、`account`、`spot`、`staking`、`vaults`、`funds`、`portfolio`、`outcome`。
- **动机**：`features/` 一词在前端语境里常指轻量、一次性的产品功能切片（feature flag / feature branch），与包内实际承载的完整战术 DDD 结构（`domain/application/infrastructure/headless` 四层 + 唯一真聚合 `OrderSession` + Published Language 门）分量不符，容易误导新读者低估其架构地位。`contexts/` 直接对应本仓库文档体系里贯穿使用的"bounded context"/"Context Map"术语（`CONTEXT-MAP.md`、各包 `CONTEXT.md`），消除代码路径与文档措辞的错位。**未选 `domains/`**——会与包内部的 `domain/` 层撞名（`domains/perps/src/domain/...` 读起来自我指涉、易生歧义）。
- **判据不变**：仍是 Addendum #1 确立的"业务 vs 技术"，非"共享 vs 叶子"——本次改名不改变哪些包属于这一桶，只改桶的名字。
- **防漂移护栏沿用 Addendum #2 的修法**：铁律 lint（`eslint.config.mjs`）、`scripts/arch-scopes.mjs`、`scripts/eslint-baseline.mjs`、`scripts/arch-headless-purity.mjs` 里的 glob 通配 bucket 名从 `features` 改为 `contexts`；Tailwind `@source`、`pnpm-workspace.yaml`、Lingui i18n 自动发现（`apps/web/lingui.config.ts` / `apps/web/src/app/i18n/lingui.ts`）同步；`arch-glob-coverage.mjs` 空集探针不需要改（自动跟随 glob 定义，而非重新硬编码）。
- **不变项**：npm 包名 `@sigla/*` 全部保留，跨包 import 零改动；`.scratch/<feature-slug>/` issue tracker 命名空间是独立概念（泛指任意工作单元，不特指 bounded context），不受影响，不改名。
- **历史记录不改写**：本 ADR 正文与 Addendum #1/#2 保留 2026-06-06/06-07/06-08 原貌，`packages/<ctx>` / `features/<ctx>` 字样均为当时决策的时间戳快照；`CONTEXT-MAP.md`/`docs/agents/domain.md`/根 `CLAUDE.md`/各壳 `AGENTS.md` 等活文档同步更新为 `contexts/<ctx>`。
- **执行时机**：本次改名直接在 `main` 完成；仓库另有 7 条 worktree 分支（`feat/mobile-close-all`、`feat/mobile-limit-close`、`feat/mobile-limit-order`、`feat/mobile-margin-mode`、`feat/mobile-market-close`、`feat/modify-order`、`refactor/deposit-optimize`）带着尚未合并的提交、会碰 `features/<ctx>/src/...` 下的文件，它们各自 rebase/merge 回 main 时，git 可能把该分支新增的文件原样放回旧的 `features/` 路径，需要在该分支 rebase 冲突处手动 `git mv` 归位到 `contexts/<ctx>/...`。这是每条分支落地时的一次性、有界清理成本，不构成长期技术债。
