# 动画与 worklet（ADR-0122 / ADR-0150）

- **动画**（ADR-0122 + ADR-0150）：**裸 `react-native-reanimated` 4，不引声明式包装库**（moti / legend-motion 均判据不过）。🔒 **按场景三分**：挂载即播/循环 ⇒ **CSS animations**（`animationName` + `animationIterationCount`）· state A→B ⇒ **CSS transitions**（`transitionProperty`）· mount/unmount ⇒ entering-exiting builder **必须模块级常量**（内联会撞 React Compiler 禁手动 memo）· 手势/滚动驱动 ⇒ worklet + shared value。
  - **禁** `ReduceMotion.Never`；reduce-motion 靠 Reanimated 默认的 `ReduceMotion.System`，**不写显式重申**。🔴 **NativeWind 动画 / 过渡类（`animate-*` / `transition-*` / `duration-*` / `ease-*` / `delay-*`）一律不准用**——css-interop 在 JS 侧跑 `withRepeat(-1)`、卸载不停，UI 线程泄漏每帧回调（SIGLA-892：32 分钟 CPU 111%）；tailwind `corePlugins` 已关（类不编译）+ ESLint `12m` error 级拦截，样板见 `src/ui/primitives/skeleton/Skeleton.tsx`

## worklet 硬约束（SIGLA-678）

- 🔴 **worklet 只能引用「已初始化」的捕获值——两种写法必炸，且 vitest 全绿**（SIGLA-678，落 ADR-0122「手势/滚动驱动 ⇒ worklet + shared value」那一档的实现约束）：worklets babel 插件把带 `"worklet"` 的函数声明改写成**源序立即求值**的 `var f = factory({…捕获值})`，捕获按值快照、闭包解构放在函数体首行。两条铁律缺一即红屏（栈在 `[UI]`，表现为下单票据滑杆一拖就崩）：
  - **① worklet 不提升，引用者必须排在被引用者之后**（[worklets babel plugin 文档](https://docs.swmansion.com/react-native-worklets/docs/worklets-babel-plugin/about/)明写 "Worklets aren't hoisted"）。写反了 ⇒ `undefined is not a function`。
  - **② 参数默认值不准读闭包捕获值**（`function f(xs = MODULE_CONST)`）：参数作用域早于函数体解构 ⇒ `Property 'MODULE_CONST' doesn't exist`。默认值改到体内取（`const list = xs ?? MODULE_CONST;`）；字面量默认值不读闭包，可留参数位。上游修法 [react-native-reanimated#10509](https://github.com/software-mansion/react-native-reanimated/pull/10509) 截至 `0.10.1` **仍是 open PR**，合入前谁写回参数位谁红屏。
  - ⚠️ **两层对单测完全隐形**：vitest 走 vite 转译不跑这个 babel 插件，纯函数数学断言在红屏期间全绿，守卫只能断言源码形态（`percentSliderMath.test.ts` 的 `describe("worklet 声明顺序（SIGLA-678）")`）。行为验证只能上设备（`verify-mobile`）——改 `src/ui/*Math.ts` / `usePercentSliderInteraction.ts` 这类 worklet 纯函数模块后**别只看测试绿**，归因链见 [SIGLA-678](https://linear.app/forsigner/issue/SIGLA-678)。

## 设备档冒烟

- 动画泄漏冒烟（量「冷启 + 逛 3 轮后静置，主线程 Reanimated 每帧回调占比 ≤ 2%」；🔴 非 SIGLA-582 口径、不进看板、不进 CI，只对 simulator 成立）：`tooling/mobile-performance/animation-leak-smoke.mjs` + ADR-0150 决策 3。
