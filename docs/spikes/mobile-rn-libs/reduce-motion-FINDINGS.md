# 减弱动效（Reduce Motion）：全仓动画现场逐条验证 — SIGLA-650

**票**：[SIGLA-650]（ADR-0122 决策 4 暴露的「从未在开启减弱动效的设备上验证过」真空白的验证票）
**日期**：2026-09-14
**基线**：Expo SDK **57.0.21** / RN **0.86.3** / reanimated **4.5.x**（本仓依赖）· expo-image **57.0.5** · `@gorhom/bottom-sheet` **5.2.14** · `react-native-pager-view` **8.0.2**
**判官**：Reanimated 官方 Accessibility 指南（<https://docs.swmansion.com/react-native-reanimated/docs/guides/accessibility/>）· 各库已装源码静态取证
**范围**：ADR-0122 决策 3 范式表覆盖的 7 个动画现场，逐条判「符合官方口径 / 偏离」。
**设备验证状态**：iOS 模拟器两态（开/关减弱动效）实测由**用户方极影**完成（录像原件在极影侧）；Android 模拟器**未验证**（本票执行中经用户指示弃做，AC 的 Android 条未闭环）。本文件结论以**代码 + 官方文档 + 三方库源码**取证为主，设备录像佐证。

> 本文是**事实 + 引证**；裁决与范式落 [ADR-0122](../../adr/0122-mobile-animation-layer-bare-reanimated-4-with-css-animations-no-declarative-wrapper.md)。ADR-0122 决策 4 说「reduce-motion 由 `ReduceMotion.System` 零代码覆盖」——**结论方向被本票证实，但范围要收窄**：只对走 reanimated 动画通道的现场成立，三条绕过该通道的第三方动画（expo-image transition / CSS animation / pager 原生动画）不受覆盖。

---

## 1. 结论摘要

| # | 现场 | 实现 | 减弱动效下实际行为 | 结论 | 缺口票 |
|---|---|---|---|---|---|
| 1 | LineTabs 下划线指示器 | `useLineTabsIndicator.ts:33,82` `withTiming(..., { duration: 180, reduceMotion: ReduceMotion.System })` | 指示器**瞬移**到目标 tab，无 180ms 过渡 | ✅ **符合官方口径** | — |
| 2 | Coin 远程 logo 淡入 | `Coin.tsx:68` expo-image `transition={100}`（原生过渡） | logo **仍 100ms 淡入** | 🔴 **偏离**（缺口） | [SIGLA-694] |
| 3 | TPSL 选择器面板 | `PositionTpslSheetView.tsx:482-493` `FadeIn/FadeOut(160)` + `SlideInDown/SlideOutDown`（无 `.reduceMotion()`） | entering **瞬间到位**；exiting **整条省略** | ✅ **符合官方口径** | — |
| 4 | Skeleton 骨架脉冲 | `Skeleton.tsx:96` NativeWind `animate-pulse` ⇒ reanimated **CSS animation** | **脉冲继续**，不受系统开关影响 | 🔴 **偏离**（缺口） | [SIGLA-695] |
| 5 | PercentSlider 手势跟随 | `usePercentSliderInteraction.ts` worklet 每帧直写 shared value | **不受影响**（非动画，无通道可关） | ✅ **符合**（未误伤） | — |
| 6 | SwipeTabs pager 换页 | `SwipeTabs.tsx:16-26,82,90` pager-view 原生动画 | 切页**仍滑动** | 🔴 **偏离**（缺口） | [SIGLA-696] |
| 7 | sheetHost 开合 | `@gorhom/bottom-sheet@5.2.14` 内部 reanimated `withSpring`/`withTiming` | sheet **瞬时**开合（无过渡） | ✅ **符合官方口径** | — |

**三条偏离 = 三条缺口票**，全部落在「**不经过 reanimated 动画通道**」的第三方动画上。ADR-0122 决策 4 的 `ReduceMotion.System` 覆盖范围 = **reanimated 自家通道**（`withX` / entering-exiting / layout），**管不到**这三条。

---

## 2. 官方口径（判官原文）

Reanimated Accessibility 指南（已核，4.x）：

- `withSpring` / `withTiming`：**立即返回 `toValue`**
- `withDecay`：立即返回当前值（含 clamp）
- `withDelay`：立即启动下一段
- **entering / keyframe / layout** 动画：瞬间到达终点
- **exiting 动画与 shared transition：整条省略**
- 默认配置 = `ReduceMotion.System`
- 🔴 **CSS animations 不在该页覆盖范围内**（页面只讲 `withX` / layout / entering-exiting / shared transition，对 CSS animations 只字未提）

---

## 3. ✅ 符合官方口径的四处

### 3.1 LineTabs 下划线指示器（#1）

