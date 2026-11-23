---
status: accepted
date: 2026-07-11
supersedes:
  - 0060-mobile-sheets-route-based-declarative-gorhom
amends: []
superseded_by: []
amended_by:
  - 0175-mobile-sheets-native-true-sheet-single-host
codified_in: []
---

# mobile 全部 bottom sheet = 单一常驻命令式 gorhom `BottomSheetModal`（SheetHost + openSheet/dismissSheet）

## Status

⚠️ **已被 [ADR-0233](./0233-mobile-native-truesheet-feature-owned-lifecycle.md) 整体取代（2026-11-03，SIGLA-1918）**：不再有全局单一宿主，sheet 由所属功能就地声明（TrueSheet）。下方原文（含此前的取代 / 恢复记录）保留作历史。

⚠️ **底座选型曾被 [ADR-0175](./0175-mobile-sheets-native-true-sheet-single-host.md) 部分取代（2026-10-16），已由 [ADR-0176](./0176-mobile-sheets-back-to-gorhom-with-public-config-fixes.md) 回到 gorhom，本 ADR 重新整体生效**——当时理由：gorhom 在 Reanimated 4 下的两条结构性缺陷（动画目标逐帧抖动致 spring 反复重启、收尾回调慢约 380ms）实测坐实，底座换原生 TrueSheet；本 ADR 的「单一常驻命令式宿主 + `openSheet`/`dismissSheet`」形态保留。下方原文保留作历史。

accepted（2026-07-11，「关闭后重开要点两次」根治 + 真机复现产出）。**supersede [ADR-0060](./0060-mobile-sheets-route-based-declarative-gorhom.md)** 于 mobile sheet 底座选型，并**完成对 [ADR-0047](./0047-mobile-trade-form-sheets-native-formsheet-routes.md) 失效根因的最终订正**（0047→0060→本 ADR 三段纠偏收官）。承接 [ADR-0035](./0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md) §决策3（sheet 底座选 gorhom）、[ADR-0036](./0036-mobile-routing-expo-router-tabs-and-store-driven-active-market.md)（Expo Router + overlay 挂 root Stack）、[ADR-0052](./0052-mobile-thin-route-files.md)（薄路由铁律）。落地提交 `1b685244`（分支 `refactor/mobile-bottom-sheet-modal`）。

## 背景

[ADR-0060](./0060-mobile-sheets-route-based-declarative-gorhom.md) 把全部 sheet 收敛到**路由式声明式 gorhom**（每个 sheet = 一个 `transparentModal` 路由 + 常开声明式 `<BottomSheet>` + `SheetScreen` 深模块），并**显式拒绝了「修命令式 `BottomSheetModal`」**（其「考虑过的方案」#2），理由 = 命令式 modal 的 `@gorhom/portal` teleport「机制坏」、声明式绕开即可、无需深挖 portal 根因。

**这个前提是错的。** 路由式声明式底座留下一个真机可复现的交互缺陷：

> **「bottom sheet 关闭后，再点触发按钮要点两次才重开。」**

确定性复现（Maestro dev-client + 屏上计数器探针）定位根因：声明式 `<BottomSheet>` 被塞进 `transparentModal` 路由充当浮层，关闭走「gorhom 播下滑动画 → 动画尾 `router.back()`」。这期间**承载路由的全屏 overlay + backdrop 始终盖在底层触发按钮上、dismiss 转场帧不可消除** → 紧接着的重点被遮挡、到不了按钮（计数器判据：失效重点未触发 `onClose`）。in-route 手段（`pointerEvents` / 立即 `router.back` / `containedTransparentModal`）实测全部证伪。**病根是「用导航路由充当浮层」这个形态本身**，非 gorhom。

修「关闭后重开」= 去掉导航栈的参与：改回**命令式** `BottomSheetModal`（`present()`/`dismiss()`，`@gorhom/portal` 就地浮层、无路由转场）。dismiss→present 即时、无遮挡窗口。而这样做的前提是命令式 modal 得真能弹——于是连带**订正了 ADR-0047/0060 对命令式失效的两次错误归因**：

| 探针（gorhom 5.2.14 × reanimated 4.1.7 × RN0.81 × Expo54） | 结果 | 结论 |
|---|---|---|
| 裸命令式 `BottomSheetModal.present()`，Provider 挂在所有 context provider **之内**、无 `FullWindowOverlay` | 🟢 `onAnimate{-1→0}`→`onChange 0`，抽屉正常弹 | **命令式 modal 没坏** |
| 同上，但 Provider 经 `sheetHost` **re-export** 给 `_layout` | 🔴 `present()` 调了、`onAnimate/onChange` 一次不 fire、静默 no-op | metro 双实例（见决策3 footgun） |

