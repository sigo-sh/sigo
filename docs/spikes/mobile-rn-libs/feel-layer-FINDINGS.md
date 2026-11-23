# 体感层批量选型 FINDINGS（SIGLA-618）

> 母票：SIGLA-606「mobile 第三方依赖准入判据与 RN 社区共识类库引入」
> 域：`apps/mobile`（原生 RN App）。RN 0.81.4 / Expo SDK 54（`expo@54.0.35`）/ `newArchEnabled: true` / Hermes /
> reanimated 4.1.1 + react-native-worklets 0.5.1 / react-native-gesture-handler 2.28 / @gorhom/bottom-sheet 5.2.14 /
> NativeWind v4 / expo-router 6 / React Compiler 已开 / 纯 CNG（`apps/mobile/ios` 被 `.gitignore`，无 `android/`）。
> 调研日：2026-09-11。所有版本号与发布日期均为当日 `npm view` 实测，非训练记忆。

---

## 一、结论摘要（五条各一行）

| # | 议题 | 结论 | 一句话理由 |
|---|---|---|---|
| 1 | 键盘 | **引** `react-native-keyboard-controller@1.18.5` | Expo SDK 54 **兼容矩阵内已 pin 此版**、零 config plugin、Expo 官方明文推荐；但**只治非-sheet 全屏表单**，sheet 内维持 gorhom `keyboardBehavior="interactive"` 不动 |
| 2 | 触觉 | **引** `expo-haptics@~15.0.8` | Expo 一方模块、双端 API 对等（Android 走 `performAndroidHapticsAsync` 而非 buzzy `Vibrator`）；**前置条件 = 先落单一门面 + Preferences 开关 + 白名单触发表**，否则必然到处乱震 |
| 3 | 下拉刷新 | **引 RN 内置 `RefreshControl`**，只上 6 处屏 | 零依赖、零判据风险；与 SIGLA-610 **正交**（FlashList v2 同样吃 `refreshing`/`onRefresh`/`refreshControl`）。WS 推送覆盖的屏一律不给 |
| 4 | 骨架屏 | **不引库**，自建 `Skeleton` 原语（首选直接用 **NativeWind 已内置的 `animate-pulse`**，零新代码） | RN skeleton 品类在 reanimated 3→4 断代上**集体掉队**：`moti` 官方只认 reanimated 2/3 且上游一年零提交、`react-native-skeleton-placeholder` / `react-native-reanimated-skeleton` 卡在 `react-native-linear-gradient` stable 无 Fabric。本仓已有两处静态骨架先例 |
| 5 | Toast | **不引 `burnt`**；自建改造 vs `react-native-toast-message` = **一个分叉，需大佬拍板**（见 §7.6） | 现有 toast 代码 **100% 自建**；`burnt` 的 `expo-module.config.json` 只有 `platforms: ["ios"]`，Android 纯 `ToastAndroid` ⇒ 判据 3 定义上不成立 + 18 个月未发版；`sonner-native` 0.25.0+ 要 worklets ≥0.6.1 而 SDK 54 钉死 0.5.1 ⇒ 只能钉 0.24.0 |

**建议落地顺序（可分批，互不阻塞）**：4 骨架原语 → 5 Toast 改造（含 severity 轴）→ 2 触觉（挂在 5 的 severity 轴上）→ 3 下拉刷新 → 1 键盘。
理由：4/5 零新依赖、改动闭合；2 依赖 5 的 severity 轴才不会散落；1 要重跑双端 QA，风险最高放最后。

---

## 二、通用前提（本仓实测事实，五条共用）

以下几条是判据的共同输入，先摆一次，后面不再重复。

**(A) Expo SDK 54 的兼容矩阵是可机读的，不靠猜。**
`node_modules/expo/bundledNativeModules.json`（`expo@54.0.35`）就是 `npx expo install` 的 pin 表。本次相关条目实测：

```
expo-haptics                      => ~15.0.8
react-native-keyboard-controller  => 1.18.5
@shopify/flash-list               => 2.0.2
@react-native-masked-view/masked-view => 0.3.2
react-native-reanimated           => ~4.1.1
react-native-worklets             => 0.5.1
react-native-gesture-handler      => ~2.28.0
burnt / sonner-native / moti / react-native-skeleton-placeholder => (不在表内)
```

**在表内 = 判据 6 天然通过**；不在表内不等于不能用，但升 SDK 时它就是单点阻塞（母票原话）。

**(B) 纯 CNG。** `apps/mobile/ios` 被 `apps/mobile/.gitignore:4` 忽略，仓库无 `android/` 目录 ⇒ 任何带原生代码的库**必须**有 config plugin 或走 autolinking，且不能要求手改原生工程。

**(C) 本仓不跑 Expo Go。** `package.json` 的 `start` 是 `expo start --dev-client`，已装 `expo-dev-client`。故「需要 development build」对本仓**不是**扣分项。

**(D) 「近 12 个月有维护活动」的判定口径**：本次沙箱无法访问 `api.github.com`（curl/gh 均失败），故以 **npm 发版时间戳**为准（`npm view <pkg> time --json`）。这是保守口径——可能低估「有 commit 但未发版」的库；但对生产依赖，**未发版的修复等于不存在**。

**(E) 数据新鲜度地图**（决定第 3 条「哪些屏该有下拉刷新」的唯一依据）：

| 数据 | 刷新机制 | 出处 |
|---|---|---|
| perps 账户摘要 / 持仓 / 挂单 / 成交 | **WS 推送**（`useAccountStream` 写 `setQueryData`）+ 断线时 5s 轮询兜底 | `contexts/perps/src/headless/hooks/account/useAccountRead.ts:30-60`（文件头注明 ADR-0015 #05） |
| mid 价 | **WS**（`MidsFeed` rAF 合帧 + per-coin selector） | `contexts/perps/src/headless/hooks/market-data/useMarketMid.ts:1-6` |
| assetCtx（24h 涨跌 / 量 / funding） | React Query `refetchInterval: 10_000` | `contexts/perps/src/headless/hooks/market-data/useAllAssetCtxs.ts:18` |
| perp 市场元数据（multiverse） | `staleTime: 60_000`，**无 refetchInterval** | `contexts/perps/src/headless/hooks/market-data/usePerpDexMultiverse.ts:21` |
| **订单历史** | **`refetchInterval: false`，且明文「不进 WS 链路」** | `contexts/perps/src/headless/hooks/account/useAccountRead.ts:66-78` |
| 成交（aggregated 变体） | `refetchInterval: false` | 同上 `:104-118` |
| 资金费历史 | WS + 断线 60s | 同上 `:82-100` |
| spot 市场 | `refetchInterval: 60_000` | `contexts/spot/src/headless/hooks/market-data/useSpotMarkets.ts:33` |
| vault 发现 | `staleTime: 60_000`，**无 refetchInterval** | `contexts/vaults/src/headless/hooks/useVaultDiscovery.ts:22` |
| validators | `staleTime: 60_000` | `contexts/staking/src/headless/hooks/useValidators.ts:14` |
| outcome universe | `refetchInterval: 30_000` | `contexts/outcome/src/headless/hooks/useOutcomeUniverse.ts:27` |

**🔴 附带发现（不在本票范围，但影响第 3 条的价值评估）**：全仓**未接** React Query 的 `focusManager` ↔ RN `AppState`（grep `focusManager` 在 `apps/mobile/src` 零命中）。React Query 的 `refetchOnWindowFocus` 在 RN 下**默认不生效**，所以 App 从后台回前台时上表里「无 refetchInterval」的那几条**不会自动重取**。这既抬高了下拉刷新的价值，也说明有一条更便宜的替代路径（约 15 行 focusManager 接线）能覆盖一半场景。建议单开一张票，见「风险与未知」。

---

## 三、逐条裁决

### 1 · 键盘：`react-native-keyboard-controller` vs 内置 `KeyboardAvoidingView`

#### 1.1 先搞清 gorhom 自带的键盘避让做到哪一步

读 `src/ui/sheetHost.tsx` / `SheetTextInput.tsx` / `SheetField.tsx` 的结论：

- `sheetHost.tsx:214-215` 单一常驻 `BottomSheetModal` 已开 `keyboardBehavior="interactive"` + `keyboardBlurBehavior="restore"`。
- `SheetTextInput.tsx` 是 `@gorhom/bottom-sheet` 的 `BottomSheetTextInput` + NativeWind `cssInterop` 的薄包装。文件头注释已把机制写死：
  > 该行为只对 `BottomSheetTextInput` 生效——只有它把 focus/blur 注册进 gorhom 内部键盘态（`shouldHandleKeyboardEvents`）。裸 TextInput → sheet 收不到 focus → 判定「键盘与我无关」→ 不上移。
- `SheetField.tsx:80` 的输入本体走 `SheetTextInput`，所以**全部 sheet 内输入的键盘避让是通的**（下单确认 / 平仓 / TP-SL / 调保证金 / 改单 / 选币搜索）。
- `sheetHost.tsx:118-121` 还有 `dismissKeyboardInSheet()` 处理长列表手势后 gorhom 跳过 keyboard restore 的边角。

gorhom 官方文档同样确认这条契约：必须用 `BottomSheetTextInput`，自定义输入要手抄 `handleOnFocus` / `handleOnBlur`。
→ <https://gorhom.dev/react-native-bottom-sheet/keyboard-handling>

**⇒ sheet 内不是痛点，是已解决的。**

#### 1.2 真正的痛点在非-sheet 的裸 `TextInput`

grep 全仓非-sheet `TextInput`（排除测试）：

| 文件:行 | 场景 | 现状 |
|---|---|---|
| `src/screens/trade/TicketPriceField.tsx:52` | **永续下单票据 · 限价** | 裸 TextInput，父 ScrollView `PerpsTradeSurface.tsx:51` 无任何避让 |
| `src/screens/trade/TicketQuantityField.tsx:34` | **下单数量** | 同上 |
| `src/screens/trade/OrderNumField.tsx:62` | 订单数值（scale / twap 等） | 同上 |
| `src/screens/trade/order-form/inputs/OrderPercentInput.tsx:26` | 百分比输入 | 同上 |
| `src/screens/trade/ChaseDistanceField.tsx:6` | 追价距离（**同一块 UI 双形态**，文件头注释：普通屏裸 TextInput / 平仓 sheet 走 `SheetTextInput`） | 同上 |
| `src/screens/transfer/TransferScreen.tsx:260` | 入金金额 | 无避让 |
| `src/screens/transfer/WithdrawForm.tsx:156` | 出金金额 / 地址 | 无避让 |
| `src/screens/markets/MarketsScreen.tsx:107` | 市场搜索框 | 在屏顶，键盘不遮 → 不是痛点 |