`useLineTabsIndicator.ts:33` 的 `INDICATOR_TIMING` 显式带 `reduceMotion: ReduceMotion.System`（ADR-0122 决策 4 说这处是「重申默认值」，本票证实它至少**不是错的**）。`:82` 的 `withTiming(selectedIndex, INDICATOR_TIMING)` 在系统减弱动效下立即返回 `toValue` ⇒ 指示条瞬移、无过渡。

⚠️ 适用范围：此 `withTiming` 只在**没接 pager** 的裸 `LineTabs` 上生效（`useLineTabsIndicator.ts:78` `externalPosition !== undefined` 时位移归 pager，不走本路径）。裸用点：`MarketsScreen` / `HistoryScreen` / `EarnScreen` / `TradeMarketTypeTabs` / `PredictionCategoryRail`。`SwipeTabs` 场景的指示条由 `onPageScroll` 每帧直写，非动画，见 §4.4。

### 3.2 TPSL 选择器面板（#3）

`PositionTpslSheetView.tsx:482-493` 四个 builder（`FadeIn.duration(160)` / `FadeOut.duration(160)` / `SlideInDown.duration(240)` / `SlideOutDown.duration(200)`）均未挂 `.reduceMotion()` modifier ⇒ 默认 `ReduceMotion.System`。官方口径：**entering 瞬间到位、exiting 整条省略**。

⚠️ 此处是**内联 builder**（ADR-0122 决策 3 要求模块级常量，因内联会撞 React Compiler 禁手动 memo）——那是 ADR-0122 Consequences 切出的另一张实现票的事，与 reduce-motion 行为无关，本票不并案。

### 3.3 PercentSlider 手势跟随（#5）

`usePercentSliderInteraction.ts`：`Gesture.Pan().onUpdate` worklet 每帧直接写 `visualPercent.value`（`:121-128`），零 `withX` / 零 entering-exiting / 零 layout。**它不是动画**——reduce-motion 没有任何通道可以关它，系统开关对它无影响。**未误伤**。

### 3.4 sheetHost（#7）—— 🔴 票面预测被源码推翻，结论翻转

票面把 `sheetHost` 判为「大概率真缺口，不走 Reanimated 的 reduce-motion 通道」。**实测（读 `@gorhom/bottom-sheet@5.2.14` 源码）推翻该预测**：

`@gorhom/bottom-sheet/src/utilities/animate.ts`（唯一动画出口）：

```ts
export const animate = ({ point, configs, velocity = 0, overrideReduceMotion, onComplete }) => {
  'worklet';
  if (!configs) configs = ANIMATION_CONFIGS;
  // Users might have an accessibility setting to reduce motion turned on.
  // This prevents the animation from running when presenting the sheet, which results in
  // the bottom sheet not even appearing so we need to override it to ensure the animation runs.
  // configs.reduceMotion = ReduceMotion.Never;   // ← 本仓实装这一行是注释态
  if (overrideReduceMotion) configs.reduceMotion = overrideReduceMotion;
  ...
  return withTiming(point, configs, onComplete);   // iOS 走 withSpring（ANIMATION_CONFIGS 无 duration）
};
```

三条事实：

1. gorhom 开合动画**就是 reanimated 的 `withSpring`/`withTiming`**，默认配置（`constants.ts` `ANIMATION_CONFIGS`）无 `reduceMotion` 字段 ⇒ 落到默认 `ReduceMotion.System`。
2. 它想把 reduce-motion 关掉的 `configs.reduceMotion = ReduceMotion.Never` **被注释掉**（附注解释：reduce-motion 会让「sheet 压根不出现」——即开合瞬时化，故上游原想覆盖，但当前版本未启用）。
3. 本仓 `sheetHost.tsx` 未传 `overrideReduceMotion` prop（全仓 grep 零命中）。

⇒ **sheetHost 开合在减弱动效下瞬时到位、无滑动过渡，符合官方口径**。缺口**不在** gorhom 本体。如果产品上想要 sheet 保持滑动（减弱动效用户也要上下文），那是产品决策，改法 = 给 `BottomSheetModal` 传 `overrideReduceMotion={ReduceMotion.Never}`，**不在本票范围**。

---

## 4. 🔴 偏离（缺口）的三处——全部不经过 reanimated 动画通道

### 4.1 共同判据

Reanimated 的 reduce-motion 只在**它自己的动画通道**里生效：`withX`（JS/UI 线程动画）· layout · entering-exiting · shared transition。任何由**别家原生代码**驱动的动画都不在这个通道里，系统开关管不到。三条偏离全部命中「原生动画」：

### 4.2 Coin 远程 logo 淡入（#2）—— expo-image 原生 transition

