---
status: accepted
date: 2026-09-05
supersedes: []
amends:
  - 0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit
  - 0037-mobile-styling-engine-nativewind-v4-tailwind-v3
superseded_by: []
amended_by:
  - 0184-design-tokens-single-source-generated-per-shell
  - 0367-mobile-status-bar-view-controller-based-theme-driven
codified_in: []
---

# 移动端主题 = 持久化 System/Light/Dark 偏好 + palette 单一 token 真相源

## Status

**accepted**（2026-09-05，SIGLA-520 实现产出，iOS 模拟器双主题截图 + kill/relaunch 实证）。

> ⚠️ **部分 superseded by [ADR-0184](./0184-design-tokens-single-source-generated-per-shell.md)**（2026-10-22）：**只取代决策 2「`palette.ts` 是 mobile 颜色的唯一真相源」**——取值改由 `packages/design-tokens` 定义、生成 `palette.generated.ts`；「className 与 imperative 两侧消费同一份」的结构不变。决策 1 / 3 / 4 / 5 不动。正文保留为当时的决策记录，不改。

**部分 supersedes [ADR-0035](./0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md) 决策 5** 的「**纯 dark**；light 主题暂缓」——light 档不再是暂缓项，两档完整对称落地。0035 决策 5 的其余部分**不变**：token 命名仍以 web `packages/uikit/src/styles/theme.css` 为权威、`long/short` 沿用仓库现名、**色盲(cb) scheme 继续暂缓**（本 ADR 不做交易配色偏好）。0035 的决策本体（自建视觉原语 / 不引组件 kit / `@gorhom/bottom-sheet`）完全不动。

**部分 supersedes [ADR-0037](./0037-mobile-styling-engine-nativewind-v4-tailwind-v3.md) 决策 4** 的「token 不在本次统一：保留 className（`tailwind.config.js`）与 inline（`colors.ts`）两套手工同步现状」——两套手工同步现状**结束**。0037 的决策本体（NativeWind v4 stable + Tailwind v3、metro transformer 分工、web 保持 Tailwind v4）完全不动。

## 背景

原生 App 在 `RootLayout` 里把 React Navigation 主题写死成 `DarkTheme`、`StatusBar style="light"`、K 线 `theme: "dark"`，`colors.ts` 只有一套 dark seed，Preferences 只有语言一项。原生用户切不了主题，OS appearance 变化也不生效。

同时，颜色有**两个真相源**：`tailwind.config.js`（className 侧）与 `colors.ts`（imperative 侧）各存一份 hex，靠人手同步——0037 决策 4 当年明确把它作为可接受的现状留了下来。补 light 档时这个欠账立刻致命：**要么改两处、要么某一侧永远停在 dark**。

## 决策

### 1. 两个概念分开：ThemePreference 持久化，ResolvedTheme 驱动渲染

`ThemePreference = "system" | "light" | "dark"` 是**用户的持久化选择**（默认 `system`，键 `sigla.mobile.theme`）；`ResolvedTheme = "light" | "dark"` 是**当前实际渲染**的主题，第三方 UI 与 imperative token 都消费它。`system` 档实时跟随 OS appearance；显式 Light/Dark 完全忽略 OS 变化。

持久值缺失 / 非法 / 读失败一律安全降级 `system` 并**照常放行 bootstrap**——主题读不回来绝不能卡住启动。反过来，hydration **完成前不放行可交互导航树**（与 locale / trade-settings 同一道门），否则会先以错误主题闪一帧。

### 2. `palette.ts` 是 mobile 颜色的唯一真相源

`src/platform/theme/palette.ts` 持 light/dark 两档**key 完全对称**的 semantic palette。两侧消费同一份：

- **className 侧**：`tailwind.config.js` 只写 `rgb(var(--color-x) / <alpha-value>)`（实心色）或 `var(--color-x)`（半透明色），**零字面色值**；变量值由 `themeVarStyles.ts` 的 NativeWind `vars()` 打在根 View 上。
- **imperative 侧**：`useThemeColors()` 直接返回当前档的 palette 对象。

护栏是 `palette.test.ts`：key 对称、值编码形态、`tailwind.config.js` 的 key 集合与 `THEME_TOKEN_NAMES` 逐字对齐、以及**「tailwind.config.js 源码里不许出现裸 hex」**——谁把色值抄回去，测试立刻红。

### 3. light 档取值：theme.css 为权威，两处受控偏离由对比度闸钉死

light 档取自 `theme.css` 的 `:root`（light 基准）。两处刻意偏离，都由 mobile 自己的消费形态决定，且都不是拍脑袋——`palette.test.ts` 对**两档**同时跑同一组对比度阈值：

1. **承载文字/图标的语义色**（accent / long / short / warning）：web light 这几档主要做填充，mobile 大量当正文与图标色用（仅 `colors.accent` 就 64 处）。保 oklch 的 hue/chroma、压 L 到「对 `surface` ≥ 4.5:1」。
2. **灰阶控件档**（surface2 / surfaceHi / border）：theme.css light 的 `--border` 与 `--background` 同为 `oklch(0.92 0 0)`（撞值），照搬会让 bg 上的行分隔线整条消失；且 web 侧已无 `--surface-2` / `--surface-hi` 槽。故 light 自建单调灰阶阶梯，保住 dark 档「越高的控件面越显眼」的语义。

### 4. 主题变化只改 presentation state