`PerpsTradeSurface.tsx:51-56` / `SpotTradeSurface.tsx:74` 的 ScrollView 只给了 `keyboardShouldPersistTaps="handled"` + `contentContainerClassName="pb-6"`——**没有任何键盘避让**。下单卡在盘口右侧、屏幕中下部，键盘升起即被遮。这是本条的全部收益所在。

#### 1.3 候选对照

| 判据 | `react-native-keyboard-controller` | RN 内置 `KeyboardAvoidingView` |
|---|---|---|
| 1 New Arch | ✅ `codegenConfig.type: "all"`（TurboModule + Fabric 双开）、`ios.componentProvider` 是 RN 0.80+ 新架构注册 API（解包 1.22.4 实测）；官方兼容表 1.18.0+ → RN 0.81.0+ | ✅ RN 自带 |
| 2 config plugin / 纯 JS | ✅ **无需 plugin**：解包 1.22.4 包根无 `app.plugin.js`、无 `expo-module.config.json`，纯 autolinking（podspec + gradle）；官方安装命令即 `npx expo install` | ✅ 无 |
| 3 双端对等 | ✅ 核心避让组件（`KeyboardAvoidingView` / `KeyboardAwareScrollView` / `KeyboardStickyView` / `KeyboardToolbar` / `OverKeyboardView`）双端；差异只在锦上添花（`KeyboardGestureArea` = Android 11+；`statusBarTranslucent`/`navigationBarTranslucent` = Android only；`KeyboardEffects.translucent` = iOS only） | ⚠️ RN 官方文档自己写「Android and iOS both interact with this prop differently」，Expo 文档直接说它「requires platform-specific configuration and is not very customizable」 |
| 4 近 12 个月维护 | ✅ latest **1.22.4 @ 2026-08-17**；近 12 个月 36 次发版（1.18.6 → 1.22.4），约 1.5 周一版 | ✅ 随 RN |
| 5 可退出 | ✅ 极低：`pnpm remove` + 删 `KeyboardProvider` + 重 prebuild，**零原生配置残渣**（本仓当前 `KeyboardAvoidingView` 零处，无迁移包袱） | ✅ |
| 6 SDK 54 矩阵 | ✅ **在表内，pin `1.18.5`**（见「通用前提 A」） | ✅ |

**额外强背书**：Reanimated 官方自 4.2.0 起**废弃** `useAnimatedKeyboard`，文档明文让迁到 keyboard-controller。
→ <https://docs.swmansion.com/react-native-reanimated/docs/device/useAnimatedKeyboard/>

#### 1.4 会不会和 gorhom 打架 —— 会，且必须绕开

**根因（keyboard-controller maintainer 原话，Discussion #309）**：
> "Once you wrapped your app in `KeyboardProvider` your app goes to edge-to-edge mode and default keyboard handler mechanism stops working."
→ <https://github.com/kirillzyusko/react-native-keyboard-controller/discussions/309>（该 discussion 已 resolved，maintainer 2024-10 补充「I believe now `Modal` and `react-native-bottom-sheet` can live together」）

**但这条根因在 SDK 54 上已部分失效**：Expo SDK 54 / RN 0.81 targeting Android 16 后 **edge-to-edge 强制开启、无法关闭**（`edgeToEdgeEnabled` 属性失效）。也就是说本仓 Android 端本来就在 edge-to-edge 下，`KeyboardProvider` 不再是「把你推进 edge-to-edge」的那个变量。
→ <https://expo.dev/changelog/sdk-54>

**仍 open 的相关 issue（引入前必须知道）**：

