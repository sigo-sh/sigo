---
status: accepted
date: 2026-10-16
supersedes: []
amends:
  - 0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit
  - 0063-mobile-sheets-imperative-bottomsheetmodal-single-host
superseded_by: []
amended_by:
  - 0176-mobile-sheets-back-to-gorhom-with-public-config-fixes
codified_in: []
---

# mobile 全部 bottom sheet 底座 = 原生 TrueSheet 单一宿主（gorhom 退役）

## Status

**部分 superseded by [ADR-0176](./0176-mobile-sheets-back-to-gorhom-with-public-config-fixes.md)**（2026-10-16）：底座选型（决策 1、3、5、6、7）作废，TrueSheet 在 UIKit 关闭转场期间吞背后点击且修不干净；决策 2 的对外契约保留。

原状态：accepted（2026-10-16，大佬裁定：「不考虑任何历史负担，不留技术债」）。**supersede [ADR-0063](./0063-mobile-sheets-imperative-bottomsheetmodal-single-host.md)** 的底座选型（保留其「单一常驻命令式宿主 + `openSheet`/`dismissSheet`」形态）；**订正 [ADR-0035](./0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md) §决策3** 对 `@lodev09/react-native-true-sheet` 的否决理由；按 [ADR-0126](./0126-mobile-third-party-dependency-admission-criteria-and-first-batch.md) 决策 2 登记第③态准入。

