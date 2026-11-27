---
status: accepted
---

# 动效体系：一份 token 刻度，Web 用 motion，移动端用 Reanimated

两端共用 `@sigo/design-tokens` 的动效刻度（`MOTION_DURATION`、`MOTION_EASING`、`MOTION_SPRING`）。Web 和桌面用 [motion](https://motion.dev/)（React 入口 `motion/react`），移动端用 `react-native-reanimated`。早先 token 注释引用的「ADR-0246」并不存在，本 ADR 补上那份依据，引用统一改成 0010。

## 为什么

- 交易与终端界面不要可见过冲。缓动的 y 值落在 [0, 1] 之间，弹簧过冲不超过 1%，由 `packages/design-tokens/src/tokens.test.ts` 把关。
- 小元素 150–300ms，整块面板最多约 400ms；循环动画单列 `pulse`。离场比进场短，不拖住用户。
- 位移和缩放的幅度很小，开了「减少动态效果」的用户只剩透明度变化。

## 决定

### 分工

| 场景                                                                | 用什么                                                                                     |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| hover、颜色、聚焦反馈、spinner、骨架                                | CSS：Tailwind `transition-*`、`animate-*`                                                  |
| Radix 浮层开关（Dialog、Popover、Tooltip、Accordion），sonner、vaul | 保持各自现有的 CSS 动画；Radix 自己控制离场时机，换成 motion 要 `forceMount`，代价大于收益 |
| 条件渲染元素的进出场（列表增删、横幅、视图切换）                    | motion：`AnimatePresence` + `m.*` + `presence` 预设                                        |
| 布局动画（指示条滑动、重排、展开时邻居跟着动）                      | motion：`layout` / `layoutId`、`m.Reorder`                                                 |
| 可被打断的位移、拖拽                                                | motion 弹簧：`transitions.spring`                                                          |

### Web 运行时（`apps/web/src/ui/motion/`）

- **唯一入口**是 `index.ts`。壳、组件库和测试都从这里取，`sigo/motion` lint 规则拦截别处直接 import `motion`、`motion/*`、`framer-motion`、`motion-dom`、`motion-utils`。移动端一律不许用 motion。
- **`MotionProvider` 挂在 app 根上一次**：
  - `LazyMotion strict`：特性包（`domMax`）用动态 `import()` 加载，独立成 chunk，不进首屏。`strict` 下误用整包 `motion.*` 组件会报错，所以只导出 `m`（来自 `motion/react-m`，其中 `m.Reorder` 兼容 LazyMotion）。
  - `MotionConfig reducedMotion="user"`：跟随系统「减少动态效果」，位移与缩放跳过，透明度与颜色保留。桌面 Electron 读的就是操作系统的这项设置，不需要额外代码。
  - 默认 `transition` 取 `base` 时长加 `standard` 缓动。
- **特性包只分一档**：特性登记是全局的，懒加载后不占首屏，所以直接用 `domMax`，不为布局动画再拆一档。
- **预设**（`presets.ts`）：`transitions.{standard, enter, exit, surface, emphasized, spring}` 和 `presence.{fade, rise, scale, collapse}`，全部由 token 推导。`sigo/motion` 拦截 web 代码在 `transition` 里写 `duration`、`delay`、`ease`、`stiffness`、`damping`、`mass`、`bounce`、`visualDuration` 字面量；目标值（如 `y: 4`）不拦。`useAnimate` 返回的 `animate()` 第三个参数不在 lint 范围内，靠 review 把关。

### CSS 的减少动态效果

`apps/web/src/ui/styles/reduced-motion.css`：在 `prefers-reduced-motion: reduce` 下，transition 和 animation 压到 0.01ms，循环动画只跑一轮，停在终态。不用 `animation: none`，因为 Radix 要等 `animationend` 才卸载浮层。`animate-spin` 豁免：spinner 表示「正在进行」，属于 WCAG 2.3.3 允许的必要动画。

### 测试

- **Vitest**：`ui/testing/setup.ts` 设 `MotionGlobalConfig.skipAnimations`，动画瞬间到终态，`AnimatePresence` 离场立即卸载。需要 provider 的测试渲染 `<MotionProvider skipAnimations>`。
- **Playwright**：全局 `reducedMotion: "reduce"`。Electron 不接受 `use` 选项，`desktop-fixture.ts` 给每个窗口调 `emulateMedia`。Chromium 的 `--force-prefers-reduced-motion` 开关在 Electron 里实测无效，所以不用它。`motion.spec.ts` 用两种媒体偏好核对 CSS 降级和特性包懒加载。
- **首屏体积**：`apps/web` 构建产出 Vite manifest，`tooling/tests/web-bundle.test.mjs` 断言特性包只经动态 import 引用，入口 chunk 里没有特性代码。

### 版本

锁大版本（`^14`），升级前读 motion 的 CHANGELOG 和[升级指南](https://motion.dev/docs/react-upgrade-guide)。不使用文档里没写的 API，官方声明这类 API 可能随时变化。

## 不做

- 不把 Radix、sonner、vaul 的动画迁到 motion。
- 移动端不引入 motion。
- 不接 `AnimateView`（React 19.3 的 `ViewTransition`），等有画板需要时再评估。