`Coin.tsx:68` `transition={100}`：expo-image 的图片切换淡入是**原生过渡**（iOS SDWebImage / Android Coil 层），`expo-image@57.0.5` 的 iOS/Android 源码**零 reduce-motion 引用**（grep 命中 0）。⇒ 减弱动效下 logo 仍做 100ms 淡入。**偏离**。

语义备注：`transition` 是「切换 image source 时」的过渡，且「本会话已加载过就跳过」的概念不存在（ADR-0123 / `apps/mobile/AGENTS.md` 已记）——减弱动效下每次换 source 都会淡入。修复方向（不在本票）：`useReducedMotion()` 读系统开关，开时把 `transition` 传 0，或走 expo-image 未来自带的 reduce-motion 支持。

### 4.3 Skeleton 骨架脉冲（#4）—— reanimated CSS animation，官方指南未覆盖，源码零处理

`Skeleton.tsx:81-83` 的注释断言「系统『减弱动态效果』由 reanimated 默认的 `ReduceMotion.System` 接管（NativeWind 的 `animate-*` 落到的就是 reanimated CSS animations）」——**该断言无任何依据，且与本仓源码取证冲突**：

1. **官方指南未覆盖**：Accessibility 页只讲 `withX` / layout / entering-exiting / shared transition，对 CSS animations 只字未提（已核页面原文）。
2. **reanimated 源码零处理**：`react-native-reanimated/src/css/`（4.5.x 实装）**零处 `ReduceMotion` / `reduceMotion` / `isReducedMotionEnabled` 引用**（grep 全目录命中 0）。CSS 动画走 `ReanimatedModule.applyCSSAnimations`（`src/css/native/proxy.ts:50-58`）——原生模块直调，与 `withX` 动画的 reduce-motion 逻辑**完全分离**。
3. 全仓唯一读系统开关的点只有 `ReducedMotion.ts` / `ReducedMotionConfig.tsx` / `useReducedMotion.ts` 三个文件，**均不在 CSS 动画路径上**。

⇒ 减弱动效下 Skeleton 的 `animate-pulse` **脉冲继续**。**偏离**（缺口），且 `Skeleton.tsx` 注释断言需订正（本票已订正注释，未改行为）。

### 4.4 SwipeTabs pager 换页（#6）—— pager-view 原生动画

`SwipeTabs.tsx:16-26`：位移来自 `react-native-pager-view@8.0.2` 的**原生翻页动画**（iOS 侧是 SwiftUI `TabView` 托的 `UICollectionView` 自己的 `panGestureRecognizer`，与 RN 手势系统无关，见 SIGLA-686 的源码链取证）。`useAnimatedStyle`（`:90`）只读 `onPageScroll` 每帧事件做容器高度插值（非动画），指示条位移同样每帧直写。⇒ 切页滑动手势 + 翻页动画都由原生 scroll view 驱动，**不经 reanimated reduce-motion 通道** ⇒ 减弱动效下**仍滑动**。**偏离**（缺口）。

（与 SIGLA-686 同根：pager 原生动画与 RN 侧一切动画/手势系统隔离，reduce-motion 自然也管不到。）

---

## 5. 未覆盖 / 未做

- **Android 未验证**：本票 AC 的 Android 条（开发者选项三档 animation scale vs 无障碍「移除动画」分别试）未做——执行中经用户指示弃做。Reanimated 官方未写明它在 Android 读哪个键，本票未产出该实测结论，留待后续。
- **根级 `<ReducedMotionConfig />` 未加**（ADR-0122 决策 4 已锁，加了是改语义）；`ReduceMotion.Never` 未新增；三条缺口的**修复未做**（本票只产出证据与新票，见 §6）。
- **expo-router / 原生 stack 转场**：OS 级行为，非本仓代码，未验。
- 录像/关键帧原件在极影侧，未随本文件落盘（本文件以代码 + 文档取证为主）。

---

## 6. 缺口票（Linear，team `Sigla`）

| 缺口 | 票 | 状态 |
|---|---|---|
| expo-image `transition` 不随减弱动效 | [SIGLA-694] | 已开 |
| Skeleton CSS 动画脉冲不随减弱动效 + 注释断言订正 | [SIGLA-695] | 已开（注释订正已随 SIGLA-650 落盘） |
| pager-view 原生翻页不随减弱动效 | [SIGLA-696] | 已开 |

---

## 7. 对 ADR-0122 的回填

ADR-0122「未实测」清单 `:143` 已回填：决策 4 的 reduce-motion 主张从「推断」升级为「**部分实测**」——reanimated 自家通道（`withX` / entering-exiting）符合官方口径，但**覆盖范围收窄**为「reanimated 动画通道内」；三条第三方原生动画（expo-image / CSS animation / pager-view）不受覆盖，各开缺口票。**决策结论未改**（`ReduceMotion.System` 默认零代码覆盖仍是正确方向，只是边界要写清），如需推翻请走新 ADR。