---
status: accepted
date: 2026-11-06
supersedes: []
amends:
  - 0022-motion-as-site-wide-animation-infrastructure
  - 0122-mobile-animation-layer-bare-reanimated-4-with-css-animations-no-declarative-wrapper
superseded_by: []
amended_by: []
codified_in: []
---

# 0246. 动效 token 两壳共用、motion seam 改由仓库闸把守、减少动态效果写成两壳规则

Date: 2026-11-06

## Status

Accepted（2026-11-06，大佬拍板「按这个方案开工」）。修订 [ADR-0022](./0022-motion-as-site-wide-animation-infrastructure.md) 决策 4 的静态护栏；修订 [ADR-0122](./0122-mobile-animation-layer-bare-reanimated-4-with-css-animations-no-declarative-wrapper.md) 决策 3 的取值来源（mobile 时长 / 缓动 token 仍住 `ui/foundation/motionTokens.ts`，值改为引用共用刻度）。两份 ADR 的其余决策不变。

## Context

ADR-0022 立了 web 的 motion seam（`@sigla/uikit/motion`），静态护栏靠「motion 只在 uikit 声明 ⇒ 别处 import 即 `import-x/no-extraneous-dependencies`」。`b2d3ca38e2` 给 `packages/widgets` 也加了 `motion` 依赖，护栏随之失效：`BuySellToggle` 直接 `import { m } from "motion/react"`，lint 全绿。

另外三处缺口：

1. **没有动效 token**。`design-tokens` 里没有时长 / 缓动，web 的 motion 消费点各自写 `duration: 0.2`；mobile 有 `motionTokens.ts`，但取值只在 mobile 一侧，两壳同一种交互的时长不同源（mobile 方向 pill 用 250ms 加 20% 过冲的曲线去近似 web 的弹簧）。
2. **agent 写动画时没有可读的规则**。coding-standards 没有动画 reference，路由表也没有这一项；Motion API 正是训练记忆最容易过时的一类。
3. **减少动态效果只覆盖了 motion 组件**。根部 `MotionConfig reducedMotion="user"` 管不到 CSS 动画，而 web 动画的大头是 CSS（tw-animate-css、vaul 自己都不处理这个设置）；mobile 的 Reanimated 4 CSS transition 不走 `ReduceMotion.System`。

调研了 Motion 官方给 AI agent 的配套（ai-kit：`/motion` skill + `mcp.motion.dev` + `llms.txt`），结论见决策 4。

## Decision

### 1. 动效 token 两壳共用一份刻度

- 源：`packages/design-tokens/src/motion.ts`。形态对齐 W3C Design Tokens Community Group 格式：时长是 `duration` 类型 `{ value, unit: "ms" }`，缓动是 `cubicBezier` 类型 `[x1, y1, x2, y2]`。弹簧 DTCG 没有对应类型，单列 `MOTION_SPRING`，只给 web。
- 刻度：时长 `instant 100 / fast 150 / base 200 / moderate 250 / slow 300 / surface 400 / pulse 2000`；缓动 `standard / enter / exit / emphasized / pulse`；弹簧 `snappy`（stiffness 400 / damping 35，阻尼比约 0.88）。
- 产物（`pnpm tokens:generate`，`tokens:check` 把关）：
  - web：`theme.css` 的 `:root` 加 `--duration-*` / `--ease-*`，`@theme inline` 桥成 Tailwind `ease-*` utility（字面量 inline，同名 `var()` 会成环）；`packages/uikit/src/motion/tokens.generated.ts` 经 seam 导出 `motionDuration`（秒）/ `motionEasing` / `motionSpring`。
  - mobile：`apps/mobile/src/platform/theme/motion.generated.ts`，`motionTokens.ts` 按组件语义映射到档（同档不同名照旧，ADR-0122 决策 3 的「语义独立」不变）。
- 设计系统 artifact 的 `tokens.json` 本轮**不加** motion 族：artifact 的 token 格式文档不在本仓，加未知族的效果没法本地核实。

### 2. 口径：交易界面不过冲

依据 Motion 官方 best-practices 的原话：严肃界面（以股票交易为例）不要在弹簧和缓动里用过冲；小元素约 150–300ms，大面板最多约 500ms；每个动画都要表达状态变化、元素关系或操作反馈。

- 机器闸：`packages/design-tokens/src/motion.test.ts` 断言缓动的 y 在 [0, 1]、弹簧过冲 ≤ 1%、状态类时长 ≤ 400ms。
- 不加「禁 `bounce > 0`」一类的 lint：没有社区先例，属于设计取舍；token 闸加代码审查足够。

### 3. motion seam 的静态护栏改由仓库闸把守