落地分两票：[SIGLA-1445](https://linear.app/forsigner/issue/SIGLA-1445)（spike，go / no-go 闸）→ [SIGLA-1446](https://linear.app/forsigner/issue/SIGLA-1446)（全量迁移 + gorhom 退役）。**spike 判 no-go 则本 ADR 回到 proposed，不进 1446。**

## 背景

「Add wallet」sheet 弹出卡顿的诊断（证据：[`docs/spikes/mobile-true-sheet/gorhom-jank-FINDINGS.md`](../spikes/mobile-true-sheet/gorhom-jank-FINDINGS.md)，App 内探针 8 轮实测）定位到两条根因，**都不是 Sigla 代码的 bug，而是 gorhom「在 JS 层模拟系统 sheet」与 Reanimated 4 的结构性错配**：

1. **动画目标逐帧抖动**：gorhom 5.2.14 `BottomSheetContent` 的 mask 容器 `paddingBottom` / `height` 由逐帧 `animatedPosition` 算出，且是 layout 属性 ⇒ 弹出期间每帧重排 ⇒ 内容高度在 3x 像素网格上 `415.000 ↔ 415.333` 抖 ⇒ detent 跟着抖 ⇒ `animateToPosition` 的「同目标早退」失效，spring 每帧以速度 0 重启（实测 50+ 次、尾段爬行近 2s）。临时把 `overDragResistanceFactor` 置 0 后只启动一次——因果坐实。
2. **收尾慢一倍**：gorhom iOS 默认 spring 靠 `restDisplacementThreshold: 10` 早停，Reanimated 4 已删该参数改用 `energyThreshold`（默认 `6e-9`）⇒ 每段开 / 关动画 **682~698ms** 才回调完成（视觉约 300ms 已到位）。`replaceSheet` 必须等 `onDismiss`，于是关完再开白等约 380ms。

两条都能各打一个补丁止血（patch 取整内容高度 + 手调 `energyThreshold`），但那会让本仓对 gorhom 的私有补丁从一份变两份、外加一份与 Reanimated 内部语义耦合的手调参数；gorhom 最新版 5.2.14 发布于 2026-05-09、此后无发版，上游修复不可期。ADR-0063 决策 4 当初就为「换原生 bottom sheet」留了单门，本 ADR 兑现它。

## 决策

### 1. 底座 = `@lodev09/react-native-true-sheet`（iOS `UISheetPresentationController` / Android 原生 BottomSheet）

动画、高度测量、手势、键盘避让全部交给系统 sheet，JS 层不再参与逐帧布局——上面两条根因在结构上不存在。保留 ADR-0063 的形态：`src/ui/sheetHost.tsx` 持有**一个**常驻宿主，触发点 `openSheet(<XxxSheet/>)`。

### 2. 对外契约不变，内部时序换成原生 Promise

`openSheet` / `dismissSheet` / `dismissSheetAndWait` / `replaceSheet` / `SheetOptions` 签名不动（全仓 68 个调用点零改动）。TrueSheet 的 `present()` / `dismiss()` 返回在**原生动画真正完成时** resolve 的 Promise，故：

- `replaceSheet` = 同一原生 sheet 内**原地换内容**（旧 body 卸载、新 body 挂载、高度由原生过渡），不经关闭——见决策 6-3；`dismissSheetAndWait` 在原生 `didDismiss` 时结算；
- gorhom 时代为对齐其回调时差而生的补丁全部删除：replacement 排队、`isDismissalInFlight`、`onAnimate` 提前置位、`SHEET_PRESENTATION_SETTLE_MS`（750ms）、`DismissBeforeWalletConnect` 的 `SHEET_DISMISS_SETTLE_MS`（450ms）；
- 动态高 = `detents={['auto']}`；固定高沿用 `snapPoints` 语义映射到 detents（TrueSheet 上限 3 个，现存用法均在其内）。

### 3. 单门 + 机器闸

`@lodev09/react-native-true-sheet` 的 import **只准出现在 `src/ui/` 的 sheet 门内**（宿主、`SheetList`、`SheetTextInput`）。TrueSheet 原生端无需 Provider（`TrueSheetProvider` 在 native 上是透传），**ADR-0063 决策 3 的 `_layout` Provider 豁免与 metro 双实例 footgun 随之消失**。ADR-0063 决策 4 记录的「单门只有 review、没有机器闸」缺口在 SIGLA-1446 补上 ESLint 闸（与 `FLASH_LIST_SINGLE_DOOR_BAN` 同形）。

### 4. ADR-0148 遮挡判据改接 `onPositionChange`

遮挡仍按「实际覆盖」判（ADR-0148 决策不变），信号源从 gorhom `animatedPosition` 换成 TrueSheet `onPositionChange`（`position` = sheet 相对屏幕的 Y，与原口径同为屏坐标），跨界时写 `sheetStore.occluding`。

### 5. sheet 内列表与输入框

- `SheetList`：改走 TrueSheet `scrollable` + `src/ui` 的 `FlashList`，下滑关闭与列表内滚的手势接力交给原生 scroll view；对外 props 不变（ADR-0124 决策 4 的「sheet 内列表单门」形态保留，内部实现换）。
- **输入框三对合并为一套**（SIGLA-1446，大佬 2026-10-16 裁定）：sheet 内键盘避让由原生 sheet 做（实测：键盘弹出时 sheet 增高上移、输入框与提交按钮都在键盘之上），`SheetTextInput` 与 `ScreenTextInput` 已无差别 ⇒ `Sheet*` / `Screen*` 三对合并为 `Input` / `Field` / `SearchField`，`FieldBase` / `SearchFieldBase` 不再收输入本体参数，`textInputBody.ts` 并入 `Input.tsx`。SIGLA-639「按宿主选型」与 ADR-0136 中「两对」的表述随之失效。
- `contentPanThresholds`（ADR-0144 横滑让位）：原生 sheet 的手势仲裁与 RNGH 不同，SIGLA-1445 实测：原生 sheet 下斜滑不再误关 sheet，无对应物 ⇒ 删除（见决策 6-2）。

### 6. 已知偏差（SIGLA-1445 实测，大佬 2026-10-16 裁定 1、2 接受）

1. **iOS 26 悬浮卡片**：非满屏 detent 的 sheet 左右 / 底各内缩 8pt（系统行为，无开关）——接受，跟随系统外观。
2. **横滑翻页门槛**：市场选择器斜滑 5°~60° 归 sheet 拖动（回弹、不关闭），约 80° 才翻页（gorhom 时 ≥50° 翻页、≤30° 误关 sheet）——接受；`contentPanThresholds` 无对应物，随 SIGLA-1446 删除。
3. **换 sheet = 原地换内容**：`replaceSheet` 不经关闭，同一原生 sheet 内卸旧挂新、高度由原生过渡（关闭→再呈现实测仍有 ~0.5s 白屏）。
4. **遮罩色**：系统 dimming 取代自定义 `colors.scrim` backdrop（TrueSheet 无自定义 scrim 色入口）；实测暗度与旧版目测一致。
5. **底色**：`backgroundColor` 生效，叠系统材质后略偏冷，差异小。
6. **键盘避让**：SIGLA-1446 设备实测通过（见决策 5）。**toast 层级**：SIGLA-1446 设备实测——`whileSheetOpen: "show"` 路径（分享卡 Save image）的 toast 盖在原生 sheet 之上可见（sonner 的 iOS `FullWindowOverlay` 是独立 UIWindow）；默认 `defer` 路径照旧等 sheet 关闭后发布。

### 7. ADR-0126 准入登记（第③态：SDK 57 `bundledNativeModules` 无收录）

| 判据 | 举证（3.11.18 包源码 + npm 元数据，2026-10-16） |
| -- | -- |
| ① New Architecture | ✅ 3.x **仅**支持 Fabric（README：「Version 3.0+ requires React Native's New Architecture」）；`codegenConfig` 在 package.json |
| ② config plugin / 纯 JS | ✅ 无 config plugin、无需手改原生工程，autolinking + codegen 即可（与已准入的 `react-native-keyboard-controller` 同形） |
| ③ 双端对等 | ✅ iOS `UISheetPresentationController` / Android 原生 BottomSheet；`'auto'` detent 标注 `@platform android` + `@platform ios 16+` |
| ④ 近 12 个月维护 | ✅ 3.11.18 发布于 2026-10-13 |
| ⑤ 可退出、成本可估 | ✅ import 锁在 `src/ui/` sheet 门（决策 3），退出 = 重写该门 |
| ⑥ 不阻塞升 SDK | ③态。peer：`react-native-reanimated >= 4`、`react-native-worklets *`，与本仓 4.5.1 对齐 |

**复核触发条件**：① 升 Expo SDK 时该包未发布兼容新 RN 版本的 release；② 连续 12 个月无发版；③ Expo 矩阵收录该包（转①/②态重判）。登记载体按 ADR-0126 决策 2 应为 `apps/mobile/dependency-admissions.jsonc`——该表随 SIGLA-627 尚未落地，落地时把本条迁入。

🔒 **性能主张的证据**（ADR-0126 决策 3）：「换 sheet 动画只启动一次、关闭→呈现空白 ≤ 100ms」须由 SIGLA-1445 用同一套 App 内探针实测给出数字，写回 FINDINGS 后才成立；本 ADR 落笔时只有 gorhom 侧基线。

## 考虑过的方案

- **给 gorhom 再打补丁**（patch 取整内容高度 + 传 `animationConfigs` 手调 `energyThreshold`）：拒绝——私有补丁从一份变两份，另加一份与 Reanimated 内部语义耦合的参数，每次升 RN / Reanimated / gorhom 都要重核；上游停滞。止血可行，但正是要消灭的技术债。
- **`@expo/ui` 的 gorhom drop-in（`@expo/ui/community/bottom-sheet`）**：拒绝——[SDK 57 文档](https://docs.expo.dev/versions/v57.0.0/sdk/ui/drop-in-replacements/bottomsheet/)明写 iOS 用系统底色（破 ADR-0035 设计保真）、「animated value」类 prop「accepted but no effect」（破 ADR-0148 遮挡判据）、不支持自定义 backdrop。
- **Expo Router `presentation: "formSheet"` 路由**：拒绝——回到「sheet = 路由」形态（ADR-0060 的 back-stack / 遮挡缺陷，ADR-0063 已退役），且只给 detent 变化事件、拿不到逐帧位置。
- **维持 gorhom 现状**：拒绝——两条根因影响全部动态高 sheet 与全部换 sheet 时序，不止 Add wallet。

## 后果

- mobile sheet 由系统 sheet 呈现：手感、无障碍、回弹与平台一致；JS 线程繁忙不再拖慢 sheet 动画。
- `sheetHost.tsx` 时序补丁与两个写死时长删除；gorhom 依赖、其 pnpm patch、`BottomSheetModalProvider` 退役（SIGLA-1446）。`apps/mobile/AGENTS.md` 中 gorhom 相关铁律同步改写。
- 新增一个原生依赖 ⇒ 需重 prebuild、重编 dev client、重出 TestFlight 包。
- 签名活路径（登录 / Enable Trading / 下单确认 / 充提）经 sheet 呈现，迁移后须重跑 testnet QA。