**命令式失效的真因（历代误判纠正）**：
- ADR-0047 判为「reanimated worklet 不跑 / 原生二进制陈旧」——**错**（PercentSlider 拖拽证 worklet 活着）。
- ADR-0060 判为「`@gorhom/portal` teleport 机制坏、命令式变体不可救」——**也错**。真因两条，都可修：① 当年误加的 `FullWindowOverlay` 容器在新架构（RN0.81+reanimated4）下崩/退后台，且**根本不需要**（社区那几个 issue 引它是老 arch）；② **`BottomSheetModalProvider` 必须挂在所有 context provider 之内**——`@gorhom/portal` 把 sheet body teleport 到 Provider 处渲染，Provider 若在 Query/I18n/Privy/theme/toast 外，body 就丢这些 context（「No QueryClient set」当年被误读成「gorhom 坏」）。去掉 `FullWindowOverlay` + Provider 挂对位置，裸命令式 `BottomSheetModal` 在本 build 完美渲染。

## 决策

### 1. 全部 sheet = 单一常驻命令式 `BottomSheetModal`（`SheetHost`）

`src/ui/sheetHost.tsx` 持有**一个**常驻 `BottomSheetModal`（`SheetHost`，挂 root），配 `openSheet(content, { snapPoints? })` / `dismissSheet()` 两个命令式 API。触发点 `openSheet(<XxxSheet coin={...} />)` 即弹；关闭统一走 `dismissSheet()`（X 按钮 / 选中 / 提交成功 / 「持仓消失」自动关 / 下拉 / 点 backdrop 全汇于此），播下滑动画、动画尾 `onDismiss` 清内容。**不再用 `transparentModal` 路由 + 声明式 `<BottomSheet>` + `SheetScreen`**——那正是「关闭后重开要点两次」的病灶形态。

### 2. openSheet 时序：先 setState 内容，present 在渲染后由 effect 触发

`openSheet` 只 `setState` 内容；`present()` 由 `SheetHost` 的 `useEffect([content])` 在内容**渲染后**调用。因为 `enableDynamicSizing` 需 gorhom 测得 body 高度，present 早于 body 渲染会弹出空 sheet。长列表 sheet（MarketPicker）传固定 `snapPoints`、body 自带 `BottomSheetFlatList` 虚拟化。

### 3. `BottomSheetModalProvider` 挂所有 context provider 之内，且**必须直接 import gorhom，禁 re-export**

Provider 挂在 `_layout` 的 I18n/Query/Privy/theme/toast **之内**（承背景②，否则 teleport 丢 context）。

**🔴 footgun（务必别踩）**：Provider **绝不能**经 `sheetHost` re-export 给 `_layout`（图「gorhom import 只在 sheetHost 一处」）。metro 下 re-export 会把 `@gorhom/bottom-sheet` 解析成**两个模块实例**：`_layout` 挂的 Provider 属实例 A 的 React context，`sheetHost` 里 `BottomSheetModal.present()` 注册在实例 B → present 去 B 查 provider 注册表查不到自己、**静默 no-op（sheet 完全不弹、无 error、无 `onDismiss`）**——症状与历代「present 不弹」误判一模一样（同类 = css-interop metro 双实例陷阱）。故 `_layout` 直接 `import { BottomSheetModalProvider } from "@gorhom/bottom-sheet"`，此处是「gorhom import 只准在 `sheetHost.tsx`」的**唯一豁免**（import 处留警示注释）。

### 4. 容器可换门仍锁 `sheetHost.tsx` 一个文件

除决策3 的 Provider 豁免外，gorhom 的 import 只出现在 `sheetHost.tsx`——将来换原生 bottom sheet（`@expo/ui` 出实验期后）换这一处即可。各 `*Sheet` body / `*Route` 装配容器不碰 gorhom。

