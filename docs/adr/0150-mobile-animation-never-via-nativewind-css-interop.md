---
status: accepted
date: 2026-09-28
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0150: mobile 动画不走 NativeWind / css-interop——只用 Reanimated 4 原生 CSS animation / transition，并上闸

## 状态

Accepted（2026-09-28，大佬裁定；实现随 [SIGLA-892](https://linear.app/forsigner/issue/SIGLA-892)）。

**部分 supersede**：

- [ADR-0126](./0126-mobile-third-party-dependency-admission-criteria-and-first-batch.md) §4 表「骨架屏」一行中「用 NativeWind 已内置的 `animate-pulse`」：改为 Reanimated 4 原生 CSS animation。「不引 skeleton 库」的结论不变。
- [ADR-0122](./0122-mobile-animation-layer-bare-reanimated-4-with-css-animations-no-declarative-wrapper.md) 决策 5「不加新的机器闸」：本 ADR 为「动画不走 NativeWind 类」加两道闸。决策 3 的范式表不变，本 ADR 只是把它从约定升为闸强制。

## 背景

iOS 模拟器上 `SiglaMobile` 进程 CPU 随使用时长单调上涨，跑 32 分钟后达到 111%，与当前停在哪一屏无关。

**根因**：`src/ui/Skeleton` 用的是 NativeWind 的 `animate-pulse`。`react-native-css-interop@0.2.6` 的实现方式是 `makeMutable` + `withRepeat(withSequence(...), -1)`（`dist/runtime/native/native-interop.js:344`），从 JS 线程赋给 shared value。组件卸载时 cleanup（同文件 161–167 行）只清 observable effect，**不 `cancelAnimation`**。无限动画的 `step` 每帧自我重排 `requestAnimationFrame`，被 UI runtime 的 rAF 队列一直持有。结果是每个出现过的骨架都在 UI 线程留下一条永不结束的每帧 JS 回调。

**实测**（UI runtime 给 `requestAnimationFrame` 打点，临时探针，已删）：

| 时刻 | 常驻动画 | rAF 调用/秒 |
|---|---|---|
| 冷启动 ~20s | 52 | 3,122 |
| 切 3 轮 tab，停在无骨架屏的首页 | 86 | 5,176 |
| 运行 32 分钟 | ~310 | 18,607 |

修复后同一台模拟器静置在 colors 页：CPU 从约 25% 降到 **2%**。此前被当成「debug 包底噪」的那 25%，其实也是泄漏的动画。

这不是 `Skeleton` 一处的写法问题。NativeWind 的动画 / 过渡类（`animate-*` / `transition-*` / `duration-*` / `ease-*` / `delay-*`）**全部**由 css-interop 在 JS 侧驱动。这个实现面既违反 [ADR-0122](./0122-mobile-animation-layer-bare-reanimated-4-with-css-animations-no-declarative-wrapper.md) 决策 3（循环动画走 CSS animations、禁手搓 `withRepeat`），又不在本仓可控范围内。

## 决策

### 决策 1：mobile 动画只用 Reanimated 4 原生 CSS animation / transition

循环动画写 `style.animationName`（`css.keyframes(...)` 的**模块级常量**），state 过渡写 `style.transitionProperty` 一组，载体是 `Animated.View`（NativeWind 的 `className` 照常可用，`SideToggle` / `Skeleton` 是样板）。这两类动画由原生侧驱动，随视图卸载释放，不经 UI runtime 的 JS。时长与缓动一律取 `src/ui/motionTokens.ts`。

`Skeleton` 按此迁移，关键帧与 Tailwind `pulse` 逐项对齐（50% 处 opacity .5 · 2s · `cubic-bezier(.4,0,.6,1)` · infinite），视觉不变，24 个消费点零改动。

### 决策 2：两道闸，让这条路径在 mobile 不存在

1. **硬闸**：`apps/mobile/tailwind.config.js` 的 `corePlugins` 关掉 `animation` / `transitionProperty` / `transitionDuration` / `transitionTimingFunction` / `transitionDelay`。这些类根本不编译，写了也不生效（红绿实测：旧配置编译出 5 个动画类，新配置 0 个）。
2. **提示闸**：ESLint `no-restricted-syntax`（`CSS_INTEROP_ANIMATION_SELECTORS`，挂 block `12m`，error 级）拦 `className` / `*ClassName` 属性里的字面量与模板串片段，报错信息给出正确写法。存在常量表里再引用的类名射不到，由硬闸兜底。`pnpm arch:rule-fixtures` 断言 src / app 两个桶的捕获率（红绿实测：摘掉选择器后该断言 2 项转红）。

⇒ css-interop 在本仓只剩样式编译这一个职责，动画实现面整体切掉。

### 决策 3：设备档冒烟兜住「常驻 JS 帧循环」这一类

`tooling/mobile-performance/animation-leak-smoke.mjs` 的流程：冷启动，深链逛 3 轮（tab 屏 + chart 这个 stack 屏），静置后用 macOS `sample` 采主线程，断言落在 `-[AnimationFrameQueue executeQueue:]` 的采样占比 ≤ 2%。红绿实测：回退修复时 8.9% 红，修复后 0.4–0.5% 绿。

App 零埋点：从 JS runtime 够到 UI runtime 只能走 worklets 内部 API，太脆。外部采样直接量症状，也能抓住任何来源（库或手写）的常驻帧循环，射程比本次 bug 大。口径同 render-block smoke：非 SIGLA-582 口径、不进看板、不进 CI、只对 simulator 成立。

vitest 里 reanimated 是假件，**泄漏本身没有单测接缝**。单测只守结构（`Skeleton` 走 `style.animationName`、className 不含 NativeWind 动画类），行为以冒烟为准。

## Considered Options

- **`pnpm patch` css-interop，卸载时补 `cancelAnimation`** — 否。修了泄漏，但留着一条违反 ADR-0122 的 JS 驱动动画路径，还要长期维护一个 patch。决策 2 之后这条路径没有消费者，patch 就是维护死代码。
- **升 NativeWind v5（`react-native-css`，动画交给 Reanimated 原生）** — 否，不在本次做。v5 仍是 `5.0.0-rc.0`，[ADR-0037](./0037-mobile-styling-engine-nativewind-v4-tailwind-v3.md) 记录的三道墙没有复核证据，本修复也不依赖它。决策 2 之后 v4 下已没有动画债留给 v5，届时按 ADR-0037 的前向迁移条款另开。
- **只修 `Skeleton`，不上闸** — 否。ADR-0122 决策 5「零违例不建闸」的前提被这次推翻了：违例不是没有，而是藏在第三方类名后面、review 看不出来（一行 `className="animate-pulse"` 完全正常），代价是 CPU 单调上涨。
- **在 App 里常驻一个 UI runtime rAF 计数器做回归** — 否。产品代码不带诊断埋点；外部 `sample` 已足够锐利。

## Consequences

- 改动面：`src/ui/Skeleton.tsx` · `src/ui/motionTokens.ts`（+`skeletonPulse` 时长与缓动）· `tailwind.config.js` · `eslint.config.mjs` · `scripts/arch-rule-fixtures.mjs` · `tooling/mobile-performance/`（冒烟 + 指标纯函数与单测 + 与 render-block smoke 共用的 `smoke-harness.mjs`）。
- **仍然没有覆盖的面**：手写 `withRepeat(-1)` 挂在 `makeMutable` 上且卸载不 cancel 的写法，lint 拦不住，由 ADR-0122 决策 3（禁手搓 `withRepeat`）+ 本 ADR 的冒烟兜底。
- **本次顺带发现、另案处理**：修复后 markets tab 静置仍约 30% CPU，JS 线程约一半时间在忙、GC 占比高。与动画无关，不混入本 ADR。
- **复核触发条件**：NativeWind v5 stable 且迁移 → 重评决策 2 的 corePlugins 闸（v5 的动画类是否已原生驱动）。
