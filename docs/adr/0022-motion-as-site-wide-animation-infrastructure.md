---
status: accepted
date: 2026-06-16
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0246-motion-tokens-seam-probe-and-reduced-motion-rules
codified_in: []
---

# Motion 作为全站动画基建（uikit seam + LazyMotion/`m` + 根 reduced-motion）

## Status

accepted（2026-06-16，移动端 Market Header 展开动画 grilling 产出）。

## 背景

`MobileMarketHeaderView`（移动端两段式行情条，ADR-0021 范畴）的 stat 网格展开/收起
此前是即时显隐（`{expanded && ...}`），无动画。要加展开/收起动画，且大佬定调
**把动画能力作为全站基建引入**（后续 drawer / 列表过渡 / 数字滚动等都要用），而非
只为这一个组件打补丁。

仓库现状：

- `motion` / `framer-motion` **全仓零依赖、零使用**——引入是新增动画库。
- uikit 已是动画/交互底座：托管 `tw-animate-css`（keyframe）、`vaul`（drawer）、
  `sonner`（toast）、`embla`（carousel）；并有 Radix Accordion（`animate-accordion-*`
  CSS 高度动画）这一现成的「展开一段内容」方案。
- pnpm **默认严格隔离 node_modules**（无 `.npmrc` / `node-linker` / `shamefully-hoist`）：
  包只能 import 自己 `package.json` 声明的依赖，根装依赖不会被 workspace 包看见。

## 决策

1. **引入 `motion@^12.40.0` 作为全站动画基建**，而非用零依赖 CSS（`grid-template-rows`
   trick）或既有 Radix Accordion 凑单个动画。
2. **物理落点 = uikit 单一 seam**：`motion` 只 pin 在 `packages/uikit/package.json`，
   新增子路径导出 `@sigla/uikit/motion`（`packages/uikit/src/motion/index.ts`）。全站
   所有 motion 用法**必须从此 seam 取**，禁直接 import `motion` / `motion/react`。
   不根装、不 pnpm catalog（seam 已使版本单点声明，catalog 是「多包各自直接声明同一
   依赖时去重」的工具，此设计恰避免多点声明）。
3. **bundle/a11y 策略 = `LazyMotion` + `m` + 根 `MotionConfig`**：`apps/web` 的 `AppRoot`
   provider 栈挂一次 `<LazyMotion features={domAnimation} strict><MotionConfig reducedMotion="user">`
   （与 `TooltipProvider` 同级 UI 层）。seam 只 re-export 轻量 `m`、`AnimatePresence`、
   `LazyMotion`、`domAnimation`、`MotionConfig`、`useReducedMotion`——**刻意不导出重量级
   `motion`**，逼消费方用 `m` 配合 features 懒加载。需要 layout 动画时再按需扩 `domMax`。
4. **纪律双护栏**：
   - **运行时**：`LazyMotion strict` 在用到 `motion`（full）组件时抛错，强制 `m`。
   - **静态**：非 uikit 包靠既有 `import-x/no-extraneous-dependencies` 自动拦
     （`motion` 只在 uikit 声明，别处直接 import 即 extraneous）；uikit 包内补一条
     `no-restricted-imports`（eslint.config.mjs §5b），除 seam 自身外禁直接 import
     `motion` / `motion/react`。
5. **首个消费点**：`MobileMarketHeaderView` 展开网格用 `AnimatePresence` + `m.div`
   （`scaleY 0↔1` + `opacity`，`transform-origin:top`，`overflow:hidden`，
   `duration 0.2 easeOut`）。chevron 翻转留既有 CSS `transition-transform`（trivial
   transform 不必并入 motion）。最初使用 `height 0↔auto`；2026-08-31 审计确认它会逐帧
   触发布局，改用合成层 transform，保留同一双向过渡语义并通过 React Doctor
   `no-layout-property-animation` 护栏。

## 为什么（real trade-off）

- **为什么引 motion 而非零依赖 CSS / 既有 accordion**：单看这一个动画，CSS
  `grid-template-rows` trick 或 Radix Accordion 都够、且零新依赖。引 motion 的正当性
  **完全来自「全站基建」这个上层目标**——后续 drawer / 列表 enter-exit / 共享布局
  动画用纯 CSS 会各写各的、难维护，motion 提供统一的声明式 enter/exit + 编排能力。
  若只为单个动画，**应当选零依赖 CSS**（本 ADR 不为单点动画背书引库）。
- **为什么收进 uikit seam 而非各包直接依赖 / 根装**：严格隔离下根装不可 import 且是
  phantom dep；各包直接依赖会版本漂移、reduced-motion 各写一遍、用法发散。单一 seam
  让版本锁一处、a11y 由根 provider 单点接管、将来换库/全局关动画只改一处——这才配称
  「基建」。uikit 本就是动画底座，子路径约定 `./ui/* ./hooks/*` 现成，归位零认知成本。
- **为什么 `LazyMotion`+`m` 而非满地 `motion.div`**：交易页性能敏感，full bundle ~34kb
  vs core+lazy 量级减半。代价是要在 app 根挂 provider + 立「全站用 `m` 不用 `motion`」
  纪律——趁只有一个消费点时立约定，`strict` + eslint 兜底防腐化。

考虑过的备选：

1. **本决策（采纳）**：motion + uikit seam + LazyMotion/`m` + 根 reduced-motion。
2. **零依赖 CSS `grid-template-rows`**：单点最优、零依赖，但不满足「全站动画基建」目标，
   后续动画需求会退化为各处手写 CSS，弃（若目标退回单点动画则应复活此项）。
3. **复用 Radix Accordion**：为「条目列表」设计，单段展开（trigger 在主行外）包裹冗余，
   且仍只是 CSS 方案、不构成基建，弃。
4. **各包直接 `dependencies: motion` / 根装**：版本漂移 + a11y 多点 + 严格隔离不可根装，弃。

## Consequences

- 技术基建实现决策，非领域术语——不进 `CONTEXT.md` / context glossary。
- uikit Published Language 扩面 1 个出口（`@sigla/uikit/motion`）；`MobileMarketHeaderView`
  是其首个消费方。
- 新增运行时纪律「全站用 `m` 不用 `motion`、features 在 app 根加载一次」，由 `LazyMotion
  strict`（运行时）+ eslint（静态）双重兜底。
- bundle 增量：core ~5kb + `domAnimation` 懒加载特性 ~15kb（按需）。
- 切换成本：将来若要换动画库或回退纯 CSS，以本 ADR 为翻案起点；因全站只经单一 seam，
  换库主要改 `@sigla/uikit/motion` 一处 + 根 provider，消费点 import 路径不变。