🔴 **这道单门没有机器闸，只有 `AGENTS.md` + review**（事实订正，SIGLA-653 实测 / SIGLA-684 落笔）：`eslint.config.mjs` 里**没有任何 gorhom 规则**（全文仅在 `BARE_RN_LIST_BAN` 的提示文案里出现过「gorhom」四个字母，不是禁列条目），本 ADR 也从未定义过任何 lint 规则条目。别把它当「gorhom 走了 lint 闸」的先例去照抄——同类单门里 `expo-image` 的 `BARE_RN_IMAGE_BAN` 与 FlashList 的 `FLASH_LIST_SINGLE_DOOR_BAN` 才是有机器闸的那种，形态见 `eslint.config.mjs` block `12m`。

要给 gorhom 补闸得单列一票，并先枚举豁免集——现存合法 `import` **三处**：`src/ui/sheetHost.tsx` · `src/ui/SheetTextInput.tsx` · `src/boot/RootLayout.tsx` 的 Provider 豁免（决策3 那条，`_layout` 已把根装配委托给它）。与 Image / FlashList 那两道不同，gorhom 的门**不止一个文件**，照抄「单门 + 一块 override」的写法会直接报红。

⚠️ 另有 4 个测试文件写 `vi.mock("@gorhom/bottom-sheet", …)`（`sheetHost.test.tsx` · `SheetField.test.tsx` · `TradeLifecycle.integration.test.tsx` · `MarketsScreen.integration.test.tsx`）。那是**调用表达式不是 `import` 声明**，`no-restricted-imports` 射不到，故不进豁免集——但 SIGLA-684 已把 lint 罩面扩到含测试文件，盘点时别把它们和真 import 混作一谈。

### 5. 迁移范围 + 退役

14 个 sheet 全部收敛到本底座（trade 表单 order-type/unit/confirm、margin-mode、leverage；仓位 close/margin-adjust/reverse/close-all；account/onboarding login/enable-trading；MarketPicker）。**退役**：ADR-0060 的 `transparentModal` sheetRoute 群（14 薄路由文件）、`sheetRoute` options 常量、`SheetScreen` 深模块、各路由的声明式 `<BottomSheet>`。**薄路由铁律不再适用于 sheet**——sheet 不再是路由，装配留在 `screens/<域>/` 的 `*Route`/`*Sheet` 容器、由触发点 `openSheet` 直接挂载。

### 6. logout 居中确认框仍判出局（不变）

`account-logout-confirm`（居中 `transparentModal` dialog）不属 bottom sheet 集合，保留原生 transparentModal 路由——销毁性操作确认用居中 alert 是双平台惯例，与「选一项/填一步」的底部抽屉语义不同（承 ADR-0060 决策5）。

## 考虑过的方案

- **维持 ADR-0060 路由式声明式**：拒绝——留「关闭后重开要点两次」缺陷（导航路由充当浮层的形态病，in-route 手段全证伪），且其「命令式不可救」前提已被证伪。
- **命令式 present 的「次优」顾虑（ADR-0060 提的无 deep-link / 手动管可见态）**：实测非阻塞——sheet 是应用内瞬时交互、无 deep-link 需求；可见态由单一 zustand `content` 单点管，比 14 个路由的 back-stack 更简。换来的是消除遮挡缺陷 + 净删 14 薄路由 + `SheetScreen`。
- **直接上 `@expo/ui` 原生 bottom sheet**：不现在——alpha + SDK54；容器锁 `sheetHost.tsx` 留低成本升级门（决策4）。

## 后果

- 「关闭后重开要点两次」根治；mobile 全部 bottom sheet 收敛到**单一命令式底座**，无导航栈参与、无遮挡窗口。
- 新增 sheet = 触发点 `openSheet(<XxxSheet/>)` 一行——**不再需要**建 `app/*.tsx` 薄路由 + `<Stack.Screen options={sheetRoute}>`（ADR-0060 的「每 sheet 一行 Screen」代价一并消除）。
- 退役 `transparentModal` sheetRoute 群 + `SheetScreen` + `sheetRoute` 常量 + 各路由声明式 `<BottomSheet>`；gorhom import 收口 `sheetHost.tsx`（+ `_layout` 的 Provider 直接 import 豁免）。
- 验证走 `verify-mobile`（Maestro dev-client + simulator）；命令式弹出/重开的确定性判据 = `console.log` 探针 `onAnimate/onChange`（坏版探针全不 fire）。`.maestro/bottom-sheet-reopen.devclient.yaml` = 关闭后单击重开确定性 GREEN（基线 RED）。
- ⚠️ metro re-export 双实例 footgun 已在决策3 + `_layout` import 处注释固化，防复踩。
- 签名活路径仍依赖既有 testnet QA。
