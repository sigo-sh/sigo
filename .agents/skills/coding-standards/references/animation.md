# 动画（web motion · mobile Reanimated）

写或改任何动画前读这一份：CSS `transition` / `@keyframes` / Tailwind `animate-*`、motion 的 `m.*` / `AnimatePresence`、Reanimated 的 CSS transition / `withTiming` / entering-exiting、平滑滚动都算。

决策出处：ADR-0022（web 走 motion seam）· ADR-0122 / ADR-0150（mobile 动画层）· ADR-0246（动效 token、不过冲、减少动态效果）。

## 权威源顺序

1. **本仓约定**：本文 + 上面几份 ADR。和外部资料冲突时以本仓为准。
2. **Motion 官方文档**：API 拿不准就读页面的 Markdown 版，在文档 URL 后加 `.md`（例：`https://motion.dev/docs/react-animate-presence.md`），全站索引在 `https://motion.dev/llms.txt`。查到的示例多半写 `motion.div` / `from "motion/react"`，落代码前按下文改写。
3. **训练记忆**：最后才用。motion 的 API 改名多（framer-motion → motion，`useTransform` 的函数写法已废），记忆最容易过时。

本仓没有接 Motion 官方 MCP 和官方 skill（ADR-0246）。

## 动效口径（两壳）

- **每个动画都要说明一件事**：状态变了、两个元素有关系、或者操作有了反馈。纯装饰不做。
- **不要可见的过冲**：交易界面不回弹。缓动只用 token 里的曲线（y 都在 [0, 1]），弹簧只用 `motionSpring` 的档（过冲 ≤ 1%）。`packages/design-tokens/src/motion.test.ts` 把关。
- **时长只取 token，不写字面量**：

| 档 | ms | 用在 |
|---|---|---|
| `instant` | 100 | 几乎察觉不到的交叉淡入（logo 换图、hover 底色） |
| `fast` | 150 | 小面积淡入、按下反馈 |
| `base` | 200 | 小元素默认：指示条、chevron、一行的展开收起、浮动 label |
| `moderate` | 250 | 在轨道上滑动的开关和分段 pill、sheet 入场 |
| `slow` | 300 | 页面内较大的位移：面板滑动、列表重排 |
| `surface` | 400 | 整块面板（抽屉、全屏 sheet），UI 动画的上限 |
| `pulse` | 2000 | 无限循环的一个周期（骨架呼吸），不用于状态变化 |

- **缓动**：`standard`（元素留在屏上换状态）· `enter`（出现 / 展开）· `exit`（离开 / 收起）· `emphasized`（要「跟手」的位移：浮动 label、开关滑块、方向 pill）· `pulse`（只给循环）。
- 取值源：`packages/design-tokens/src/motion.ts`，改值后跑 `pnpm tokens:generate`。web 产物是 `theme.css` 的 `--duration-*` / `--ease-*` 和 `@sigla/uikit/motion` 的 `motionDuration`（秒）/ `motionEasing` / `motionSpring`；mobile 产物是 `platform/theme/motion.generated.ts`，组件从 `ui/foundation/motionTokens.ts` 按组件语义取。

## 减少动态效果（两壳都必须处理）

系统开了「减少动态效果」时，**关掉位移、缩放、旋转、布局和平滑滚动，保留透明度和颜色变化**。不要用一条全局 CSS 把所有动画时长归零，那会连淡入淡出一起关掉。

- **web · motion**：根部 `<MotionConfig reducedMotion="user">` 已经接管，motion 组件不用再写。
- **web · CSS**：根部的 MotionConfig 管不到 CSS。带位移的类要配 `motion-reduce:` 变体，例如 `transition-transform motion-reduce:transition-none`、`animate-spin motion-reduce:animate-none`。tw-animate-css 和 vaul 自己不处理这个设置，sonner 会处理。
- **web · 平滑滚动 / rAF**：先判断 `matchMedia("(prefers-reduced-motion: reduce)")`，开了就用 `behavior: "auto"` 或者不跑动画。参照 `TerrainCanvas.tsx`。
- **mobile · Reanimated `withTiming` / `withSpring` / entering-exiting**：默认 `ReduceMotion.System`，会自动跟随系统，不用重复写。禁止 `ReduceMotion.Never`。
- **mobile · Reanimated 4 的 CSS transition / animation**：**不会**自动跟随。用 `useReducedMotion()` 把时长置 0 或者不挂动画，照 `ui/primitives/skeleton/Skeleton.tsx` 写。
- 存量缺口清单见 ADR-0246「存量」一节。

## web：motion 写法