- `scripts/arch-motion-seam.mjs`（挂进 `pnpm arch:audit`，pre-push 与 CI 同跑）：只有 `packages/uikit` 能声明 `motion`，任何 workspace 不能声明 `framer-motion`；源码只有 `packages/uikit/src/motion/**` 能 import `motion` / `motion/*` / `framer-motion`。
- 为什么不写成全局 ESLint 规则：仓库里 `no-restricted-imports` 有十几个按目录的块，flat config 里后面的块会整条覆盖前面的同名规则，一条全局 motion ban 会在 `apps/web`、`packages/widgets` 这些自带该规则的目录被静默吞掉。
- `eslint.config.mjs` §5b 的 uikit 包内规则保留（编辑器里即时报红），补上 `framer-motion`。
- `packages/widgets` 删掉 `motion` 依赖，`BuySellToggle` 改从 seam 取 `m` 和 `motionSpring.snappy`。

### 4. agent 的动画手册自己写，不装 Motion 官方 skill，不接 MCP

- 手册：`.claude/skills/coding-standards/references/animation.md`。SKILL 触发词与根 `AGENTS.md` 路由表各加一行。
- 不装官方 `/motion` skill：它教 `import from "motion/react"` 和 `motion.*`，与本仓 seam、`LazyMotion strict` 冲突；它推荐的 `height: 0 ↔ "auto"` 已被 ADR-0022 在 2026-08-31 弃用（逐帧触发布局）；它附带的 Cursor 规则对一切 CSS `transition` 触发，误伤面大。另外 ai-kit 仓库根目录没有 LICENSE 文件，只有 `packages/motion-ai/package.json` 写了 MIT，skill 文本的授权不明确，所以手册用本仓自己的话重写，标注上游 commit，不拷贝原文。
- 不接 `mcp.motion.dev`：web 只有三处用 motion，API 面很窄；官方每页都有 Markdown 版（URL 加 `.md`，2026-11-06 实测 `react.md` 返回 200 `text/markdown`）加 `llms.txt`，手册写明「拿不准就读这些」即可，不必多一个外部服务和每人一次的授权。以后要做共享元素切换、拖拽排序这类复杂动画，再在项目 `.mcp.json` 里加。
- 权威源顺序：本仓约定 > Motion 官方文档 > 训练记忆。

### 5. 减少动态效果是两壳规则

- 关掉位移、缩放、旋转、布局和平滑滚动，保留透明度和颜色变化（与 motion `reducedMotion="user"` 的行为一致）。不用全局 CSS 把所有动画时长归零。
- web CSS 用 `motion-reduce:` 变体；平滑滚动 / rAF 先判 `matchMedia`。
- mobile：Reanimated 的 `withX` / entering-exiting 默认 `ReduceMotion.System`，不用重复写；Reanimated 4 的 CSS transition / animation 要用 `useReducedMotion()` 自己守（`Skeleton.tsx` 是样板）。
- 存量本轮**只审计不修**：web P1 26 处（其中 6 处是加载转圈 / 骨架）、mobile P1 10 处。修起来最省的位置：uikit `overlay-shell.ts` 的 `OVERLAY_ANIMATION_CLASS`（一处覆盖六类浮层）、dialog / sheet / select / tooltip 的类、vaul 抽屉；mobile `SideToggle` / `Field` / `Toggle` 三处 CSS transition。修哪些由大佬另行定票。

## Consequences

- 迁移改了观感：web 三个 motion 消费点数值不变（150ms / 200ms 的 `easeOut` 与 `enter` 同值，弹簧参数不变）。mobile 时长就近对齐刻度：`fade` 160→150、`indicator` 180→200、`fieldLabel` 180→200、`sheetEnter` 240→250；`sideToggle`（原 20% 过冲）与 `toggle`（原 5% 过冲）的缓动换成不过冲的 `emphasized`。mobile 这几处没上设备看过。
- `motionDurations.sheetExit` / `sheetEnter` 全仓没有消费方，本轮照旧映射，没删。
- `apps/web` 的 87 个 CSS 动画类文件没有迁到 token，新代码按手册取 token。
- 手册和上游会漂移：手册末尾记了核对时的上游 commit 与 `motion` 版本，升 motion 大版本时重核。

## Addendum（2026-11-12）：web 侧栏宽度过渡是布局属性动画的唯一例外

大佬要求 web 全局侧栏展开 / 收起（248↔64，⌘\ 与顶部按钮）带动画，比较三案后拍板选 A。

- **A（采用）**：aside 用 CSS `transition-[width]`，`duration-(--duration-slow)` + `ease-standard`，`motion-reduce:transition-none`；内层按目标形态定宽、aside `overflow-hidden` 裁切，过渡中不出现挤压换行的中间态。代价是 300ms 内右侧面板（含交易页图表、大表格）逐帧重排。Linear / Notion / ChatGPT / shadcn sidebar 同做法。
- **B（否决）**：侧栏 `clipPath` + 面板 `translateX`，全走合成层。面板真实宽度只能在动画首尾一次性切换，展开时表格列与图表在末尾跳一下。
- **C（否决）**：seam 引入 `domMax` 用 motion `layout`。FLIP 缩放会让面板内表格 / 图表在动画中变形，要层层加 `layout` 修正，且多约 25KB。

例外只覆盖这一处。其余位置仍按决策与 `animation.md` 不动布局属性。