主题 store 是**模块级 zustand，不是 provider**——它不包住、更不重建账户/金融 runtime、QueryClient、WS/candle feed 或 order-ticket store。K 线走 `changeTheme` + `applyOverrides` 在**现有 chart session 内**换主题，`useKlineChartHost` 的 host 重建 effect 依赖里只放**首帧**主题快照（与 interval / chartType 同一手法），绝不让主题进重建路径——重建会换掉 `bridgeSession` 并让 candle feed 重开。

### 5. 不依赖 NativeWind 自己的 colorScheme 解析

NativeWind 支持 global.css 的 `:root` / `.dark:root` 双档变量，运行时靠 `colorScheme` observable 选档。**本 App 不用这条路**：`colorScheme.set()` 在非 test 环境只转调 `Appearance.setColorScheme()`，而 RN 的 `Appearance.setColorScheme` **不发 change 事件**（只更新缓存），interop 的 `systemColorScheme` 只能等 UIKit trait 变更绕一圈回来——主题正确性不该压在这条链上。改由我们自己的 store 经 `vars()` 打变量：随 React 树继承，被 `@gorhom/portal` teleport 到 `SheetHost` 的 sheet body 继承的是宿主处的 context，宿主在根 View 之内，故 sheet/modal 一并覆盖。

`Appearance.setColorScheme` 仍然照调，但只为**原生 chrome**（键盘、原生滚动条、系统控件）跟随；`system` 档必须清成 `null`，否则之后读不回真 OS 值。

### 6. StatusBar 与原生外观开关

状态栏样式由 app 级的 `<StatusBar style>`（expo-status-bar）单点控制——本 app 的
`UIViewControllerBasedStatusBarAppearance` 为 `false`，per-screen 的 native-stack `statusBarStyle`
是 no-op，**不要往 `screenOptions` 里加它**（加了看起来像修好，其实什么也没做）。

真正会咬人的是 `app.json` 的 `userInterfaceStyle`：它写进 Info.plist 的 `UIUserInterfaceStyle`，
钉成 `Dark` 会把整个 app 的 trait collection 锁死 ⇒ `Appearance.getColorScheme()` 恒返 `dark`、
OS appearance 变化也不再发事件 ⇒ **`system` 档在真机上永远是暗色，本能力的默认档等于没做**。
故必须是 `"automatic"`。（实证：模拟器 OS 设为 light、偏好为 `system`，改前 App 仍渲染 dark。）
`Appearance.setColorScheme` 的 window override 不受它影响，所以显式 Light/Dark 在改前也是「好的」——
只测显式两档会完美地漏掉这个 bug。

## Consequences

- Preferences 出现已本地化（16 locale 全译）、`accessibilityRole="radio"` 的 System / Light / Dark 单选；偏好跨前后台与 kill/relaunch 恢复。
- `src/platform/theme/colors.ts` 删除，98 个消费点改走 `useThemeColors()`；`tailwind.config.js` 与 `global.css` 不再持任何色值。
- 主题模块分三层，各有理由：`themePreference.ts`（纯函数，可直接单测）/ `themeState.ts`（零 RN、零 storage 依赖的发布态，故组件测试不必为「某组件读了颜色」多 mock 一层）/ `themeRuntime.ts`（RN Appearance + AsyncStorage，`themeState` 的唯一写入方）。`nativewind` 的 import 收在 `themeVarStyles.ts` 一处——它在 vitest/jsdom 下 import 即 SyntaxError。
- `startMobileThemeRuntime()` 整体包 try/finally、`markThemeHydrated` 放 finally：bootstrap 门等的就是它，
  订阅 / `setColorScheme` / storage 任何一步抛错都不能把 App 永久钉在 boot spinner 上。
- K 线的主题注入进 `onLoadEnd` 重放（与 resolution / chartType 同一道兜底）——document 加载完成前
  `injectJavaScript` 是静默 no-op，不补放就会「开图那一秒切主题 ⇒ 图表卡在旧主题」。
  网格与刻度字也收进 palette（`chartGrid` / `chartAxisText`）：web light 的网格色 `#e6e6e6`
  与 light 的 pane 底色**逐字相同**，照搬等于网格整片消失。
- 回归证据：`palette.test.ts` / `themePreference.test.ts` / `themeRuntime.test.ts` + `.maestro/sigla-520-theme-switch.devclient.yaml`（关键屏与 overlay 的双档截图 + kill/relaunch 持久化断言）。

## 不在本 ADR 范围

web 端主题行为与其 localStorage 协议；涨跌色 preset / 红绿反转 / 色盲 scheme 等交易配色偏好（0035 决策 5 的这半条继续暂缓）；金融领域模型、下单语义、WS transport 与 QueryClient 生命周期；与主题无关的 Preferences 信息架构。

⚠️ `src/screens/trade/positions/share/shareCardColors.ts` 是**分享卡专属恒定色板**（[ADR-0099](./0099-position-share-card-as-outbound-artifact.md) 对外发布物，刻意不吃 App 主题）——本 ADR 明确**不**把它接进主题体系。

## 2026-10-04 补记：主题 Maestro flow 已删

上文「回归证据」列的 `.maestro/sigla-520-theme-switch.devclient.yaml` 已于 SIGLA-947 删除（主题三档挪进 Preferences → Theme 子页后首步即红；Maestro 已冻结，见 ADR-0116 补记，不修）。回归证据剩 `palette.test.ts` / `themePreference.test.ts` / `themeRuntime.test.ts` 三份单测。
