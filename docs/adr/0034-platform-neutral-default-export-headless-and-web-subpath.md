---
status: superseded
date: 2026-06-21
supersedes: []
amends: []
superseded_by:
  - 0049-pure-headless-kernel-jsx-in-shells
amended_by: []
codified_in: []
---

# feature context 出口门反转：`.` 默认 = 平台中立 headless，web JSX View 走 `/web` 子路径

## Status

**superseded by [ADR-0049](./0049-pure-headless-kernel-jsx-in-shells.md)**（accepted 2026-06-21 → superseded 2026-07-01）。

> 🔄 全 8 个 feature context（perps + staking/portfolio/funds/spot/outcome/vaults/account）已按 ADR-0049 迁完为纯 headless 单 `.` 门、web JSX 回 `apps/web`，**本 ADR 的 `.`+`/web` 双门约定完全作废**（feature context 侧零 `/web` 出口门）。历史背景保留供追溯。注：横向 `packages/`（如 `@sigla/trade-settings`）的 `/web` 出口不在本 ADR / ADR-0049 范围——横向包可合法承载 web JSX（同 `@sigla/uikit`/`@sigla/widgets`）。

## 背景

ADR-0033 决定原生移动 App 用 React Native + Expo，复用三层 React-free 内核：`shared-kernel` +
`features/*` 的 `domain/application/infrastructure` + 无 JSX 读 hook 直接复用，不可移植的 `uikit` /
JSX View 在 `apps/mobile` 内另写。prototype（`apps/mobile/FINDINGS.md`）在 iOS 模拟器跑通了一条只读纵切，
**运行级证伪通过**该复用边界——但同时暴露一个结构性障碍：

> `@sigla/perps` 的默认门 `index.ts`（Published Language barrel）把两类东西混在一起：
> **headless**（hook / entity / store / domain 函数 / 类型，RN 可消费）与 **web-only JSX View**
> （`PerpsKlineWidget` / `PerpsOrderForm` / `PositionsView` …，传递依赖 `@sigla/uikit`(Radix+react-dom) /
> `lucide-react`）。barrel 一经 `import` 即被 bundler 拉全图 → 在 RN(Hermes) **不可消费**。

prototype 当时用**加法**绕开：新开 `@sigla/perps/headless` 子路径只 re-export 干净子集。但这让 repo 的核心
不变量「**`index.ts` = 该 context 的 Published Language**」（CONTEXT-MAP / 各 index.ts 头部反复声明）的
**默认门 `.` 反而是 web 污染的**，且要手维两套出口纪律（`.` 与 `/headless` 易漂移）。

## 决策

**反转每个 feature context 的出口门语义：**

1. **`.`（默认门）= 平台中立 headless Published Language**：只发布 React hook / entity / store /
   domain 函数 / 类型，**传递闭包零 web UI 栈**（`@sigla/uikit` / `@sigla/widgets` / `lucide-react` /
   `react-dom`）。这是 `apps/web` 与 `apps/mobile` **共同消费的契约门**（RN/Hermes 直接可消费）。
   注意「headless」= React-but-not-React-DOM（RN 自带 React，hook 可用；禁的是 DOM/uikit/JSX View），
   **不是**三层 React-free（那只约束 `domain/application/infrastructure`）。
2. **web JSX View 走 `@sigla/<ctx>/web` 子路径**：`ui/` 下的 web 复合组件 + 少数 web 耦合 hook
   （如 perps `useCloseAll` 经 uikit toast）从这里出。`apps/mobile` 永不 import `/web`，移动端 View 在
   `apps/mobile` 内另写，复用 `.` 门的 hook/entity/store。i18n 仍走 `./i18n`。
3. **可执行定义**：`/web` = 传递依赖 web UI 栈的出口；`.` = 其余（平台中立）。按依赖事实归类，不靠人判。
4. **空集探针强制**（`scripts/arch-headless-purity.mjs`，接入 CI）：对每个声明 `./web` 出口的包，walk 其
   `.` 门入口的传递闭包（相对 import + `@sigla/*` 工作区包跟到各自 `.` 门），命中任一 web 栈依赖即 CI 红——
   把「`.` 门被污染 → `apps/mobile` 只在 Metro 打包时才崩」这一晚而隐晦的失败模式，前移成 CI 红。
   eslint 是 per-file、不做传递图分析，抓不到这类间接污染，故必须用探针兜底（延续 ADR-0007 Addendum #2 哲学）。
5. **应用范围 = 渐进**：本 ADR 先对 **perps**（唯一 mobile 消费方）落地；其余 7 个 context 按 mobile 触达时
   懒迁（YAGNI——无 mobile 消费方的 context 不预迁）。探针自动发现新增 `./web` 出口，迁移无需改脚本。

## Considered Options

- **A 加法（prototype 现状）**：`.` 保持混合 barrel，每个要给 mobile 用的 ctx 加 `/headless` 子路径。
  零 web 改动、blast radius 最小，但 Published Language 默认门仍 web 污染、双纪律手维易漂移、
  默认门不可被探针「天然纯净」断言。**否**——把污染留在最显眼的契约门，违背 repo 自身不变量。
- **B 反转（本 ADR 选）**：`.` = headless 默认门 + `/web` 子路径。default 门天然 RN 可消费、apps/web 与
  apps/mobile 对称、可加空集探针强制纯净。代价 = perps `.` 拆分 + apps/web 改门（3 文件，机械）。
- **一次性全迁 8 ctx**：最彻底但 blast radius 最大，多数 ctx 无 mobile 消费方 → 偏离 YAGNI。**否**。

## Consequences

- **perps 出口**：`index.ts` 收窄为 headless；新增 `src/web.ts`（JSX View + `useCloseAll`）；删
  `src/headless.ts`（折回 `.`）；`package.json` exports = `.` / `./web` / `./i18n`。`useMarketMid` 因有了
  mobile 消费方而正式发布进 `.`。
- **apps/web 改门**：3 个混引 View+hook 的文件（`AccountActivityView` / `MobileTradeLayout` / `PerpSurface`）
  拆成两条 import——hook 从 `@sigla/perps`、View 从 `@sigla/perps/web`；其余 7 处纯 headless 引用不动。
- **apps/mobile**：`MarketsScreen` 从 `@sigla/perps/headless` 改引 `@sigla/perps`（默认门即 headless）。
- **lint 兼容**：`/web` 是声明的子路径出口，不触发「禁 `@sigla/*/src/*` 深 import」铁律（与 `./i18n` 同构）。
- **CI 多一道探针**：`pnpm arch:headless-purity`（已接 `.github/workflows/eslint.yml`）。
- **未决（C 阶段处理）**：perps `useCloseAll` 因 uikit toast 暂归 `/web`（含一个 web 耦合 hook，
  非纯 JSX）。移动端 close-all 属写路径（C 阶段，需 testnet QA），届时按需重构 toast 注入缝、
  考虑把该 hook 下沉回 headless `.` 门。
- **后续 context 迁移**：每个新接 mobile 的 context 重复本模式（`.` headless / `/web` JSX / 探针自动纳入）。
  真·移动 App 构建 PRD（step 3）可据此针对干净结构编写。