- **只从 `@sigla/uikit/motion` 取**：`m`、`AnimatePresence`、`MotionConfig`、`useReducedMotion`、类型和三组 token。别处 import `motion` / `motion/react` / `framer-motion`，会被 `pnpm arch:audit` 里的 motion seam 闸拦下（uikit 包内另有 ESLint 规则）。只有 `packages/uikit` 能声明 `motion` 依赖。
- **只用 `m.*`，不用 `motion.*`**：根部挂了 `<LazyMotion features={domAnimation} strict>`，用到完整的 `motion` 组件会在运行时直接报错。seam 也刻意不导出 `motion`。
- **需要 `layout` / `layoutId` / 拖拽时**：`domAnimation` 不包含这些特性，要先在 seam 里按需加载 `domMax`。这属于改动入口，先跟大佬确认。
- **写 transition**：`transition={{ duration: motionDuration.base, ease: motionEasing.enter }}`；会被打断的滑动用弹簧：`{ type: "spring", ...motionSpring.snappy }`。
- **`AnimatePresence`**：组件本身一直挂着，条件判断写在它里面；每个直接子元素要有稳定、唯一的 `key`。同一个位置换内容用 `mode="wait"`。
- **MotionValue**：渲染期间不读 `.get()`，只在 effect 或回调里读。`useTransform` 用 `(value, inputRange, outputRange)` 写法，旧的 `(value, v => …)` 函数写法已废弃。订阅用 `value.on("change", fn)`，不用 `onChange`。
- **Radix 组件加退场动画**：把 Radix 的 open 状态提到 `useState`，Radix 组件放进 `AnimatePresence`，带 `forceMount` 的那一层放在里面，用 `asChild` 套一个 `m.*` 子元素。

## web：选 CSS 还是 motion

先选能把事做好的最简单工具。

| 场景 | 用 |
|---|---|
| hover / focus 换色、class 切换引起的颜色 / 阴影 / 透明度变化 | CSS `transition`（配 token：`duration-(--duration-fast) ease-standard`） |
| 加载转圈、骨架呼吸等简单循环 | CSS `@keyframes`（记得 `motion-reduce:animate-none`） |
| 元素挂载时淡入，之后不再被打断 | CSS `@keyframes` 或 `@starting-style` |
| 元素离开 DOM 时要有动画 | motion `AnimatePresence` + `exit`（React 会立刻移除元素，CSS 来不及播） |
| 展开收起一段内容 | 优先 `@sigla/uikit` 的 `AutoHeight`；或者 `m.div` 用 `scaleY` + `opacity`（参照 `MobileMarketHeaderView`） |
| 会被反复打断的切换（买卖 pill、分段控件） | motion 弹簧（`motionSpring.snappy`），弹簧被打断时保留速度 |
| 布局变化、共享元素位移、拖拽排序 | motion `layout` / `layoutId` / `Reorder`（需要 `domMax`，先确认） |

## 性能（两壳）

- 只动 `transform`（`x` / `y` / `scale` / `rotate`）、`opacity`、`filter`、`clipPath`，这些走合成层。
- **不动 `width` / `height` / `top` / `left` / `margin` / `padding`**，它们每帧都会触发布局。react-doctor 的 `no-layout-property-animation` 是 error 级。Motion 官方推荐的 `height: 0 ↔ "auto"` 写法在本仓不用（ADR-0022 2026-08-31 的审计结论）。
  - **唯一例外**：web 全局侧栏 248↔64 的 `width` 过渡（`apps/web/src/layout/sidebar/Sidebar.tsx`）。侧栏宽度一变右侧面板必然重排，合成层方案只能把重排挤到动画首尾、表格与图表会跳一下，所以选逐帧重排（ADR-0246 Addendum 2026-11-12）。别的地方不要照抄。
- 阴影动画用 `filter: drop-shadow(...)` 代替 `box-shadow`；圆角动画用 `clipPath: inset(... round ...)` 代替 `border-radius`。
- 用 CSS 变量驱动的动画不走硬件加速，即使变量最终用在 `transform` 上。
- `will-change` 只在动画会退回主线程时加（用了 `onUpdate`、SVG 元素、每帧手动设 MotionValue），动画结束就去掉。普通的 transform / opacity 动画不用加。
- 每帧都跑的回调（rAF、`onUpdate`、指针移动、worklet）里不要新建对象，也不要用 `Object.entries` / `forEach`。
- mobile 额外约束（NativeWind 动画类全禁、entering-exiting builder 必须是模块级常量、worklet 的声明顺序）见 `apps/mobile/docs/animation/README.md`。

## 机器闸

| 闸 | 管什么 |
|---|---|
| `scripts/arch-motion-seam.mjs`（`pnpm arch:audit`） | 只有 uikit 能声明 motion；源码只能从 seam import |
| `eslint.config.mjs` §5b | uikit 包内部禁止直接 import motion |
| `LazyMotion strict` | 运行时禁止完整的 `motion` 组件 |
| `packages/design-tokens/src/motion.test.ts` | 缓动不过冲、弹簧过冲 ≤ 1%、状态类时长 ≤ 400ms |
| `pnpm tokens:check` | 生成产物和源一致 |
| react-doctor `no-layout-property-animation` | 不动布局属性 |
| ESLint 12m（mobile） | 禁止 NativeWind 动画类 |

没有机器闸的：减少动态效果的处理、动画是否有存在的理由。这两条靠本文和代码审查。

## 来源

web 部分的规则参考了 Motion 官方 ai-kit（`github.com/motiondivision/ai-kit` 的 `plugins/motion/skills/motion/best-practices/`），用本仓自己的话重写，没有拷贝原文。核对时：上游 commit `1e424943582c`，本仓 `motion@12.42.0`，2026-11-06。升级 motion 大版本时，按这两项重新核对一遍。