| Issue | 状态 | 日期 | 内容 |
|---|---|---|---|
| [kirillzyusko#819](https://github.com/kirillzyusko/react-native-keyboard-controller/issues/819) | **OPEN，无 maintainer 回复** | 2025-02-19 | 照官方 recipe 包了 gorhom HOC，sheet 仍不上移（gorhom 5.1.1） |
| [kirillzyusko#789](https://github.com/kirillzyusko/react-native-keyboard-controller/issues/789) | **OPEN，无 maintainer 回复** | 2025-01-30 | sheet 比键盘矮时，`KeyboardAwareScrollView` 用缓存的旧 input 位置算滚动 → 乱滚 |
| [kirillzyusko#1411](https://github.com/kirillzyusko/react-native-keyboard-controller/issues/1411) | OPEN | 2026-03-27 | 新架构 + Expo 55/RN 0.83/reanimated 4.2.1 下 `Can not attach worklet handlers`（环境非本仓） |
| [gorhom#1934](https://github.com/gorhom/react-native-bottom-sheet/issues/1934) | OPEN | 2024-09-12 | Android `adjustResize` 下 sheet 底部 TextInput 被遮（**gorhom 自身 bug，与 KC 无关**） |
| [gorhom#1453](https://github.com/gorhom/react-native-bottom-sheet/issues/1453) | — | — | `keyboardBehavior="interactive"` 在 Android 不工作（**gorhom 自身既有问题**） |

**强正面证据**：keyboard-controller 的 `FabricExample`（maintainer 自己的新架构回归环境）依赖实测为
`react-native 0.87.1 / react-native-reanimated 4.6.0 / react-native-gesture-handler 3.2.1 / @gorhom/bottom-sheet 5.2.14`
——与本仓 gorhom `^5.2.14` **同版**。两者共存是被持续测试的。
→ <https://raw.githubusercontent.com/kirillzyusko/react-native-keyboard-controller/main/FabricExample/package.json>

**官方给的 gorhom 集成 recipe 有代价**：把 `KeyboardAwareScrollView` 包成 gorhom scrollable 的 HOC，需要
`import ... from "@gorhom/bottom-sheet/src/components/bottomSheetScrollable/types"` ——**深路径 import 第三方源码**，与本仓 ADR-0063「gorhom import 只准出现在 `sheetHost.tsx`」直接冲突。
→ <https://kirillzyusko.github.io/react-native-keyboard-controller/docs/api/components/keyboard-aware-scroll-view>

#### 1.5 裁决

**引，但切成两段，第二段默认不做：**

- **第一段（做）**：装 `1.18.5`（守 Expo pin，`pnpm --filter mobile doctor` 干净）；`src/boot/RootLayout.tsx` 最外层套 `<KeyboardProvider>`，Android 显式给 `statusBarTranslucent` / `navigationBarTranslucent`（预防 [#984](https://github.com/kirillzyusko/react-native-keyboard-controller/discussions/984) / [#615](https://github.com/kirillzyusko/react-native-keyboard-controller/issues/615) 的 padding 偏移）；**只在非-sheet 全屏表单**上用 `KeyboardAwareScrollView` / `KeyboardToolbar`：`PerpsTradeSurface` / `SpotTradeSurface` / `TransferScreen` / `WithdrawForm`。
- **第二段（不做，除非第一段后仍有缺口）**：sheet 内改用 KC。理由 = sheet 内**当前是好的**，换过去要吃 #819/#789 两个 open issue + 破 ADR-0063 的 gorhom 单门约束。
- **回归必跑（双端，走 `verify-mobile`）**：`sheetHost` 动态高 sheet、`MarketPickerSheet`（`BottomSheetFlatList` + 搜索框）、`SheetField` 的 md/sm 两档、登录验证码输入、下单票据限价/数量输入。

**不引 `KeyboardAvoidingView`**：Expo 官方已明示它「适合原型」；且本仓当前零处使用，没有「先上便宜方案」的存量收益。

---

### 2 · 触觉：`expo-haptics`

#### 2.1 准入六判据

| 判据 | `expo-haptics@~15.0.8` |
|---|---|
| 1 New Arch | ✅ Expo 一方模块，SDK 54 全量支持新架构 |
| 2 config plugin | ✅ **不需要**；Android 的 `VIBRATE` 权限由模块自动注入 |
| 3 双端对等 | ✅ `impactAsync` / `notificationAsync` / `selectionAsync` **三端**（iOS / Android / Web）；另有 Android 专属 `performAndroidHapticsAsync(AndroidHaptics.*)`（22 个常量）供做原生级对齐 |
| 4 维护 | ✅ Expo 一方，随 SDK 走 |
| 5 可退出 | ✅ 若按「单一门面」落地，移除 = 删一个文件的实现体 + `pnpm remove` |
| 6 SDK 54 矩阵 | ✅ 在 `bundledNativeModules.json`，pin `~15.0.8` |

→ <https://docs.expo.dev/versions/latest/sdk/haptics/>

**双端对等的细节（这条是加分不是减分）**：Android 官方设计指南明确点名**不要**用 `VibrationEffect.createOneShot()` / `Vibrator.vibrate(long)`，那会产生「buzzy haptics」，并说「choose no haptics over buzzy haptics」；应当用 `HapticFeedbackConstants` 的语义常量（`CONFIRM` / `REJECT` / `CLOCK_TICK` / `SEGMENT_TICK` / `TOGGLE_ON/OFF` / `LONG_PRESS`）。
expo-haptics 的 `performAndroidHapticsAsync` 正是这条通道，且 Expo 文档自己也写「Android's `Vibrator` API is not recommended for implementing haptics feedback」。
→ <https://developer.android.com/develop/ui/views/haptics/haptics-principles>

#### 2.2 `PercentSlider` 的吸附逻辑在哪一层（题面要求）

- 视图 `src/ui/PercentSlider.tsx` —— 只渲染，不算。
- 手势与吸附 `src/ui/usePercentSliderInteraction.ts` —— `Gesture.Pan()` 的 `onBegin`/`onUpdate`/`onEnd` 里调 **worklet** `percentAtPosition(x, w)`（`:43-46`），它 = `snapToNotch(positionToPercent(...))`。
- 纯函数数学 `src/ui/percentSliderMath.ts`（`PERCENT_NOTCHES` / `clampPercent` / `positionToPercent` / `snapToNotch`），有 vitest 覆盖。
- 点击档位标签走 `interaction.selectNotch(t)`（`PercentSlider.tsx:95` → `usePercentSliderInteraction.ts:134`），**在 JS 线程**。

**⇒ 触觉落点**：
- **点击档位**（`selectNotch`）在 JS 线程，直接调门面即可。
- **拖拽跨档**（`onUpdate`）在 **UI 线程 worklet**，必须 `runOnJS` 且**只在档位真变了的时候**触发——需要在 worklet 里存一个 `lastNotch` shared value 做去重，否则每帧都震。这是本条最容易做错的地方，实现票必须写进 AC。

#### 2.3 裁决

**引**，但**三个前置条件必须同批落地**，否则宁可不引：

1. **单一门面**：`src/platform/haptics/`（按 `apps/mobile/AGENTS.md` 的归属判据 = 跨屏横切 → `platform/`）。对外只暴露语义 API（`hapticSuccess()` / `hapticError()` / `hapticSelection()` / `hapticImpact()`），**屏与原语里禁止直接 import `expo-haptics`**（同 ADR-0063 对 gorhom 的单门治法）。门面内部做 iOS/Android 分流 + fire-and-forget（`void`，绝不 `await`、绝不进金融写路径的 try/catch）。
2. **Preferences 开关**：`src/screens/account/PreferencesScreen.tsx` 已有 `SettingsGroup` / `SettingsRow`，`src/ui/index.ts:16` 已有 `Toggle` 原语，持久化抄 `platform/i18n/localeStore` / `platform/theme/themeState` 的 zustand + AsyncStorage 模式。默认开。
3. **白名单触发表**（下节），不在表内的动作**一律不震**。

---

## 四、触觉触发规则建议

### 4.1 三条铁律（比具体映射更重要）

- **🔒 只对「用户自己发起的动作的结果」震，绝不对被动推送震。** 他人成交、mid 跳动、盘口刷新、funding 结算、WS 重连——**一律零触觉**。交易 App 的 WS 每秒推很多帧，一旦开口子就是震动器。
- **🔒 一次用户动作只震一次。** 提交按钮按下时**不震**，只在结果落地时震。理由：签名 + 提交是异步且可能失败，提交震 + 结果震 = 双震，用户分不清哪次是「成了」。
- **🔒 高频动作用最轻档。** Android 官方：very frequent events（滚动、文本手柄）用 very subtle effects，important events（表单提交、刷新）才用 stronger effects。slider 跨档属前者。

### 4.2 映射表

现成的分类轴已经有了：`@sigla/perps` 的 `OrderFeedback.code`（`src/screens/trade/orderFeedbackText.ts:48-209` 就是照它 switch 的）。触觉挂在**同一个 code 上**，不要另造一套判断。

| 触点 | 代码落点 | severity | iOS | Android |
|---|---|---|---|---|
| 下单 / 平仓 / 反手 **完全成交** (`open.filled` / `close.filled` / `reverse.filled`) | `useMobileOrderSubmitFeedback.ts:68` `revealPending` · `positions/useMobileOrderSubmit.ts:36` | success | `notificationAsync(Success)` | `performAndroidHapticsAsync(Confirm)` |
| **部分成交 / 挂单成功 / 已接受**（`*.partial` / `*.resting` / `open.accepted` / `twap.started` / `scale.placed` / `trigger.placed`） | 同上 | info | `impactAsync(Light)` | `performAndroidHapticsAsync(Confirm)` |
| 撤单成功（单笔 / 全撤） | `useMobileCancelFeedback.ts:62` | success | `notificationAsync(Success)` | `Confirm` |
| TP/SL 提交成功 | `positions/tpsl/useMobilePositionTpslFeedback.ts:30/38/49` | success | `notificationAsync(Success)` | `Confirm` |
| **被拒 / 失败 / blocked**（`error` / `submission.unknown` / catch 分支 / 门挡下） | `useMobileOrderSubmitFeedback.ts:46,59` · `useMobileCancelFeedback.ts:43-47,67` · `MobileChaseLifecycle.tsx:131` | error | `notificationAsync(Error)` | `performAndroidHapticsAsync(Reject)` |
| 追价会话被中断 | `MobileChaseLifecycle.tsx:131` | warning | `notificationAsync(Warning)` | `Reject` |
| **PercentSlider 拖拽跨档** | `usePercentSliderInteraction.ts:114-116`（worklet，须 `lastNotch` 去重后 `runOnJS`） | — | `selectionAsync()` | `performAndroidHapticsAsync(Segment_Tick)` |
| **PercentSlider 点击档位标签** | `usePercentSliderInteraction.ts:134` `selectNotch` | — | `selectionAsync()` | `Segment_Tick` |
| 买 / 卖方向切换（`SideToggle`） | `src/ui/SideToggle.tsx` | — | `selectionAsync()` | `Toggle_On` / `Toggle_Off` |
| 布尔开关切换（`Toggle`：偏好 / 设置 / 确认行） | `src/ui/Toggle.tsx` | — | `selectionAsync()` | `Toggle_On` / `Toggle_Off` |
| **账户 sheet 切换成功**（SIGLA-2353，ADR-0286 §3-1：成功后关抽屉回到 Chats，给一次选择反馈） | `screens/account/AccountsSheet.tsx` | — | `selectionAsync()` | `Segment_Tick` |
| ~~`Stepper` 增减（杠杆 / 数量微调）~~ **已下架（SIGLA-763）**：原语与 `step` 档一并删除，± 步进按 ADR-0136 决策 5 下岗，本仓再无离散步进动作 | ~~`src/ui/Stepper.tsx`~~ | — | — | — |
| 下拉刷新**触发那一刻** | 各屏 `onRefresh` | — | `impactAsync(Light)` | `Confirm` |
| **删除 bot 落地 / 失败**（系统 action sheet 确认之后的那次删除，SIGLA-1680） | `screens/bot/chat/editor/useConfirmDeleteBot.ts` | success / error | `notificationAsync(Success)` / `notificationAsync(Error)` | `Confirm` / `Reject` |
| **Bot 对话发送 / 确认提议被受理**（输入栏发送、空对话起手提示点按即发——发送本地即落进线程，按下即结果，不另等回包，是 §4.1 第 2 条的具名例外；确认卡「Set up」/「Confirm」批准后服务端执行成功（`executed`）才震，拒绝不震，SIGLA-1681 / SIGLA-1831） | `screens/bot/chat/BotThread.tsx`（`sendMessage` · `useAnswerApproval` 的 `onSuccess`） | info | `impactAsync(Light)` | `Confirm` |
| 长按出上下文菜单 | iOS 由系统 `UIContextMenuInteraction` 自带，App 不接（接了就是一次长按两震）；Android 退化 sheet 暂未接（SIGLA-1680） | — | `impactAsync(Medium)` | `Long_Press` |

### 4.3 明确**不给**触觉的动作

| 动作 | 为什么不给 |
|---|---|
| 底部 5-tab 切换（`TabsLayout.tsx`） | 高频 + 视觉反馈（图标着色 + 字重换档）已经很强；iOS 系统 tab bar 本身不震 |
| `LineTabs` / `Segmented` 子 tab 切换 | 同上，且 History 屏一排 8 个 tab，震起来是噪音 |
| sheet 打开 / 关闭（`openSheet` / `dismissSheet`） | 转场动画本身就是反馈；且 `sheetHost` 有 replacement 队列，一次用户动作可能触发两次 dismiss → 双震 |
| 列表滚动 / 盘口刷新 / mid 跳动 | 被动推送，见铁律 1 |
| 普通按钮按下（`Btn` / `IconBtn` / `Chip`） | 会退化成「点哪都震」 |
| 输入框聚焦 / 键盘按键 | 系统键盘自带 |

### 4.4 设计出处

Apple HIG 的 feedback generator 三类语义（selection / impact / notification）与「用意图而非波形来表达」的原则：
→ <https://developer.apple.com/design/human-interface-guidelines/playing-haptics> · <https://developer.apple.com/design/human-interface-guidelines/feedback>
Android 的「less is more」「把重要度和强度挂钩」「视觉/听觉/触觉同步设计」「尊重系统触觉开关」：
→ <https://developer.android.com/develop/ui/views/haptics/haptics-principles>

---

## 五、下拉刷新的屏级清单

### 5.1 技术裁决

**引 RN 内置 `RefreshControl`。零依赖、六判据无风险。**
→ <https://reactnative.dev/docs/refreshcontrol>

**与 SIGLA-610 正交，不构成前后依赖**：FlashList v2 的官方 usage 文档写明它吃 `onRefresh`（"If provided, a standard RefreshControl will be added for 'Pull to Refresh' functionality"）、`refreshing`、以及 `refreshControl`（"When set, it overrides the default `<RefreshControl>` component built internally. **The onRefresh and refreshing props are also ignored.** Only works for vertical VirtualizedList"）——与 `FlatList` 同契约。解包 `@shopify/flash-list@2.3.2` 的 `dist/FlashListProps.d.ts` 核实签名一致（`onRefresh?: (() => void) | null | undefined` L182 / `refreshing?: boolean | null | undefined` L229）。所以先上 RefreshControl 再换 FlashList，或反过来，都不用返工。
→ <https://shopify.github.io/flash-list/docs/usage>

**⚠️ 两条要交接给 SIGLA-610 的情报（不改变本条裁决，但影响实现顺序）**：
1. **FlashList v2 是 new-arch-only**（迁移指南原文 "v2 only works on top of React Native's new architecture"）。本仓 `newArchEnabled: true` ⇒ 是加分项。
   → <https://shopify.github.io/flash-list/docs/v2-migration/>
2. 🔴 **FlashList 有一条 open issue「Refresh control indicator is not displayed on iOS」（#875）**。若 SIGLA-610 决定换 FlashList，本条第 3/4 项（Earn 两个 FlatList）要在 iOS 上实测确认刷新指示器可见，否则会做出「下拉了但没有转圈」的哑巴刷新。
   → <https://github.com/Shopify/flash-list/issues/875>
   另：FlashList v2 官方文档写「memoizing props passed to FlashList is more important in v2 compared to the previous version」——这与本仓「React Compiler 已开、默认不手写 memo」有张力，`refreshControl` 这类 element prop 尤其容易每帧新建。同样交接给 SIGLA-610。
   → <https://shopify.github.io/flash-list/docs/v2-changes/>

### 5.2 **该有**（按收益排序）

| # | 屏 / 面 | 容器 | 为什么该有 | 刷什么 |
|---|---|---|---|---|
| 1 | **History 屏 · Orders tab** | `src/screens/history/HistoryScreen.tsx:198` ScrollView | `useOrderHistory` 是全仓唯一**明文「不进 WS 链路」且 `refetchInterval: false`** 的读（`useAccountRead.ts:66-78`）。不下拉就永远不更新 | `useOrderHistory.refetch()` |
| 2 | **History 屏 · Trades tab（aggregated 子视图）** | 同上 | `useUserFills(aggregateByTime=true)` → `refetchInterval: false`（`useAccountRead.ts:117`） | 对应 query `refetch()` |
| 3 | **Earn · Vaults tab** | `src/screens/earn/VaultTab.tsx:243` FlatList | `useVaultDiscovery` 只有 `staleTime: 60_000`，**无 refetchInterval**，屏不卸载就不重取 | `useVaultDiscovery` |
| 4 | **Earn · Staking tab** | `src/screens/earn/StakingTab.tsx:215` FlatList | `useValidators` `staleTime: 60_000` 无 interval | validators + overview |
| 5 | **Vault 详情屏** | `src/screens/earn/VaultDetailScreen.tsx:186` ScrollView | 同 3 | vault detail query |
| 6 | **Portfolio 屏** | `src/screens/portfolio/PortfolioScreen.tsx:118` ScrollView | ⚠️ **严格说是伪需求**（账户走 WS 推送 + 5s 兜底）。但这是「钱在哪」的屏，给用户一个手动确认权是行业共识。**条件**：必须真触发 `refetch()`（`AccountSummarySection` 已有 `refetch` 通道，见 `AccountSummaryStatus.tsx` 的 RetryRow），**禁止**做只转圈不请求的假动画 | account summary + spot balances |

### 5.3 **不该有**（伪需求 / 会打架）

| 屏 / 面 | 不给的理由 |
|---|---|
| **Trade 屏**（`PerpsTradeSurface.tsx:51` / `SpotTradeSurface.tsx:74` ScrollView） | ① 盘口 + 账户 + mid 全是 WS 推送，下拉刷新刷不出任何新东西；② **手势冲突**：同一 ScrollView 里嵌着 `PercentSlider` 的 `Gesture.Pan()`（`usePercentSliderInteraction.ts:107`）和盘口点击，顶部下拉会和它们抢 |
| **Chart 屏**（`PerpsChartSurface.tsx:59` / `SpotChartSurface.tsx:59`） | K 线是 `react-native-webview` 跑 TradingView，WebView 吞手势；且图表自己有 interval/刷新机制 |
| **所有 sheet 内列表**（`MarketPickerSheet` / `SheetFlatList` 消费方） | 🔴 **必冲突**：`sheetHost.tsx:211` 开了 `enablePanDownToClose`，下拉刷新和「下滑关闭 sheet」是**同一个手势**。绝对不要 |
| **History 屏的 open / funding / twap / chase tab** | `useOpenOrders`（WS + 5s）、`useFundingHistory`（WS + 60s）、TWAP（10s 轮询）、chase（本地 runtime 状态）——都有自动通道 |
| **Markets 三 tab**（`PerpMarketsTab` / `SpotMarketsTab` / `OutcomesMarketsTab`） | mid 走 WS、assetCtx 10s 轮询、spot 60s 轮询、outcome 30s 轮询。唯一不自动的是 perp 市场**元数据**（`staleTime: 60s` 无 interval），但那只在「新上市 / 退市」时变——**低优先级可选项**，不进首批 |
| **Prediction 浏览面** | 60s 自动重取，且 `SurfaceStates.tsx` 已给了显式 Retry 按钮（文件注释解释了为什么必须给出路）。下拉是重复入口 |
| **Transfer / Withdraw / Receive** | 表单 + 到账态轮询（`useEmbeddedAutoDeposit` / `useCoreEvmTransfer` 15s），下拉刷新语义不成立 |
| **Preferences / AccountDetail / Notifications** | settings 类，无远端列表 |

### 5.4 实现注意

- **History 是单 ScrollView 承 8 个 tab**（`HistoryScreen.tsx:198`）。`RefreshControl` 必须**按 tab 条件挂**（非 orders/trades tab 时传 `undefined` 或 Android 的 `enabled={false}`），否则会在 WS 驱动的 tab 上给出「下拉了但什么都没发生」的空承诺。
- `refreshing` 是**受控** prop：必须由真实 query 的 `isRefetching` 驱动，不能自己 `setTimeout` 关掉（RN 官方 doc 明示）。
- 三个 Markets tab 与 Earn 两个 tab 的列表都在 tab 容器里、且 tab 屏不卸载（`useMarketListVisibility` 里有 `isFocused` 逻辑）——刷新态要跟着 tab 身份走，别串。

---

## 六、骨架屏的屏级清单

### 6.1 一条贯穿性的杀手判据：`react-native-linear-gradient` 没有 Fabric

多数 RN skeleton 库靠「masked-view + linear-gradient」做扫光。而 `react-native-linear-gradient` 的
**stable `latest` = 2.8.3（2022 年）不支持 Fabric/新架构**；Fabric 支持只在 `next` 标签的 `3.0.0-beta.2` 上。
本仓 `newArchEnabled: true` ⇒ **任何硬依赖它 stable 版的方案直接出局**。且它**不在 SDK 54 矩阵**（Expo 侧对应物是 `expo-linear-gradient@~15.0.8`）。
→ <https://github.com/react-native-linear-gradient/react-native-linear-gradient/issues/622> · <https://github.com/react-native-linear-gradient/react-native-linear-gradient/issues/575>

### 6.2 候选对照（全部出局）

| 候选 | latest / 发布日 | 判据 4（近 12 个月） | 其他致命项 | 结论 |
|---|---|---|---|---|
| `react-native-skeleton-placeholder` | 稳定版 **5.2.4 @ 2022-11-15**；此后只有 beta，最新 `6.0.0-beta.9 @ 2025-05-06`（主分支最后 commit 2022-11-15） | ❌ 稳定版 3 年未发、beta 也已 16 个月，近 12 个月零提交 | ① 5.x tarball 的 `lib/skeleton-placeholder.js` **硬 `require("react-native-linear-gradient")` + `@react-native-masked-view/masked-view`，无 expo 变体入口，换不掉** ⇒ 撞 §6.1；② `6.0.0-beta.9` 改用 `react-native-reanimated: ^3.15.1` —— **peer 锁 3.x，与本仓 4.1.7 冲突**；③ masked-view 矩阵里是 `0.3.2`，与 5.x 的 peer `^0.2.8` 不满足；④ open issue「[v6] Impossible to display something on android」（2025-03-18，仍 open） | **不引**（破判据 1 + 3 + 4 + 6） |
| `moti`（含 `moti/skeleton`） | **0.30.0 @ 2025-01-29**（仓库最后 commit 2025-03-11） | ❌ 19.5 个月未发版，近 12 个月零提交 | ① 🔴 **官方从未声明支持 reanimated 4**——moti.fyi 安装页原文「Version 2 and 3 are both compatible」，仓库 description 至今写「powered by Reanimated 3」；② 对口 issue **#391「Expo 54 and Reanimated 4.1.0 support」2025-09-11 开、至今 open、16 条评论、maintainer 零修复**；③ `peerDependencies: { "react-native-reanimated": "*" }` 是**假绿灯**——range 是 `*` 所以装得上不报错，运行时才炸；④ hard dependency `framer-motion@^6.5.1`（2022 年的 **web** 库）纯死重量 + 供应链面。**注**：`moti/skeleton` 本身用的是 `expo-linear-gradient`（实测 `build/skeleton/index.js` → `./expo`），**不踩 §6.1 的坑**——它出局是因为 reanimated 4 与维护 | **不引**（破判据 4；reanimated 4 无任何官方背书） |
| `react-native-reanimated-skeleton` | **1.6.0 @ 2025-05-13** | ❌ 16 个月未发版 | ① README 标题即「with the latest **react-native-reanimated v3**」，peerDeps `"*"` 同样是假绿灯；② peerDeps 含 `react-native-linear-gradient: "*"` ⇒ 撞 §6.1；③ README 明说 linear-gradient 不支持 Expo，**要求写 postinstall 脚本 monkey-patch node_modules 的 import 语句** | **不引**（生产壳不接受 patch node_modules） |
| `expo-skeleton-loading` | 2.0.2 @ 2026-08-16（维护活跃 ✅） | ✅ | 🔴 把 `react-native-reanimated: ~4.5.3` / `expo-linear-gradient: ~57.0.1` / `masked-view: 0.3.2` 列为 **`dependencies` 而非 `peerDependencies`** ⇒ 在 SDK 54 项目里会装出**第二份 reanimated（4.5.3）和 SDK 57 版本的 linear-gradient**。reanimated 是 native module，重复实例必炸 | **不引**（破判据 6，且是依赖声明层面的硬错） |
| `react-native-css-animations`（software-mansion-labs） | 0.1.1 @ 2025-01-22 | ❌ | 官方实验室出品，含 pulse / shimmer / spin / ping / bounce 预设；但停在 0.1.1、远早于 reanimated 4 stable | **不当依赖引**，但**值得当参考实现读** |
| **自建（NativeWind `animate-pulse` / Reanimated 4 CSS animations）** | — | ✅ | — | **✅ 采纳** |

> **品类结论**：2026 年**没有一个 RN skeleton 库同时满足「活跃维护 + 官方声明支持 reanimated 4 + 不依赖 `react-native-linear-gradient` stable」**。整个品类在 reanimated 3→4 的断代上集体掉队。这不是本仓挑剔，是生态现状。

### 6.3 为什么自建足够（而且更对）

1. **本仓已有两处骨架先例，且都是静态的、零动画**：
   - `src/screens/portfolio/AccountSummaryStatus.tsx:13` `AccountSummarySkeleton`——纯 `View` + `bg-surface-2` / `bg-well` 色块，带 `accessibilityRole="progressbar"` + `accessibilityLiveRegion="polite"`。
   - `src/screens/trade/leverage/LeverageSheetSkeleton.tsx:35`——**同构骨架**，文件头写清了它存在的真实理由：gorhom `enableDynamicSizing` 下如果未就绪态只渲一个裸 spinner，sheet 会先开成一小条再撑开，落在开场动画途中触发二次 snap（肉眼「弹出后又顿一下」）。
   → **这两处证明：本仓骨架的价值不在 shimmer，而在「占住与就绪态一致的高度」。** 引一个 shimmer 库解决不了这个问题，自建色块就解决了。
2. **三条自建路线，按代价从低到高：**

   | 路线 | 做法 | 新依赖 | 适用 |
   |---|---|---|---|
   | **① NativeWind `animate-pulse`（首选，零代码）** | 直接在现有骨架色块上加 `className="... animate-pulse"` | **零** | 呼吸式 pulse。NativeWind v4 内置 `animate-none`/`animate-spin`/`animate-ping`/`animate-pulse`/`animate-bounce`，底层就是 reanimated，且自动生成 animated 版组件，不用手写 `Animated.View`。**reanimated 4 兼容是 NativeWind v4.2.0+ 补上的，本仓 `^4.2.5` 正好在线上** |
   | ② Reanimated 4 CSS animations | `animationName` 吃 keyframes 对象 + `animationDuration` / `animationIterationCount: 'infinite'` / `animationDirection: 'alternate'` | 零 | 要精确控制曲线 / 多段 keyframes 时 |
   | ③ shimmer 扫光 | ②/① + 一层渐变遮罩，渐变用**已在 SDK 54 矩阵内的 `expo-linear-gradient@~15.0.8`**（Expo 一方、Fabric 安全），**绝不用 `react-native-linear-gradient`** | `expo-linear-gradient` | 仅当设计稿明确要扫光 |

   ⚠️ 路线①的两条官方 caveat 照抄：native 端标注 **experimental**；且「Animations currently only work with the `style` prop」。
   → <https://www.nativewind.dev/docs/tailwind/transitions-animation/animation> · <https://docs.swmansion.com/react-native-reanimated/docs/css-animations/animation-name/>

3. **落点**：`src/ui/Skeleton.tsx`（纯视觉零业务，按 `AGENTS.md` 归属判据落 `ui/`），加进 `src/ui/index.ts` 权威清单。API 建议只有 `<Skeleton className="h-4 w-32" />` 一个盒子 + 可选 `animated`（默认 true，系统「减弱动态效果」时退化为静态）。把 `AccountSummaryStatus.tsx` / `LeverageSheetSkeleton.tsx` 的裸 `View` 色块换成它，收敛成一处。

**🔴 需大佬拍板的分叉**：**shimmer 扫光要不要做？** 只要 pulse 的话，本条**连 `expo-linear-gradient` 都不用装，纯零新增依赖**。

### 6.4 盘点：54 处 `ActivityIndicator`（生产代码，排除测试）

> 母票基线写的是 44 处——那是 charting 会话时的快照。**当日实测生产代码 54 处**（`grep -rn "<ActivityIndicator" src --include='*.tsx' | grep -v "\.test\."`）。另 `src/ui/Btn.tsx:72` 用 `ActivityIndicator` 做类型判断，不是渲染点，不计。

#### 该换骨架屏（**布局确定** —— 共 9 处 / 8 个面）

| # | file:line | 现状 | 换成 | 为什么 |
|---|---|---|---|---|
| 1 | `src/screens/markets/marketListUi.tsx:130` (`MarketListLoading`) | 居中 spinner + 文案 | 8~10 行市场行骨架 | **收益最大**：被 Perp / Spot / Outcomes **三个 tab 共用**，行高固定、每行结构一致（Coin + 价格 + ChangePill） |
| 2 | `src/screens/trade/order-book/OrderBookGroupingSelector.tsx:225` (`order-book-empty` / `order-book-switching-grouping`) | `min-h-40` 居中 spinner | 盘口档位骨架 | 行数**已知**（`useBookColumnBudget` 算出来的），切 grouping 时高频出现，闪 spinner 最刺眼 |
| 3 | `src/screens/chart/ChartRecentTradesView.tsx:84` | spinner + "Loading recent trades" | 成交行骨架 | 定宽三列（价 / 量 / 时间），行高固定 |
| 4 | `src/screens/chart/ChartFundingHistory.tsx:79` | `min-h-52` spinner + "Loading…" | 表格行骨架 | 已经在占 `min-h-52` 的高度了，换骨架零布局风险 |
| 5 | `src/screens/prediction/SurfaceStates.tsx:12` (`SurfaceLoading`) | 居中 spinner | 卡片列表骨架 | 被浏览面 4 个 surface + 详情面共用；`PredictionCardList` 卡片尺寸确定 |
| 6 | `src/screens/prediction/detail/DetailChartCard.tsx:48` | spinner | 图卡骨架（固定高矩形） | 图卡高度确定 |
| 7 | `src/screens/portfolio/PortfolioScreen.tsx:114`（`identity.address === undefined`） | `Centered` spinner + "Wallet is getting ready…" | 复用已有 `AccountSummarySkeleton` | 下一态**必然**是 `AccountSummarySection`，骨架不会骗人；现在是 spinner→骨架→内容三跳 |
| 8 | `src/screens/trade/LeverageSheet.tsx:52` / `:125` | 已是 `LeverageSheetSkeleton` + spinner overlay | 保留，只把内部色块换成 `Skeleton` 原语 | 已经是对的，只做收敛 |
| 9 | History 各 tab 当前**无** loading 态（直接空） | — | 卡片骨架 | `historyCards` 各卡尺寸确定；配合第 5 节的下拉刷新一起做 |

#### 保留 spinner（**布局不确定 / 瞬时 / 按钮内**）—— 共 45 处

**(a) 按钮内 pending（15 处）**——尺寸就是按钮，骨架无意义：
`account/EnableTradingSheet.tsx:186` · `account/LoginEmailStep.tsx:61` · `trade/CancelAllSheet.tsx:79` · `trade/order-form/confirm/ConfirmSheet.tsx:402` · `trade/positions/close/CloseAllSheet.tsx:86` · `trade/positions/close/CloseSheet.tsx:456` · `trade/positions/close/CloseSheet.tsx:549` · `trade/positions/close/MarketCloseReview.tsx:92` · `trade/positions/margin/MarginAdjustSheet.tsx:165` · `trade/positions/modify/OrderModifySheet.tsx:121` · `trade/positions/reverse/ReverseSheet.tsx:114` · `trade/positions/tpsl/PositionTpslSheetView.tsx:456` · `trade/spot/SpotOrderConfirmSheet.tsx:85` · `transfer/TransferScreen.tsx:305` · `transfer/WithdrawForm.tsx:202`

**(b) 身份 / 钱包就绪闸（9 处）**——下一态是 `authenticated` / `unauthenticated` / `LoginGate` 三选一，**布局不确定**，骨架会承诺一个可能不出现的版式：
`boot/MobileBootstrapProvider.tsx:42` · `account/AccountDetailScreen.tsx:45` · `account/AuthMethodRow.tsx:53` · `account/LoginCodeStep.tsx:58` · `portfolio/PortfolioScreen.tsx:79` · `transfer/TransferScreen.tsx:130` · `transfer/TransferScreen.tsx:140` · `transfer/WithdrawPanel.tsx:130` · `transfer/WithdrawPanel.tsx:140`

**(c) 市场未解析闸（6 处）**——整屏结构由 `market` 决定（perps vs spot、有无 HIP-3 标注），骨架同样会骗人：
`trade/PerpsTradeSurface.tsx:35` · `trade/SpotTradeSurface.tsx:44` · `chart/PerpsChartSurface.tsx:37` · `chart/SpotChartSurface.tsx:37` · `chart/kline/KlineChartHost.tsx:65` · `chart/kline/KlineChartHost.tsx:102`

**(d) sheet 容器的数据装配闸（10 处）**——这些是「数据没到就别渲 body」的闸，sheet 还没定高；只有像 `LeverageSheet` 那样**已经开了 sheet 且高度会跳**的才值得同构骨架：
`trade/OrdersCancelAllSheet.tsx:67` · `trade/order-form/settings/AccountTypeSheet.tsx:49` · `trade/order-form/settings/MarginModeSheet.tsx:35` · `trade/positions/close/PositionCloseAllSheet.tsx:52` · `trade/positions/close/PositionCloseSheet.tsx:47` · `trade/positions/margin/PositionMarginAdjustSheet.tsx:53` · `trade/positions/modify/PerpOrderModifySheet.tsx:88` · `trade/positions/reverse/PositionReverseSheet.tsx:47` · `trade/positions/tpsl/PositionTpslSheet.tsx:43` · `trade/positions/tpsl/PositionTpslSheetView.tsx`（sheet 内二级）

> 复核建议：这 10 处里如果有哪个在真机上肉眼能看到「sheet 弹出后顿一下」，就按 `LeverageSheet` 的同构骨架治，逐个用 `verify-mobile` 确认，**别批量改**。

**(e) 行内 / 瞬时 pending（5 处）**：
`trade/order-book/OrderBookGroupingSelector.tsx:89` · `:167`（grouping 选项行内） · `transfer/WithdrawPanel.tsx:224` · `transfer/ReceiveScreen.tsx:61` · `history/ChaseTab.tsx:76`

---

## 七、现有 Toast 实现盘点

### 7.1 结论：**100% 自建，零第三方**

`apps/mobile/package.json` 依赖列表中**没有任何** toast / snackbar / notification 库。母票说的「15 处 Toast 相关代码」实际是 **29 个文件**（含测试）触及同一套自建通道。

### 7.2 实现全貌（三个文件 + 一条 context 通道）

| file:line | 角色 |
|---|---|
| `src/screens/trade/toastContext.ts:6` | `export type NotifyToast = (message: string) => void` —— **契约只有一个 string，没有 severity 轴** |
| `src/screens/trade/toastContext.ts:8-10` | `TradeToastContext`，默认值是 **no-op**（未挂 Provider 时静默，不崩） |
| `src/screens/trade/toastContext.ts:12-14` | `useTradeToast()` |
| `src/screens/trade/feedback/TradeToastProvider.tsx:10-36` | **全部实现，26 行**：单条 `useState<string \| null>` + `useEffect` setTimeout **2200ms** 自动消失 + 绝对定位浮层（`absolute bottom-6 left-4 right-4`，固定 `information-circle-outline` 图标 + accent 色） |
| `src/screens/trade/orderFeedbackText.ts:44-209` | `formatOrderFeedback(i18n, fb)` —— `OrderFeedback.code` → 本地化文案（14 个 case） |
| `src/screens/trade/orderFeedbackText.ts:21-41` | 拒单原文清洗 + `classifyReject` 的 minNotional / noImmediateMatch 特化 |
| `src/boot/RootLayout.tsx:139` / `:219` | `<TradeToastProvider>` 挂 app 级，**必须包在 `BottomSheetModalProvider` 外面**（ADR-0063 决策 3：sheet body 经 `@gorhom/portal` teleport 后只看得到宿主之上的 provider） |

### 7.3 全部消费点（`useTradeToast` / `notify`，生产代码）

| file:line | 场景 |
|---|---|
| `src/screens/trade/order-form/useMobileOrderSubmitFeedback.ts:29,71` | 下单提交反馈（**两段式**：`stage()` 暂存 → `revealPending()` 发布） |
| `src/screens/trade/positions/useMobileOrderSubmit.ts:29,36,47` | 持仓动作（平仓 / 改单 / TP-SL）结果 |
| `src/screens/trade/positions/useMobileOrderSubmit.ts:62,69,71` | 写意图门挡下的提示 |
| `src/screens/trade/useMobileCancelFeedback.ts:37,43,45,47,62,67` | 撤单（门文案 + 成功 / 失败） |
| `src/screens/trade/positions/close/useMobileChaseSubmission.ts:12,17,20` | 追价平仓 |
| `src/screens/trade/positions/close/useMobileCloseAllSubmission.ts:13,20,27,42` | 全部平仓 |
| `src/screens/trade/positions/tpsl/useMobilePositionTpslFeedback.ts:12,30,38,49,58` | 持仓 TP/SL |
| `src/screens/trade/positions/modify/PerpOrderModifySheet.tsx:105,189` | 改单 |
| `src/screens/trade/positions/share/usePositionShareExport.ts:62,69,84` | 仓位分享图导出失败 |
| `src/screens/trade/chase/MobileChaseLifecycle.tsx:126,131` | 追价会话被中断 |
| `src/screens/history/ChaseTab.tsx:94,110,111` | History 屏终止追价 |

### 7.4 自建实现的**真实缺口**（这才是选型的输入）

| # | 缺口 | 证据 |
|---|---|---|
| G1 | **没有 severity 轴**。成功 / 拒单 / 门挡下三类反馈长得一模一样（同一个 `information-circle-outline` + accent 色）。用户被拒单和成交看到的是同一张脸 | `toastContext.ts:6` 契约只收 string；`TradeToastProvider.tsx:30-31` 图标与色写死 |
| G2 | **零无障碍**。浮层无 `accessibilityRole="alert"` / 无 `accessibilityLiveRegion`——读屏用户完全收不到写操作结果。对比之下同仓 `AccountSummaryStatus.tsx:102-103` 是做对了的 | `TradeToastProvider.tsx:26-32` |
| G3 | **单槽，新消息直接覆盖旧消息**，且计时器重置（`useEffect` 依赖 `[message]`）。全部平仓这类会连发多条的场景只看得到最后一条 | `TradeToastProvider.tsx:12-20` |
| G4 | **被 sheet 遮挡**，逼出了「两段式反馈」这套复杂度。`useMobileOrderSubmitFeedback` 要先 `stage()` 暂存、等 sheet 真正退出后再 `revealPending()`，否则 toast 的 2.2s 生命在遮挡层下耗尽 | `useMobileOrderSubmitFeedback.ts:25` 注释；`order-submit-feedback.integration.test.tsx:246` 有专门的回归用例 |
| G5 | 2200ms 对**长文案**（拒单原因带 HL 原文）太短 | `TradeToastProvider.tsx:18` |

### 7.5 候选对照

| 候选 | latest / 发布日 | 1 NewArch | 2 plugin/纯JS | 3 双端对等 | 4 维护 | 5 退出 | 6 SDK54 | 结论 |
|---|---|---|---|---|---|---|---|---|
| **`burnt`** | **0.13.0 @ 2025-03-10**（前一版 0.12.2 @ 2023-12-28；仓库最后 commit 2025-12-15） | ✅ README：「works with both the old & new architectures，built on top of JSI, thanks to Expo's new module system」 | 原生模块，无 config plugin（tarball 无 `plugin/`），靠 expo-modules autolinking；README「Burnt will not work in Expo Go」——本仓已在 dev client，不算阻塞 | 🔴 **定义上不成立**：解包实测 `expo-module.config.json` = `{"platforms": ["ios"], "ios": {"modules": ["BurntModule"]}}` ——**Android 侧压根没有原生模块**，纯 JS 调 `ToastAndroid`。README 原文「On iOS, it wraps SPIndicator and AlertKit. On Android, it wraps `ToastAndroid`... `Burnt.alert()` falls back to `Burnt.toast()` on Android」。⇒ iOS 拿带动画图标的 HUD，Android 拿系统灰底小黑条（无图标 / 无标题副标题分层 / 无 loading / 无主题色，Android 11+ 连位置都改不了）。三条相关 issue 全 open | ❌ **18 个月未发版**，17 个 open issue 最新停在 2025-06-18 | 中 | ❌ 不在矩阵，且 0.13.0 早于 SDK 54 半年，官方从未声明兼容 | **不引**（破判据 3 + 4） |
| **`sonner-native`** | 0.27.0 @ 2026-08-15（2026 年发了 ~15 版，1.3k star） | ✅ 0.25.0 起**强制要求新架构**（toast 高度测量改用同步 `useLayoutEffect` + `getBoundingClientRect()`） | ✅ 纯 JS，无 dependencies，无 plugin、无 prebuild | ✅ 纯 JS 自绘，两端逐像素一致（相对 burnt 的核心优势） | ✅ 很活跃 | 低-中（`toast()` + `<Toaster/>`） | ⚠️ **版本天花板**：0.25.0+ peerDep 要 `react-native-worklets ^0.6.1`（0.26.0 放宽到 `^0.6.1\|\|^0.7.0\|\|^0.8.0`），而 SDK 54 把 worklets 钉死 `0.5.1`。⇒ **只能钉 `0.24.0 @ 2026-04-01`**（解包实测：0.24.0 只 import reanimated、worklet API 只用 `runOnJS`，在 4.1.7 上仍导出；其余 5 个 peer 本仓全部满足） | **可引但须精确钉 `0.24.0`（不要 `^`）**，并接受「升 Expo SDK 前不能再升它」。**本票不推荐**，留 SDK 55 复评 |
| **`react-native-toast-message`** | **2.5.2 @ 2026-09-08**（2026 年发了 2.4.0/2.5.0/2.5.1/2.5.2） | ✅ **构造上无风险**：解包实测 `files: ["/lib"]`，包内无 `ios/`/`android/`，`dependencies` 为空，全部 import 只有 `from 'react-native'`（用 RN 内置 `Animated`） | ✅ 纯 JS，peerDeps 只有 `react` / `react-native`；Expo Go 与 dev client 均可跑 | ✅ 自绘，两端一致；README 标注 keyboard-aware、~40 kB | ✅ 很活跃 | 低（`Toast.show()` + 一个挂载点） | 不在矩阵但纯 JS 无风险；**且完全不依赖 reanimated ⇒ 对 reanimated 4 / worklets 0.5-vs-0.6 的整场混战免疫** | **过六判据**。见下方分叉 |
| **`@expo/ui`（Snackbar）** | SDK 54 上是 `~0.2.0-beta.9` | — | — | — | — | — | ❌ 解包实测 SDK 54 版 `jetpack-compose/` 组件清单里**没有 Snackbar**（Snackbar/Alert 要 SDK 55+）；文档顶部警告「currently in alpha and will frequently experience breaking changes」 | 不适用 |
| **RN `ToastAndroid`** | RN 自带 | — | — | ❌ Android only；且官方注明 **Android 11（API 30）起 gravity 对 text toast 完全无效**，「consider using snackbar or notification」 | — | — | — | 不适用 |
| **改造自建** | — | ✅ | ✅ 零依赖 | ✅ | ✅ | ✅ | ✅ | 见下方分叉 |

### 7.6 裁决

**已定死的两条**：
- 🔴 **`burnt` 不引**——Android 无原生模块、退化成裸 `ToastAndroid`，与母票「iOS + Android 双端一等」在**定义上**冲突，不是「体验差一点」。
- 🔴 **`sonner-native` 本票不引**——要为它付「钉死 0.24.0、升 SDK 前不能动」的版本冻结代价，而它并不解决本仓真正的痛点 G4（遮挡）。SDK 55 升级后再复评。

**🔴 需大佬拍板的分叉——「改造自建」vs「引 `react-native-toast-message@^2.5.2`」**：

| | 改造自建（约 60~80 行） | 引 `react-native-toast-message` |
|---|---|---|
| 与 ADR-0035（自建 ui 原语、不引组件 kit）| ✅ 一致 | ⚠️ 需 ADR-0035 让路（母票已声明 ADR-0035 可推翻，但那是**兄弟票 SIGLA-6xx 组件层裁决**的事，不该由本票顺手做） |
| G1 severity 轴 | 自己加（~20 行） | 内置 success/error/info 三型 |
| G2 无障碍 | 自己加（~5 行，抄 `AccountSummaryStatus.tsx:100-107`） | 需自己确认它有没有 |
| G3 队列 | 自己加（~25 行） | ✅ 内置 |
| G5 时长分档 | 自己加（~5 行） | ✅ 内置 `visibilityTime` |
| **G4 遮挡** | ❌ 解决不了 | ❌ **同样解决不了**（同为 JS 浮层，在同一棵树下） |
| 视觉对稿 | ✅ 已对好，不动 | 要写自定义 `config` renderer 才能还原设计稿的底部浮层 ⇒ **这个库实际退化成「队列 + 动画引擎」** |
| 新依赖 | 0 | 1（零传递依赖） |

**本文档的推荐（倾向，非定论）：改造自建**。理由：G4 两边都治不了；引库后仍要写自定义 renderer 对稿，真正白拿的只有「队列 + 时长」这两件加起来约 30 行的事；而 ADR-0035 是现行有效的裁决，推翻它应由组件层那张票统一做，不该在体感票里开一个先例。
**若大佬认为「队列/手势关闭/堆叠」值得一个依赖**，`react-native-toast-message@^2.5.2` 是本轮唯一零附加条件的候选，直接引即可。

改造清单（若走自建，作为实现票的 AC）：

1. **加 severity 轴**：`NotifyToast` 从 `(message: string) => void` 扩成 `(message: string, severity?: "success" | "error" | "warning" | "info") => void`（`severity` 可选 ⇒ 11 个现有调用点零改动，逐个补语义即可增量迁移）。图标 / 色按 severity 分档（沿用 `colors.long` / `colors.short` / `colors.accent`）。**这条同时是第 2 条触觉的挂载点**。
2. **补无障碍**：浮层加 `accessibilityRole="alert"` + `accessibilityLiveRegion`（error 用 `assertive`，其余 `polite`），抄 `AccountSummaryStatus.tsx:100-107` 的写法。
3. **消息队列**：单槽 → 短队列（最多 2~3 条堆叠或依次播放），解决 G3。
4. **时长按文案长度分档**：短文案 2200ms 不变，长文案（拒单原因）延到 4000~5000ms，解决 G5。
5. **G4（遮挡）暂不动**。两段式反馈（`stage` / `revealPending`）是已经跑通且有回归用例（`order-submit-feedback.integration.test.tsx`）的既有解；要根治得让 toast 渲染在 gorhom portal 之上，那会动 ADR-0063 定下的 provider 嵌套次序，**超出本票范围**。留给 SDK 55 复评 `sonner-native` 时一起看。
6. **落点**：保持 `src/screens/trade/feedback/`（`screens/trade/CLAUDE.md` 已把 `feedback/` 定义为「下单反馈 toast 的 Provider」）。若将来非-trade 屏也要用（`ChaseTab` 已经在跨屏用了），再按归属判据上提到 `src/platform/feedback/`——**这是个已经存在的轻微越界，报告给大佬定，本票不顺手改**。

---

## 八、关键事实与引证

### Expo / RN 官方

| # | 事实 | URL |
|---|---|---|
| E1 | Expo Haptics 全 API：`impactAsync` / `notificationAsync` / `selectionAsync` 三端；`performAndroidHapticsAsync` + `AndroidHaptics`（22 常量）Android 专属；`VIBRATE` 权限自动注入；「Android's `Vibrator` API is not recommended for implementing haptics feedback」；iOS 低电量 / 相机 / 听写时触觉失效 | <https://docs.expo.dev/versions/latest/sdk/haptics/> |
| E2 | Expo 键盘处理指南：`KeyboardAvoidingView`「excellent for prototyping, but it requires platform-specific configuration and is not very customizable」；对多输入框表单推荐 `react-native-keyboard-controller`，「a more powerful alternative」「automatically scrolls to a focused TextInput and provides native-like performance」 | <https://docs.expo.dev/guides/keyboard-handling/> |
| E3 | keyboard-controller 的 Expo SDK 文档页（SDK 54 版） | <https://docs.expo.dev/versions/v54.0.0/sdk/keyboard-controller/> |
| E4 | SDK 54 changelog：Android targeting 16 后 edge-to-edge 强制开启、`edgeToEdgeEnabled` 失效 | <https://expo.dev/changelog/sdk-54> |
| E5 | RN `RefreshControl`：`refreshing` 是受控必填；Android 专属 `colors`/`enabled`/`progressBackgroundColor`/`size`，iOS 专属 `tintColor`/`title`/`titleColor`；只能放在 ScrollView / ListView 内 | <https://reactnative.dev/docs/refreshcontrol> |
| E6 | RN `KeyboardAvoidingView` 官方文档（全文极简，未列已知局限，未 deprecate） | <https://reactnative.dev/docs/keyboardavoidingview> |
| E7 | Expo SDK 54 兼容矩阵源（本仓 `node_modules/expo/bundledNativeModules.json` 即此文件的发布态） | <https://github.com/expo/expo/blob/sdk-54/packages/expo/bundledNativeModules.json> |

### 库官方

| # | 事实 | URL |
|---|---|---|
| L1 | keyboard-controller 兼容表：Fabric 分支 1.18.0+ → RN 0.81.0+；peerDep reanimated ≥3.0.0 | <https://kirillzyusko.github.io/react-native-keyboard-controller/docs/guides/compatibility> |
| L2 | 安装需 `KeyboardProvider` 包住 App；autolinking；含原生代码需重装 pods / 重出包 | <https://kirillzyusko.github.io/react-native-keyboard-controller/docs/installation> |
| L3 | `KeyboardProvider` props（`statusBarTranslucent` / `navigationBarTranslucent` = Android only；`enabled` 只认初始值，运行时用 `useKeyboardController().setEnabled()`） | <https://kirillzyusko.github.io/react-native-keyboard-controller/docs/api/keyboard-provider> |
| L4 | gorhom 集成 recipe（`createBottomSheetScrollableComponent` HOC；需深路径 import gorhom 源码类型） | <https://kirillzyusko.github.io/react-native-keyboard-controller/docs/api/components/keyboard-aware-scroll-view> |
| L5 | `KeyboardGestureArea` = Android 11+，低版本渲染 `React.Fragment` | <https://kirillzyusko.github.io/react-native-keyboard-controller/docs/api/views/keyboard-gesture-area> |
| L6 | maintainer 的 `FabricExample` 依赖：RN 0.87.1 / reanimated 4.6.0 / RNGH 3.2.1 / **@gorhom/bottom-sheet 5.2.14** | <https://raw.githubusercontent.com/kirillzyusko/react-native-keyboard-controller/main/FabricExample/package.json> |
| L7 | gorhom keyboard handling：必须用 `BottomSheetTextInput`（"communicate internally to react to the keyboard appearance"）；自定义输入要手抄 `handleOnFocus`/`handleOnBlur` | <https://gorhom.dev/react-native-bottom-sheet/keyboard-handling> · <https://gorhom.dev/react-native-bottom-sheet/props> |
| L8 | Reanimated 官方 4.2.0 起废弃 `useAnimatedKeyboard`，明文迁移到 keyboard-controller | <https://docs.swmansion.com/react-native-reanimated/docs/device/useAnimatedKeyboard/> |
| L9 | Reanimated 4 CSS animations（`animationName` 吃 keyframes 对象 / `animationDuration` / `animationIterationCount`，Android+iOS+Web） | <https://docs.swmansion.com/react-native-reanimated/docs/css-animations/animation-name/> |
| L10 | FlashList v2 `onRefresh`（"a standard RefreshControl will be added for 'Pull to Refresh' functionality"）/ `refreshing` / `refreshControl`（overrides 内建 RefreshControl，且 onRefresh/refreshing 被忽略） | <https://shopify.github.io/flash-list/docs/usage> |
| L11 | `burnt` README：iOS 包 `SPIndicator` + `AlertKit`；**Android「it wraps `ToastAndroid` from react-native`，`Burnt.alert()` falls back to `Burnt.toast()` on Android`」**；「works with both the old & new architectures... thanks to Expo's new module system」；「Burnt will not work in Expo Go」 | <https://github.com/nandorojo/burnt> |
| L12 | keyboard-controller × gorhom 根因 discussion（maintainer 原话 + 2024-10 的「can live together」结论） | <https://github.com/kirillzyusko/react-native-keyboard-controller/discussions/309> |
| L13 | `react-native-linear-gradient` stable 2.8.3 **无 Fabric**，Fabric 只在 `next` 的 `3.0.0-beta.2` | <https://github.com/react-native-linear-gradient/react-native-linear-gradient/issues/622> · <https://github.com/react-native-linear-gradient/react-native-linear-gradient/issues/575> |
| L14 | moti 安装页「Moti requires that you install `react-native-reanimated`. **Version 2 and 3 are both compatible**」（全文无 reanimated 4 / worklets 字样）；仓库 description「powered by Reanimated 3」 | <https://moti.fyi/installation> · <https://github.com/nandorojo/moti> |
| L15 | moti open issue #391「Expo 54 and Reanimated 4.1.0 support」，2025-09-11 开、至今 open、16 条评论、无 maintainer 修复 | <https://github.com/nandorojo/moti/issues/391> |
| L16 | `react-native-skeleton-placeholder`（5.x 硬 require linear-gradient + masked-view；v6 beta 的 Android open issue） | <https://github.com/chramos/react-native-skeleton-placeholder> |
| L17 | `react-native-reanimated-skeleton`（README「with the latest react-native-reanimated **v3**」；要 postinstall monkey-patch 才能在 Expo 跑） | <https://github.com/marcuzgabriel/react-native-reanimated-skeleton> |
| L18 | `expo-skeleton-loading` 把 reanimated / expo-linear-gradient / masked-view 列为 `dependencies` 而非 peerDeps | <https://github.com/mmusaib/expo-skeleton-loading> |
| L19 | `react-native-css-animations`（SWM Labs，pulse/shimmer/spin/ping/bounce 预设，参考实现） | <https://github.com/software-mansion-labs/react-native-css-animations> |
| L20 | **NativeWind v4 内置 `animate-pulse` 等动画工具类**；caveat：native 端 experimental、「Animations currently only work with the `style` prop」 | <https://www.nativewind.dev/docs/tailwind/transitions-animation/animation> |
| L21 | NativeWind 维护者确认「Nativewind v4 and v5 both support react-native-reanimated v4」（2025-09-29） | <https://github.com/nativewind/nativewind/discussions/1529> |
| L22 | Reanimated 4 CSS animations 全家（`animationIterationCount: 'infinite'` = 「Animation will repeat forever」/ timing-function / play-state / 可动画属性白名单） | <https://docs.swmansion.com/react-native-reanimated/docs/category/css-animations/> · <https://docs.swmansion.com/react-native-reanimated/docs/guides/supported-properties/> |
| L23 | Reanimated `withRepeat(animation, numberOfReps, reverse)`，非正数（`0`/`-1`）= 无限循环 | <https://docs.swmansion.com/react-native-reanimated/docs/animations/withRepeat/> |
| L24 | `sonner-native`（0.25.0 起强制新架构；0.25.0+ peerDep worklets ≥0.6.1） | <https://github.com/gunnartorfis/sonner-native> · <https://github.com/gunnartorfis/sonner-native/blob/main/CHANGELOG.md> · <https://sonner-native.netlify.app/> |
| L25 | Expo 用预编译 worklets ⇒ 不能单独换 worklets 版本（reanimated 4.2.0 已把 peer 提到 `>=0.7.0`，说明每个 minor 都在破坏性变更） | <https://github.com/software-mansion/react-native-reanimated/discussions/8778> |
| L26 | `react-native-toast-message`（纯 JS、零 dependencies、用 RN 内置 `Animated`、keyboard-aware、~40 kB） | <https://github.com/calintamas/react-native-toast-message> |
| L27 | RN `ToastAndroid`：Android-only；**Android 11（API 30）起 gravity 对 text toast 完全无效**，官方建议改用 snackbar / notification | <https://reactnative.dev/docs/toastandroid> |
| L28 | `@expo/ui` SDK 54 文档页顶部警告「currently in alpha and will frequently experience breaking changes. It is not available in the Expo Go app」（且该版无 Snackbar） | <https://docs.expo.dev/versions/v54.0.0/sdk/ui/jetpack-compose/> |
| L29 | FlashList v2「only works on top of React Native's new architecture」；v2 是为新架构从零重写的纯 JS 方案 | <https://shopify.github.io/flash-list/docs/v2-migration/> · <https://shopify.engineering/flashlist-v2> |
| L30 | FlashList v2「memoizing props passed to FlashList is more important in v2」；open issue #875「Refresh control indicator is not displayed on iOS」 | <https://shopify.github.io/flash-list/docs/v2-changes/> · <https://github.com/Shopify/flash-list/issues/875> |

### 设计指南

| # | 事实 | URL |
|---|---|---|
| D1 | Apple HIG：feedback generator 表达**设计意图**（selection / impact / notification）而非波形；haptics 要与视觉/听觉同步，不能作为唯一反馈 | <https://developer.apple.com/design/human-interface-guidelines/playing-haptics> · <https://developer.apple.com/design/human-interface-guidelines/feedback> |
| D2 | Android Haptics 设计原则：「less is more」；用 `HapticFeedbackConstants`（`CONFIRM`/`REJECT`/`CLOCK_TICK`/`SEGMENT_TICK`/`TOGGLE_ON/OFF`/`LONG_PRESS`）；**禁用** `VibrationEffect.createOneShot()` / `Vibrator.vibrate(long)`（buzzy）；「choose no haptics over buzzy haptics」；高频事件用极轻效果，重要事件才用强效果；尊重系统触觉开关 | <https://developer.android.com/develop/ui/views/haptics/haptics-principles> |

### 本仓实测（npm，2026-09-11）

```
react-native-keyboard-controller  1.22.4  @ 2026-08-17   peer: reanimated >=3.0.0            [SDK54 pin 1.18.5]  ✅
expo-haptics                      —       随 SDK                                             [SDK54 pin ~15.0.8] ✅
react-native-toast-message        2.5.2   @ 2026-09-08   peer: react / react-native only（零 deps，无 native）   ✅
sonner-native                     0.27.0  @ 2026-08-15   peer: worklets >=0.6.1  ⚠️ 本仓 0.5.1               ❌
sonner-native                     0.24.0  @ 2026-04-01   peer: 无 worklets 约束   ← SDK54 可用的最后一版      ⚠️
expo-skeleton-loading             2.0.2   @ 2026-08-16   deps(非 peer!): reanimated ~4.5.3 / expo-linear-gradient ~57.0.1  ❌
burnt                             0.13.0  @ 2025-03-10   deps: sonner(web) + sf-symbols-typescript；expo-module.config platforms=["ios"]  ❌
react-native-reanimated-skeleton  1.6.0   @ 2025-05-13   peer: react-native-linear-gradient "*"                ❌
moti                              0.30.0  @ 2025-01-29   deps: framer-motion ^6.5.1；官方只声明 reanimated 2/3  ❌
react-native-css-animations       0.1.1   @ 2025-01-22   SWM Labs，参考实现                                     ⚠️
react-native-skeleton-placeholder 5.2.4   @ 2022-11-15   (6.0.0-beta.9 @ 2025-05-06，peer reanimated ^3.15.1)   ❌
react-native-linear-gradient      2.8.3   (stable，无 Fabric；next = 3.0.0-beta.2)                             ❌
@shopify/flash-list               2.3.2   @ 2026-06-10                                       [SDK54 pin 2.0.2]  ✅
```

本仓实测运行时版本（`node_modules`）：`react-native-reanimated 4.1.7` · `react-native-worklets 0.5.1` · `nativewind 4.2.5` ·
`react-native-svg 15.12.1` · `react-native-screens 4.16.x` · `react-native-safe-area-context 5.6.x` · `react-native-gesture-handler 2.28.x`。
**未装**任何 linear-gradient / masked-view。

---

## 九、风险与未知

### 已知风险

| # | 风险 | 影响面 | 缓解 |
|---|---|---|---|
| R1 | **keyboard-controller 单一 maintainer**（kirillzyusko）。bus factor = 1 | 键盘 | 它是 Expo 官方矩阵内的库、且 Reanimated 官方把 `useAnimatedKeyboard` 的迁移路径指向它 ⇒ 生态绑定深，弃养概率低。且退出成本本来就低 |
| R2 | `npx expo install` 装 **1.18.5**（2025-08），而 latest 是 1.22.4。升到 1.22.x 会让 `expo-doctor` 报版本偏离 | 键盘 | **按 1.18.5 落地**，不为新组件破 pin |
| R3 | gorhom × keyboard-controller 有两个 **open 且无 maintainer 回复**的 issue（#819 / #789），都在「sheet 内用 KC」这条路上 | 键盘 | 第一段落地**不碰 sheet**，从根上避开 |
| R4 | `KeyboardProvider` 一挂就是全局的，理论上会影响**所有**屏（含 sheet）的键盘行为，即便我们只在部分屏用它的组件 | 键盘 | 这是本条最大的不确定性。**必须在 iOS + Android 双端把全部 sheet 输入路径回归一遍**（`verify-mobile`）；若 Android 侧出现 sheet 不上移，用 `useKeyboardController().setEnabled(false)` 按屏禁用 |
| R5 | 触觉一旦引入，很容易被后续 PR「顺手加一处」摊开 | 触觉 | 单一门面 + 白名单表写进 ADR；门面里可以加一个 dev 期计数断言（每秒触发 > N 次就 warn） |
| R6 | PercentSlider 拖拽跨档的触觉在 **UI 线程 worklet** 里，`runOnJS` 去重写错会变成每帧震 | 触觉 | 去重逻辑写成纯函数放 `percentSliderMath.ts` 并加 vitest（该文件已有单测先例） |
| R7 | 下拉刷新在 **History 单 ScrollView 承 8 tab** 的结构上，如果全 tab 开启会给出「下拉了什么都没发生」的空承诺 | 下拉刷新 | 按 tab 条件挂 `refreshControl` |
| R8 | Portfolio 屏的下拉刷新在 WS 健康时**几乎必然是「拉了没变化」** | 下拉刷新 | 必须真 `refetch()`；可考虑刷新完成后给一条 `polite` 的「已是最新」live region，而不是静默 |
| R9 | 骨架屏换错了会比 spinner 更糟——骨架承诺一个版式，如果真实版式不同就是**闪烁跳版** | 骨架屏 | 严格守「布局确定才换」；9 处清单逐个用 `verify-mobile` 截图对照 |

### 未知 / 未验证（需要后续实测或另开票）

| # | 未知 | 建议 |
|---|---|---|
| U1 | 主线程沙箱访问不了 `api.github.com`（curl / `gh api` 均失败）；文中的 star 数 / 最近 commit 日期 / open issue 数来自 research 子 agent 的抓取（moti 最后 commit 2025-03-11、burnt 最后 commit 2025-12-15、skeleton-placeholder 主分支最后 commit 2022-11-15 等）。**npm 发版时间戳是主线程直接实测的、可复现**；GitHub 侧数字是二手 | 若某条结论要写进 ADR，用 npm 时间戳那半边作正式引证；GitHub 数字当佐证 |
| U2 | keyboard-controller 在 **Expo Go** 的可用性有两个相互矛盾的信号：SDK 54 文档页标 `inExpoGo: true`，而 keyboard-handling 指南说「requires a development build」。**本仓不跑 Expo Go（`--dev-client`），此矛盾对本票无影响**，但记在这里免得后人踩 | 不处理 |
| U3 | `KeyboardProvider` 挂上后对 **Android sheet** 的实际影响（R4）**没有本仓实测**——所有证据都是第三方 issue | 实现票第一件事就是起一个最小 spike：只挂 Provider、不改任何屏，双端跑一遍 sheet 输入，再决定后续 |
| U4 | 触觉在 **Android 低端机**上的实际手感（actuator 质量差异大，Android 文档提醒要「detect actuator quality and adapt」）未实测 | 有真机后补；`performAndroidHapticsAsync` 本身在不支持的设备上有系统级 fallback |
| U5 | **React Query `focusManager` 未接 `AppState`**（见「通用前提 E」的附带发现）。这是一条比下拉刷新更便宜、覆盖面更广的新鲜度修法，但它**不在本票范围**（本票只做选型） | 🔴 **建议单开一张 bug/improvement 票**，交大佬定优先级 |
| U6 | `useTradeToast` 已经被非-trade 屏消费（`src/screens/history/ChaseTab.tsx:94`），按 `apps/mobile/AGENTS.md` 的归属判据它该上提到 `platform/`。这是既有的轻微越界 | 报告给大佬，本票**不顺手改**（最小变更硬规则） |
| U7 | `sonner-native` 在 SDK 55（worklets ≥0.6.1）下是否真的解决 G4（遮挡）—— 它是纯 JS 浮层，很可能同样被 gorhom portal 遮挡 | SDK 55 复评时先验这一条再谈引入 |
| U8 | 骨架屏清单里的第 9 项（History 各 tab 目前**无** loading 态）属于「现在缺，不是现在错」，是否要补由产品定 | 实现票拆分时确认 |
| U9 | NativeWind 的 `animate-pulse` 在 native 端官方标注 **experimental**，且「only work with the `style` prop」——本仓骨架色块全是 `className`，NativeWind 会转成 style，理论上可行但**没有本仓实测** | 实现票第一步先在一个骨架上试 `animate-pulse`，真机双端看一眼再铺开；不行就退路线② |
| U10 | `react-native-toast-message` 的**无障碍支持（G2）没有核实**——若走「引库」分支，需先确认它的浮层带不带 `accessibilityRole="alert"` / live region，否则引了库还要自己补 | 走引库分支时先验这一条 |
| U11 | FlashList open issue #875「iOS 上刷新指示器不显示」——若 SIGLA-610 换 FlashList，本票第 3/4 项（Earn 两个列表）的下拉刷新可能变哑巴 | 已交接给 SIGLA-610；本票的 RefreshControl 先落在 `FlatList` / `ScrollView` 上，不受影响 |

### 需大佬拍板的三个分叉（汇总）

1. **§6.3** —— 骨架屏的 **shimmer 扫光要不要做**？只要 pulse 的话，本条零新增依赖（NativeWind 已内置）；要扫光才需要装 `expo-linear-gradient`。
2. **§7.6** —— Toast 走**改造自建**（本文档倾向，守 ADR-0035）还是**引 `react-native-toast-message@^2.5.2`**（唯一零附加条件的候选，但要 ADR-0035 让路，而那该由组件层那张兄弟票统一做）。
3. **§5.2 第 6 项** —— Portfolio 屏的下拉刷新：账户走 WS 推送，严格说是伪需求。给不给？给的话必须真 `refetch()`，不做假动画。
