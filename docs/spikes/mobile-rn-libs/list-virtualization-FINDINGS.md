# 列表虚拟化选型：FlashList v2 / Legend List / 留 FlatList — SIGLA-610

> **票**：SIGLA-610（父票 SIGLA-606「mobile 第三方依赖准入判据与 RN 社区共识类库引入」）
> **性质**：纯调研，**只产出事实与引证，不做「换不换 / 换哪些」的裁决**（裁决归后续 grilling 会话）。与 [animation-layer-FINDINGS.md](./animation-layer-FINDINGS.md) 自述口径一致。
> **调研日期**：2026-09-11。所有版本号 / 仓库状态 / npm 指标 / HL 线上计数均为**当日现查**，非训练记忆。
> **运行时补测**：2026-09-12 由 [SIGLA-661](https://linear.app/forsigner/issue/SIGLA-661) 在 spike 分支真的换掉组件后补齐，新增 **§4.5**；§1-11 / §1-14 与 §8-1 / §8-7 / §8-8 / §8-17 随之订正。原调研结论其余部分未改。
> **被测对象**：`@shopify/flash-list`（npm latest `2.3.2`，Expo SDK 57 矩阵 pin `2.0.2`）· `@legendapp/list`（Legend List，npm latest `3.3.11`）· 维持 RN 内置 `FlatList`。
> **本仓基线**（`apps/mobile/package.json` × `node_modules/expo/bundledNativeModules.json`，expo `57.0.21`，commit `ddd049919`，工作区干净）：Expo SDK 57 / RN 0.86.3 / React 19.2.3 / New Architecture 已开 / reanimated `~4.5.1` / react-native-worklets `0.10.1` / gesture-handler `~2.32.0` / screens `~4.26.2` / pager-view `8.0.2` / `@gorhom/bottom-sheet` `^5.2.14`（实装 `5.2.14`）/ NativeWind `^4.2.5` + `react-native-css-interop` `0.2.6` + Tailwind `~3.4.17` / React Compiler 已开（`app.json:55`）/ `node-linker=hoisted`。
> **前置约束**：① 父票 SIGLA-606 的 Notes 写「SDK 54」，那是 SIGLA-625/629 升级**之前**的旧描述，本文一律按仓内现状核验，判据⑥ 措辞按「在 Expo SDK 57 兼容矩阵内」重写。② 判据⑥ 的三态处理照 SIGLA-620 的裁定（§3.1）。③ 性能主张按 SIGLA-606 证据标准**必须本仓实测**，不接受第三方 benchmark；本票实测复用 SIGLA-609 的测量协议（[perf-baseline-FINDINGS.md](./perf-baseline-FINDINGS.md) §4.3）。④ [ADR-0116](../../adr/0116-agent-device-as-mobile-verification-driver.md) 已冻结 Maestro（存量可跑、不再新增 flow）。

---

## 1. 结论摘要（事实，不含裁决）

1. **票面「12 处裸 `FlatList`」在当前 HEAD 不成立**。非测试代码里实测 **9 个 JSX 渲染点 / 8 个文件**；另有 1 处只用 `FlatList` 作 ref 类型（`useMarketListScroll.ts:11`）、2 处是 `BottomSheetFlatList` 的 re-export（`sheetHost.tsx:45` / `ui/index.ts:28`）。SIGLA-609 §5.3 报的「10 个文件 / 24 处」是把 import 行也计入的口径，也与 9 不同。逐处表见 §2.1。

2. 🔴 **`@shopify/flash-list` 在 Expo SDK 57 兼容矩阵内，`@legendapp/list` 不在**。`node_modules/expo/bundledNativeModules.json:122` 实测 `"@shopify/flash-list": "2.0.2"`（线上 `sdk-57` 分支同一份，逐字一致）；`@legendapp/list` 全文件 `NOT LISTED`。Expo 另有一页官方 SDK 文档 `docs.expo.dev/versions/latest/sdk/flash-list/`，平台行写 **Android · iOS · tvOS · Web · Included in Expo Go**。⇒ 判据⑥ 上 FlashList 可落 **①态**、Legend List 落 **③态**（§3.1）。这是两个候选之间**最大的一条结构性差异**。

3. 🔴 **但 Expo 的 pin 落后 13 个月、落后 9 个 release**：`2.0.2` 发布于 `2025-08-05T18:46:47.816Z`，npm latest `2.3.2` 发布于 `2026-06-10T06:06:04.569Z`。这中间修掉的东西里至少三条打在本仓形态上——`2.2.1`「Fix sticky header list disappearing when currentStickyIndex -1 **on RN 0.83**」· `2.2.3`「Remove x,y from measureParentSize — **fixes Fabric sticky header offset**」· `2.3.2`「fix(recycling): disable removeClippedSubviews to **prevent Android crash**」。本仓 RN 是 **0.86.3**。⇒「钉 `2.0.2` 拿①态」与「装 latest 拿修复」是二选一，后者落②态（须在 `expo.install.exclude` 登记 + 写脱钉理由 + 写复核触发条件）。

4. **FlashList v2 是纯 JS，「New Architecture only」不是原生链接约束，是一句模块级 `throw`**。`npm pack @shopify/flash-list@2.3.2` 解包实测：无 `.podspec`、无 `ios/`、无 `android/`、无 `codegenConfig`、`grep codegenNativeComponent|TurboModuleRegistry|requireNativeComponent` 零命中；`src/native/` 下只有 4 个 `PlatformHelper.*.ts` 常量表与一个 RN 版本判定。闸在 `src/index.ts` 文件末尾：

   ```ts
   if (!isNewArch()) {
     throw new Error(ErrorMessages.flashListV2OnlySupportsNewArchitecture);
   }
   ```
   `isNewArch()` 的判据是 `global.nativeFabricUIManager || global.__turboModuleProxy || Platform.OS === "web"`（`src/isNewArch.ts`），错误文案逐字为 `"FlashList v2 is only supported on new architecture"`。**没有 old-arch 降级路径**——官方文档把旧架构用户指向 v1.x 文档分支。本仓 prebuild 产物 `apps/mobile/ios/Podfile.properties.json:4` 实测 `"newArchEnabled": "true"` ⇒ 这条对本仓是**纯加分**，不构成约束。

5. **`@legendapp/list` 反而同时支持新旧架构**——不是「New Arch only」。发布产物 `react-native.mjs` 里有 `var IsNewArchitecture = ...`（由 `global.nativeFabricUIManager` 是否存在判定）与 **10+ 处运行时分支**（如 `IsNewArchitecture ? PositionViewState : PositionViewAnimated`），仓库根还带一个 `example-oldarch/` 目录。

6. **两库都自称 drop-in，但自称的对象不同**。FlashList 官方首页：「**Swap from FlatList in seconds.** Get instant performance. **Build for RN's new architecture.**」；Legend List npm `description`：「Legend List is a **drop-in replacement for FlatList** with much better performance and supporting dynamically sized items.」README 进一步写「**Drop-in Replacement:** API compatibility with `FlatList` **and `FlashList`**」。两者都另有一份「不支持 / 语义已变」的 prop 清单（§7.1）。

7. **维护活跃度两极，但方向相反，判据④ 两者都过**。`LegendApp/legend-list`：`pushed_at = 2026-09-11T11:04:30Z`（**调研当日**），latest `3.3.11` 同日发布，npm 上 267 个版本 / 105 个 stable，近三个月提交数 >100（API 单页上限截断）。`Shopify/flash-list`：`pushed_at = 2026-09-07T08:04:46Z`，但最近 8 条提交里**最后一条产品提交是 `2026-06-09` 的 `feat(sticky-headers): configure sticky header zIndex (#2311)`**，此后 4 条全是 CI / agent workflow chore（`chore(ci): disable AI workflows`、`fix(ci): scan agent bot prompts`…）⇒ **约 3 个月零产品提交**。

8. 🔴 **票面三个实测场景里，两个的前提在本仓不成立**：
   - **「历史记录（长列表 + 分页）」**——没有分页，也不长。`contexts/portfolio/src/application/account-activity/accountActivityProjection.ts:30` 写死 `ACCOUNT_ACTIVITY_ROW_LIMIT = 30`，三张历史表各自封顶 30 行（`historyTables.tsx:106,132,159`），整屏渲染在一个 `ScrollView` 里用 `.map()`（`HistoryScreen.tsx:198`、`historyTables.tsx:86`）。`apps/mobile/src` 全域 grep `onEndReached` / `fetchNextPage` / `useInfiniteQuery` / `hasNextPage` = **0 命中**。
   - **「订单簿（高频更新）」**——它根本不是滚动列表。档数由布局预算实时算出（`useBookColumnBudget.ts` + `orderBookDepth.ts`），`BOOK_MAX_DEPTH = 20`（两侧合计，即每侧 ≤10），行高钉死 `BOOK_ROW_HEIGHT = 21`pt，用 `.map()` 渲染（`OrderBookPanel.tsx:472` asks / `:523` bids），**全部行恒在视口内、零滚动**。票面猜测「这类不是典型虚拟化场景，可能不该换」被代码证实。

9. 🔴 **全仓最长的列表不在票面点名的三个场景里**：`screens/earn/VaultTab.tsx:243` 的 "All" 档。HL `stats-data` 的 `Mainnet/vaults` 今日实测返回 **9,472** 行，`mapVaultDiscoveryItems`（`contexts/vaults/src/application/vaultDiscoveryMapper.ts:85`）只滤掉 7 条 `child` 关系 ⇒ **9,465 行进列表**，其中 6,353 个是已关闭 vault（`isClosed` 只写进 `status` 字段，**不参与过滤**）。对照：行情列表 perps multiverse **518**（主 DEX 234 + 10 个 HIP-3 DEX 共 284）、spot **326**。VaultTab 大一个数量级。

10. **sheet 内可以换，官方出口已经有了**。本仓装的 `@gorhom/bottom-sheet@5.2.14` 从包根导出 `useBottomSheetScrollableCreator`，其源码 JSDoc 逐字写「creates a scrollable component for third-party libraries like **`LegendList` or `FlashList`**」，官方 hooks 文档的示例直接用 `@legendapp/list`。同时 `BottomSheetFlashList` **已被官方标 deprecated**（源码 `console.warn` + 文档 warning 框）。两个候选都有 `renderScrollComponent` prop，这是接线点。

11. 🔴 **一条本仓专属的静默破口：NativeWind 的 `contentContainerClassName` 在两个候选上都不预置 remap**（🔄 **2026-09-12 订正**：SIGLA-661 实测表明「都不生效」说重了——补 `remapProps` 后 flash-list 两个版本都生效，只有 legend-list 必须改用 `cssInterop`，见 §4.5.5）。`react-native-css-interop@0.2.6` 的 `dist/runtime/components.js` 只为 RN 的 `ScrollView`（:20-23）/ `FlatList`（:27-33）/ `ImageBackground` / `KeyboardAvoidingView` / `VirtualizedList`（:42-47）预注册了 remap；FlashList / LegendList 不在其中。本仓有 **6 个 FlatList 渲染点**在用 `contentContainerClassName`（§2.2），直接换组件名会让这 6 处的 padding / gap **静默失效**（不报错、不 lint 红），必须自己补 `remapProps`。

12. **Reanimated 侧两库的耦合度完全不同**。`flash-list@2.3.2` 的 `src/` 对 `reanimated` **0 命中**，`AnimatedFlashList` 走的是 RN 内置 `Animated.createAnimatedComponent(FlashList)`；官方只有一页 reanimated guide，讲的是「**views get recycled, a value can transfer to an unrelated component**，要按 item id 重置 shared value」。`@legendapp/list` 有专门的 `./reanimated` 子路径（`AnimatedLegendList`，模块级 `import Reanimated, { useAnimatedRef, useAnimatedStyle, useSharedValue, useScrollViewOffset } from 'react-native-reanimated'`），但 **`react-native-reanimated` 既不在它的 `dependencies` 也不在 `peerDependencies`**（peer 只有 `react`，`peerDependenciesMeta` 只把 `react-dom` / `react-native` 标 optional）⇒ 一个未声明的传递依赖；且该面上游 open issue 密集（#469 / #489 / #440 / #487）。

13. **包体积（孤岛口径本仓实测，**非** SIGLA-609 的 export 口径）**：用本仓 `esbuild@0.28.1` + 本仓 `hermes-compiler` 的 `hermesc` 单独编译两个库，FlashList `2.3.2` Hermes 字节码 **95,107 B**（只用 `FlashList`）/ **108,692 B**（全导出）；Legend List `3.3.11` **188,727 B** / **195,639 B**。对照 SIGLA-609 的 Android Hermes 基线 20,176,183 B ≈ **+0.47%** / **+0.94%**。维持 `FlatList` 的增量为 **0**（已在 `react-native` 里）。口径与局限见 §4.1。

14. 🔄 ~~运行时 before/after 性能本轮零实测~~ **已由 SIGLA-661 在 iOS simulator 上补齐，数字见 §4.5**。三条可直接用于裁决的事实：

    - **两个长列表场景上，三个候选相对 `FlatList` 都是数量级改善，且彼此不分伯仲**：hitch 计数 70/71 → 9~14，丢帧当量 110.8/88.9 → 9.3~19.3（**约 5–8 倍**）。
    - **三个候选之间没有可分的运行时胜负**，`flash-list@2.0.2` 与 `@2.3.2` 也不可分 ⇒ **选哪个、以及判据⑥ 的①态 vs ②态之争，运行时数字不提供依据**。
    - **17 行的对照组四个变体统计上不可分** ⇒ 本轮既没量到短列表换库的惩罚，也没量到收益。

    🔴 口径限制是硬的：**iOS simulator、dev-client + `dev=false/minify=true` 的 production bundle、`PerpMarketsTab` 只有 208 行（生产 518）**。真机 / Android / native Release / 交互延迟仍未测。逐条偏差见 §4.5.1。

---

## 2. 仓内现状盘点

### 2.1 逐个盘点：非测试代码里的每一处 `FlatList`

grep 口径：`grep -rn "FlatList" apps/mobile/src | grep -v "\.test\."`，全仓其它目录（`apps/web` / `contexts` / `packages` / `tooling`）对 `FlatList` 的引用数 = **0**。`SectionList` / `VirtualizedList` / `FlashList` / `LegendList` 在 `apps/mobile/src` 全部 **0 命中**。

**A. JSX 渲染点（9 处 / 8 文件）**

| # | `file:line` | 组件 | 数据量级（2026-09-11 现查） | 分页 | 行高 | 容器 | 高频更新 |
|---|---|---|---|---|---|---|---|
| 1 | `apps/mobile/src/screens/earn/VaultTab.tsx:243` | `FlatList` | 🔴 **9,465**（All 档；Protocol 档 = 2） | 无 | 等高行 | 屏内直挂，`ListHeaderComponent` 是一大块统计头 | 否（`staleTime: 60_000`） |
| 2 | `apps/mobile/src/screens/markets/PerpMarketsTab.tsx:141` | `FlatList` | **518**（主 DEX 234 + 10 个 HIP-3 DEX 284） | 无 | 等高行（`py-3` + 34pt Coin） | 屏内条件渲染（**不是** pager） | 🔴 **是**——每行自订 `useMarketMid(coin)` WS 切片（`:46`，行注释明写「FlatList 虚拟化 → 只有可见行挂 WS 订阅」） |
| 3 | `apps/mobile/src/screens/markets/SpotMarketsTab.tsx:149` | `FlatList` | **326** spot pair | 无 | 等高行 | 同上 | 是（`useSpotMarketsAndCtxs` WS ctxs） |
| 4 | `apps/mobile/src/platform/market-picker/MarketPickerSheet.tsx:392` | `BottomSheetFlatList` | 数百（perps multiverse + spot 合流，按 tab 切片；逐档计数未实测） | 无 | 等高行 | 🔴 **sheet 内**（固定 `snapPoints`） | 是 |
| 5 | `apps/mobile/src/screens/earn/StakingTab.tsx:215` | `FlatList` | **35** validator | 无 | 等高行 | 屏内直挂，`ListHeaderComponent` + `ListFooterComponent` | 否 |
| 6 | `apps/mobile/src/screens/prediction/browse/PredictionCardList.tsx:40` | `FlatList` | 未实测（Polymarket 卡片流，四个 surface 共用；文件头注释自述「网格上百张卡」） | 无 | 🔴 **可变高**（`BinaryCardBody` / `MultiCardBody` / `GameCardBody` / `UpDownCardBody` 四种 body） | 屏内直挂，带 `ListHeaderComponent`（Trending 头条横幅）+ `ItemSeparatorComponent` | 否 |
| 7 | `apps/mobile/src/screens/markets/OutcomesMarketsTab.tsx:110` | `FlatList` | **≤19**（HL `outcomeMeta` 今日 19 questions / 159 outcomes，`projectOutcomeCard` 再 drop 全结算的） | 无 | 可变高卡片（`gap-3`） | 包在 `<View className="flex-1">` 里 | 否 |
| 8 | `apps/mobile/src/screens/account/PreferencesScreen.tsx:47` | `FlatList` | **17**（`packages/i18n-locales/src/index.ts:28` 的 `LOCALES`） | 无 | 等高行 | 🔴 嵌在 `<SettingsGroup fill>` 卡片内（`:46`，行注释自述「卡片吃满剩余高度让 FlatList 保持虚拟化」） | 否 |
| 9 | `apps/mobile/src/screens/chart/kline/IndicatorsSheet.tsx:90` | `SheetFlatList` | 未实测（`studyState.catalog` 由 TradingView runtime 运行时供给，`:37` 再按 query/filter 过滤） | 无 | 等高行 | 🔴 **sheet 内** | 否 |

**B. 非渲染点（3 处，换组件时同样要改）**

| `file:line` | 形态 | 说明 |
|---|---|---|
| `apps/mobile/src/screens/markets/useMarketListScroll.ts:2-11` | **仅类型** | `import type { FlatList }` + `useRef<FlatList<Item>>(null)`；实际只调 `ref.current.scrollToOffset({ offset, animated: false })`（`:24`）。被 #2 / #3 共用。 |
| `apps/mobile/src/ui/sheetHost.tsx:16,45` | **re-export** | `export { BottomSheetFlatList as SheetFlatList }`。ADR-0063 规定 gorhom 的 import 只准出现在本文件，故这里是 sheet 列表的唯一换门点。 |
| `apps/mobile/src/ui/index.ts:28` | **re-export** | `SheetFlatList` 进 `src/ui` 权威清单。 |

**C. 分类判据与逐处归类**（判据：① 行数是否显著超过一屏可容纳的行数 ② item 是否高频重渲 ③ 容器是否嵌套滚动）

- **行数远超一屏、虚拟化收益最明显**：#1（9,465）· #2（518）· #3（326）· #4（数百）。
- **行数与一屏同量级、换了是净增开销**：#5（35）· #7（≤19）· #8（17）· #9（量级未实测但受 sheet 高度与 catalog 规模双重约束）。RN 官方对 `FlatList` 的定位是「**Performant interface for rendering basic, flat lists**」，本身已是虚拟化实现，短列表换库只增加一层 recycler 记账与一个新依赖。
- **量级未实测、判据无法落定**：#6（PredictionCardList）——它同时是**唯一可变高 item 的长候选**，而「dynamically sized items」正是 Legend List 的自述强项（npm description 原文）。要定它必须先测出实际卡片数。

### 2.2 🔴 `contentContainerClassName` 的 6 个渲染点（换组件即静默失效，见 §7.2）

| `file:line` | 值 |
|---|---|
| `screens/markets/PerpMarketsTab.tsx:145` | `"pb-6"` |
| `screens/markets/SpotMarketsTab.tsx:153` | `"pb-6"` |
| `screens/markets/OutcomesMarketsTab.tsx:113` | `"gap-3 px-4 pb-6"` |
| `screens/prediction/browse/PredictionCardList.tsx:50` | `"px-4 pb-6 pt-3.5"` |
| `screens/earn/VaultTab.tsx:247` | `"pb-6"` |
| `screens/earn/StakingTab.tsx:219` | `"pb-6"` |

（另有 13 处 `contentContainerClassName` 挂在 `ScrollView` / `LineTabs` 上，不在本票射程内。）本仓**零使用** `ListHeaderComponentClassName` / `ListFooterComponentClassName` / `columnWrapperClassName`。

### 2.3 🔴 票面点名的三个实测场景，在仓内的真实形态

| 票面场景 | 仓内实际实现 | 证据 |
|---|---|---|
| **行情列表（全 universe）** | ✅ 确是 `FlatList`，且确是全 multiverse | `PerpMarketsTab.tsx:111` `useAllPerpMarkets()`；该 hook 的 JSDoc（`contexts/perps/src/headless/hooks/market-data/useMarketMid.ts:32-37`）写「**含全部 builder-deployed（HIP-3）DEX 的市场**……Markets 全市场列表」 |
| **历史记录（长列表 + 分页）** | 🔴 **既不长也无分页**。三张历史表各封顶 30 行，整屏一个 `ScrollView` + `.map()` | `contexts/portfolio/src/application/account-activity/accountActivityProjection.ts:30` `ACCOUNT_ACTIVITY_ROW_LIMIT = 30`；`historyTables.tsx:106,132,159` 三处 `limit:`；`historyTables.tsx:86` `renderRows={(rows) => rows.map(...)}`；`HistoryScreen.tsx:198` `<ScrollView className="flex-1" contentContainerClassName="px-4 pb-6 pt-2">`。`apps/mobile/src` 全域 `onEndReached` / `fetchNextPage` / `useInfiniteQuery` / `hasNextPage` **0 命中**（`contexts/prediction` 内有 3 处 `useInfiniteQuery`，但 mobile 壳未消费） |
| **订单簿（高频更新）** | 🔴 **不是滚动列表**：定高定档、全在视口内、零滚动 | `screens/trade/order-book/orderBookDepth.ts:39` `BOOK_MAX_DEPTH = 20`（注释：「两侧合计，即每侧 10」，并引 HL 官方 WS `l2Book` 慢档 20 levels）· `:23` `BOOK_ROW_HEIGHT = BOOK_ROW_LINE_HEIGHT + ROW_VERTICAL_SPACE` = 21pt · `useBookColumnBudget.ts` 由「上区视口高 vs 下单卡当前高」取 min 算预算 · `OrderBookPanel.tsx:472`（asks `.map()`）/ `:523`（bids `.map()`）/ `:466`（深度不足时补 placeholder 行） |

### 2.4 SIGLA-609 已点名、但本票不该忽略的两个「还不是列表」的面

SIGLA-609 §5.3 的订正仍然成立，本票复核后一字不改：

| 面 | 实现 | `file:line` |
|---|---|---|
| 持仓 / 订单 | `.map()` 全量渲染 | `screens/trade/positions/PositionsOrdersPanel.tsx:90`（`coins.map`）· `:375`（`renderablePositions.map`） |
| 历史记录 | `ScrollView` 全量渲染 | `screens/history/HistoryScreen.tsx:198` |

⇒ 「换不换虚拟化库」与「这两面要不要先变成列表」是两个正交问题；后者的答案不依赖本票选型（`FlatList` 也能做）。

### 2.5 测试侧现状（迁移成本的一半在这里）

本仓**不用官方 mock**，而是在每个测试文件里 `vi.mock("react-native", ...)` 手写一个 `FlatList` 假件（典型形态见 `screens/markets/MarketsScreen.integration.test.tsx:39-55`：`useImperativeHandle(ref, () => ({ scrollToOffset }))` + `data.map(...)` 全量渲染 + `createElement("FlatList", ...)`）。

grep `FlatList` 在 `*.test.tsx` 的命中文件共 **13 个**：

`platform/market-picker/MarketPickerSheet.test.tsx:142` · `screens/trade/TradeLifecycle.integration.test.tsx:86` · `screens/prediction/browse/PredictionCardList.test.tsx:20` · `screens/chart/kline/KlineChart.test.tsx:47` · `screens/chart/kline/Indicators.test.tsx:29` · `screens/chart/kline/runtime-bridge/KlineChart.preferences.integration.test.tsx:42` · `…/KlineChart.readout.integration.test.tsx:46` · `…/KlineChart.drawings.test.tsx:44` · `screens/earn/VaultTab.test.tsx:44` · `screens/markets/MarketsScreen.integration.test.tsx:39` · `screens/markets/MarketsLifecycle.integration.test.tsx:37,170,328` · `screens/markets/SpotMarketsTab.test.tsx:38` · `screens/markets/PerpMarketsTab.test.tsx:46`

其中 `MarketsLifecycle.integration.test.tsx:170,328` 还按节点类型断言（`node.type === "FlatList"`），换组件即红。

---

## 3. 候选逐条过准入六判据

### 3.0 两个候选都是**运行时包**，且都是**纯 JS**

ADR-0035 决策 3 的原判据（「**行为原语按需、surgical 引入**」）与 ADR-0121 决策 1 把它改写成的新问法（「**它把什么带进这个仓**」：拖尾运行时依赖 + token 词汇 + 构建配置）都直接适用。本题的答案：

| | 拖尾运行时依赖 | 新 token 词汇 | 构建配置 |
|---|---|---|---|
| `@shopify/flash-list@2.3.2` | **0**（`dependencies` 字段不存在；`2.0.2` 曾有 `tslib@2.8.1`，2.1+ 已去掉） | 无（不带样式层） | 无 config plugin、无 prebuild 改动 |
| `@legendapp/list@3.3.11` | **1**：`use-sync-external-store@^1.5.0` | 无 | 无 |

⚠️ 但两者都会带一条**隐性**成本：`contentContainerClassName` 的 remap 要本仓自己补（§7.2），这属于 ADR-0121 决策 2 判据③「不污染样式层」的反面——不是污染，是**留了个洞**。

### 3.1 判据⑥ —— 按 SIGLA-620 的三态措辞（逐字引用票面原文）

SIGLA-620（状态 `Done`）的结论 comment 原文：

> **⑥ 该库不得成为升 Expo SDK 的单点阻塞。**
> Expo 矩阵 pin 是**证据**，不是规则。按三态分别处理：
>
> - **① 在矩阵内且版本对齐** —— 直接过，无需举证。
> - **② 在矩阵内但故意脱钉** —— 必须同时满足：(i) 在 `apps/mobile/package.json` 的 `expo.install.exclude` 登记；(ii) 写明脱钉理由；(iii) 写明升 Expo SDK 时的复核触发条件。
> - **③ 矩阵无收录** —— 矩阵不提供证据，改由判据 ①（New Architecture）②（config plugin / 纯 JS）④（维护活跃）**独立举证**，并同样登记复核触发条件。

本仓实测（`node_modules/expo/bundledNativeModules.json`，expo `57.0.21`，共 123 条）：

```
@shopify/flash-list  => "2.0.2"      ← 第 122 行
@legendapp/list      => NOT LISTED   （全文件搜 "legend" 零命中）
```

线上 `sdk-57` 分支同一份逐字一致（`raw.githubusercontent.com/expo/expo/sdk-57/packages/expo/bundledNativeModules.json:122`）。

⇒ **本轮与 [animation-layer-FINDINGS §3.1](./animation-layer-FINDINGS.md) 的情形不同**：那一轮两个候选都因「纯 JS 天然不在清单里」落③态；这一轮 `@shopify/flash-list` **虽然也是纯 JS，却被 Expo 收录了**（还另有一页 SDK 文档），说明该清单并非只覆盖 Expo vendored 的原生模块。这条实测推翻了 animation-layer FINDINGS 里「清单只覆盖原生模块」的那句概括——**对 `@legendapp/list` 落③态的结论不变，但落③态的理由不能再写成「纯 JS 所以不在」**。

**版本对齐的二选一（本票最硬的一条约束）**：

| 装法 | 判据⑥ 档位 | 代价 |
|---|---|---|
| `@shopify/flash-list@2.0.2`（跟 Expo pin） | **①态**，直接过 | 丢掉 `2.0.3`→`2.3.2` 的全部修复，含 §1.3 点名的三条（RN 0.83 sticky header 消失 / Fabric sticky header offset / Android `removeClippedSubviews` 崩溃）；另 `2.0.3` 修的正是「Jest mock returning undefined in v2.0.0」 |
| `@shopify/flash-list@^2.3.2`（脱钉） | **②态** | 须在 `apps/mobile/package.json` 的 `expo.install.exclude` 登记（当前该数组只有 `"typescript"`），写脱钉理由 + 升 SDK 时的复核触发条件 |

### 3.2 `@shopify/flash-list` 逐条

| 判据 | 结论 | 证据 |
|---|---|---|
| ① New Architecture（Fabric / TurboModule）官方支持 | **✅ 强制要求，且本仓已满足** | 官方迁移页第一条「**New architecture is required** - v2 only works on top of React Native's new architecture」；首页「Build for RN's new architecture」。实现方式是 `src/index.ts` 末尾模块级 `throw`（§1.4 已引全文）。本仓 `apps/mobile/ios/Podfile.properties.json:4` = `"newArchEnabled": "true"`（⚠️ `apps/mobile/ios/` 被 `apps/mobile/.gitignore:4` 忽略，是本地 prebuild 产物，不是仓内配置；RN 官方只声明「With 0.76, The New Architecture is enabled by default in all the React Native projects」，**「RN 0.86 是否已移除旧架构」未在 RN 官方架构页找到声明 ⇒ 未确认**） |
| ② Expo config plugin 可用或纯 JS | **✅ 纯 JS，且 Expo 有官方 SDK 页** | `npm pack` 解包：无 `.podspec` / `ios/` / `android/` / `codegenConfig`；`package.json` 的 `files` 只有 `["dist","src","jestSetup.js","!__tests__"]`。Expo SDK 文档给出 `npx expo install @shopify/flash-list`；FlashList 自己的安装页写「✅ You can use this library with **Development Builds**. **No config plugin is required.**」 |
| ③ iOS + Android 双端对等 | **✅，但有平台分叉常量与两条 Android open issue** | 分叉只在 `src/native/config/PlatformHelper.{ios,android,web}.ts`（`defaultDrawDistance` 等常量 + `supportsOffsetCorrection` / `trackAverageRenderTimeForOffsetProjection`）。Expo SDK 页平台行：Android · iOS · tvOS · Web · Expo Go。⚠️ 两条 Android 侧 open issue 打在新架构上：#2292「fix(android): use `unstable_getBoundingClientRect` for synchronous layout measurement on New Arch」（2026-05-22 open）· #2399「v2: **Android view flattening removes ViewHolderCollection's container, breaking row position**」（2026-07-24 open） |
| ④ 近 12 个月有维护活动 | **✅ 过，但曲线在走平** | `pushed_at = 2026-09-07T08:04:46Z`；since `2025-09-11` 的 commit ≥73。🟠 **最后一条产品提交是 `2026-06-09`**（`feat(sticky-headers): configure sticky header zIndex #2311`），此后 4 条全是 CI / agent workflow chore ⇒ 约 3 个月零产品提交。since `2026-06-11` 的 commit = **5**（全部 CI）。open issues **71** / open PRs **128**（Search API 拆分实测；仓库 `open_issues_count` 显示 199 = 两者之和）。stars 7,223。maintainer 是 Shopify 组织账号（6 个 npm maintainer 全为 `@shopify.com`） |
| ⑤ 可退出（替换成本能估出） | **可估** | 见 §7。API 与 `FlatList` 高度同形，官方给了逐条迁移页；退出成本 ≈ 进入成本（改回组件名 + 还原 ref 类型 + 撤掉 `remapProps`） |
| ⑥ 在 Expo SDK 57 兼容矩阵内 | **①态（钉 2.0.2）或 ②态（装 latest）** | §3.1 |

**补充实测**：`license MIT` · `peerDependencies = {"@babel/runtime":"*","react":"*","react-native":"*"}`（⚠️ 三条全是 `"*"`，**不构成任何版本闸**）· `2.3.2` unpacked `849,050 B` / 300 文件（`2.0.2` 是 `1,144,749 B` / 350 文件，因含 v1 残留与测试文件；`2.1.0` 的 `Remove test files from the published package #1902` 削掉了一部分）· 周下载量 **1,451,803**（2026-09-04→09-10）· 79 个版本，`2.0.0` 发布于 `2025-07-31T20:46:52Z`（release note：「Removed v1 code and **dropped old architecture support**」）。

**v2 相对 v1 的 RN 版本下限**：包内唯一的 RN 版本判定是 `src/native/config/versionCheck.ts` 的 `isRN083OrAbove()`，且它**只有一个消费者**——`src/recyclerview/components/StickyHeaders.tsx:241` 的 `if (PlatformConfig.isRN083OrAbove && currentStickyIndex === -1)`。⇒ **不存在硬版本下限**，`0.83` 只是 sticky header 的一条行为分支。本仓 RN `0.86.3` 走的是 `true` 分支，而该分支正是 `2.2.1` 才修好的那条（§1.3）。

### 3.3 `@legendapp/list`（Legend List）逐条

| 判据 | 结论 | 证据 |
|---|---|---|
| ① New Architecture 官方支持 | **✅ 支持，但不是 New-Arch-only——它同时跑旧架构** | 发布产物 `react-native.mjs` 里 `var IsNewArchitecture = f !== void 0 && f != null`（`f` = `global.nativeFabricUIManager`）+ 10+ 处运行时分支；仓库根有 `example-oldarch/README.md`。GitHub 搜 `new architecture OR fabric in:title,body` → `total_count = 117`（含多条新架构专属 bug：#493「Inverted (scaleY) list: appended self-sizing items paint one frame at estimated positions before the measure lands (visible flash, **new-arch iOS**)」· #516「**Android Fabric** may drop the v2 initialScrollIndex native offset after mount」closed） |
| ② Expo config plugin 可用或纯 JS | **✅ 纯 JS，无 Expo 官方页** | `npm pack` 解包：无 `.podspec` / `ios/` / `android/`；`files: ["**"]`。Expo 官方 docs 无 `@legendapp/list` 页面 |
| ③ iOS + Android 双端对等 | **✅ 结构上对等** | 无 `.ios.` / `.android.` 分叉文件；平台分叉走 `./react-native` vs `./react-native.web` 的 exports condition。⚠️ 但近三个月 open issue 里平台专属条目不少（#531「small scroll jump when load more data on top」· #451「[IOS] KeyboardChatLegendList…」· 上游 changelog 当日还在 `fix: retry unaligned scroll-to-end requests **on Android**`） |
| ④ 近 12 个月有维护活动 | **✅ 强过** | `pushed_at = 2026-09-11T11:04:30Z`（**调研当日**）；latest `3.3.11` 同日 `11:04:24.821Z` 发布；267 个版本 / 105 个 stable；`3.0.0` 发布于 `2026-05-28`，此后 3 个月内出了 `3.0.1`→`3.3.11` 共 18 个 stable。open issues **58** / open PRs **28**。stars 3,356。🟠 maintainer = `jmeistrich` **单人**（与 `@legendapp/motion` 同一维护者，见 animation-layer FINDINGS §3.3） |
| ⑤ 可退出 | **可估，但面更宽** | 它的 API 面比 FlashList 大（`recycleItems` / `maintainScrollAtEnd` / `alignItemsAtEnd` / `useSyncLayout` / `useAdaptiveRender` / `useIsLastItem` 等 FlatList 没有的概念）。只用 FlatList 同形子集则退出成本与 FlashList 同量级 |
| ⑥ 在 Expo SDK 57 兼容矩阵内 | 🔴 **③态（矩阵无收录）** | §3.1。按三态措辞，须由 ①②④ 独立举证（上表已给）+ 登记复核触发条件 |

**补充实测**：`license MIT` · `peerDependencies = {"react":"*"}`，`peerDependenciesMeta` 把 `react-dom` 与 `react-native` 标 **optional** ⇒ **`react-native` 不是必需 peer**（它同时是个 React DOM 列表库）· `dependencies = {"use-sync-external-store":"^1.5.0"}` · unpacked `2,301,487 B` / **29 文件**（单文件 bundle 形态：`react-native.{js,mjs,d.ts}` / `react.*` / `reanimated.*` / `keyboard.*` / `section-list.*` / `animated.*`）· 周下载量 **397,624**（2026-09-04→09-10）· dist-tags 三条：`latest 3.3.11` / `next 2.1.0-next.1` / `beta 3.0.0-beta.56`。

**子路径与未声明依赖（`exports` 实测）**：

```
./react-native   → react-native.mjs      （browser condition 落 react-native.web.mjs）
./react          → react.mjs
./reanimated     → reanimated.mjs        → import ... from 'react-native-reanimated'   ← 未声明
./keyboard       → keyboard.mjs          → import ... from 'react-native-keyboard-controller' ← 未声明
./keyboard-legacy, ./section-list, ./animated
```
两个未声明的包**都不在**本仓依赖里，也都不在 `bundledNativeModules.json`（`react-native-keyboard-controller` 零命中）。⚠️ `react-native-keyboard-controller` 正是 SIGLA-618 已裁定要引的那个包（feel-layer FINDINGS），若两票都落地则该条自然满足；`react-native-reanimated` 本仓已有 `~4.5.1`。

### 3.4 维持 RN 内置 `FlatList`（对照项）

| 判据 | 结论 | 证据 |
|---|---|---|
| ① New Architecture | ✅ | RN 本体，随 0.86.3 走 Fabric |
| ② config plugin / 纯 JS | ✅ | 无新增依赖 |
| ③ 双端对等 | ✅ | RN 官方组件 |
| ④ 维护活跃 | ✅ | 随 RN 发版 |
| ⑤ 可退出 | n/a（已在仓内） | |
| ⑥ Expo 矩阵 | **①态** | `react-native = 0.86.3` 在矩阵内且本仓对齐 |

RN 官方对它的定位原文：「A **performant interface for rendering basic, flat lists**, supporting the most handy features」；官方性能页对列表只给两条工具建议（Dev Menu 的 Perf Monitor 与 systrace）并强调「**JS 线程性能在 dev 模式下严重劣化，务必在 release build 测**」。

⚠️ RN 官方文档**不推荐**任何第三方列表库；唯一 Expo 官方口径的对比文章是 2024-11-07 的博客《What is the best React Native list component?》，它比较的是 ScrollView / FlatList / SectionList / FlashList，结论是 FlashList「the list component React Native developers should use in 95% of the apps」——但该文**发表于 FlashList v2（2025-07）与 Legend List 1.0（2025-04）之前，全文未提 Legend List**，按 SIGLA-606 的证据标准只能当线索，不能当依据。

---

## 4. 实测数据

### 4.1 ✅ 已实测：包体积（**孤岛口径**，非 SIGLA-609 的 export 口径）

**做法**（全程只读本仓 `node_modules`，未装任何包、未改 `package.json`）：`npm pack` 把两个候选解到 `/tmp`，用本仓 `esbuild@0.28.1` 各打一个只含该库的 bundle（`--bundle --format=cjs --platform=neutral --target=es2018 --minify`，把 `react` / `react-native` / `react-native-reanimated` / `react-dom` / `react-native-keyboard-controller` 标 external），再用本仓 `node_modules/hermes-compiler/hermesc/osx-bin/hermesc -emit-binary -O` 编成 Hermes 字节码。

| 库 | 入口 | esbuild minified | **Hermes bytecode** | 占 Android 基线 |
|---|---|---|---|---|
| `@shopify/flash-list@2.3.2` | 只 `import { FlashList }` | 60,106 B | **95,107 B** | +0.47% |
| `@shopify/flash-list@2.3.2` | `export *`（全导出） | 65,612 B | **108,692 B** | +0.54% |
| `@legendapp/list@3.3.11` | 只 `import { LegendList }` from `./react-native` | 126,695 B | **188,727 B** | +0.94% |
| `@legendapp/list@3.3.11` | `export *` from `./react-native` | 129,766 B | **195,639 B** | +0.97% |
| RN `FlatList` | — | — | **0**（已在 `react-native` 内） | 0 |

对照基线来自 SIGLA-609 §5.1（SDK 57，2026-09-11）：Android Hermes bytecode `20,176,183 B`、iOS `19,995,136 B`。

🔴 **这个口径的四条局限，用数字前必须一起读**：
1. **不是 Metro**。esbuild 的转换与 minify 策略跟 Metro + `babel-preset-expo`（含 React Compiler、NativeWind JSX runtime、Reanimated worklets 插件）不同，产物字节数不可互换。
2. **不是 export 增量**。Hermes 编译不保持逐模块线性关系（SIGLA-609 §6 已就 per-package 归因立过同一条 caveat），孤岛编译出的 95 KB **不等于**整包 export 后会增加 95 KB。
3. `@legendapp/list` 的 `use-sync-external-store/shim`（约 72 KB 磁盘）已含在其数字里；`@shopify/flash-list@2.3.2` 零运行时依赖，无此项。
4. **未含原生侧**——两库都是纯 JS，原生侧增量应为 0，但**未经 Release 构建验证**。

**要拿到 SIGLA-609 口径的真数字，需要**：装包 → 改至少一个渲染点 → `EXPO_ATLAS=1 npx expo export --platform ios --platform android` 各跑一轮 before/after → 按 per-package bucket 归因。本票被要求不改生产代码，故未做。

### 4.2 ✅ 已由 SIGLA-661 补齐：运行时 before/after（本票当时未跑，数字见 §4.5）

> 🔄 **2026-09-12 更新**：本小节记录的是 SIGLA-610 调研当日（2026-09-11）的状态。两条阻塞已分别由
> [SIGLA-633](https://linear.app/forsigner/issue/SIGLA-633)（驱动移植到 agent-device）与
> [SIGLA-661](https://linear.app/forsigner/issue/SIGLA-661)（真的换组件做 A/B）解掉，**数字见 §4.5**。
> 以下原文保留，作为「当时缺什么、打算怎么补」的记录，不再是现状。

**结论先说清楚：本票对「换了会不会更快」零实测数字，不做任何性能主张。** 按 SIGLA-606 证据标准，也不引用任何第三方 benchmark（FlashList 官方 README 的对比图、Legend List README 的「faster than FlatList and other list libraries in most scenarios」、Expo 2024 博客的结论，**一条都不作为依据**）。

**缺什么**（两条阻塞叠加，任何一条单独存在都测不了）：

| # | 阻塞 | 出处 / 实测 |
|---|---|---|
| 1 | **必须真的换组件才能测 before/after**。虚拟化收益只在真实渲染路径上出现，无法靠隔离 harness 模拟本仓的行内 WS 订阅（`PerpMarketRow` 的 `useMarketMid`）、NativeWind 样式解析、React Compiler 产物。 | 本票任务约束：不改生产代码 |
| 2 | **SIGLA-609 §3 的三条阻塞一条未解** | ① `tooling/mobile-performance/run.mjs:131,178` 仍硬编码 `~/.maestro/bin/maestro`，本机 `which maestro` 为空，且 ADR-0116 已撤走 Maestro 的驱动角色；驱动移植到 agent-device 是 SIGLA-633，未做。② `WorkloadProbe.m` 打的 `RCTMountingManager.performTransaction:` 未在 RN 0.86.3 上复验。③ `xcrun devicectl list devices` 只有一台 iPhone 16（`iPhone17,3`），而 SIGLA-582 的验收入口**只接受** `marketingName == "iPhone 17"`；Android 侧零真机，只有 `Medium_Phone_API_36` emulator，且 SIGLA-609 §4.4 已裁定 **Android 运行时基线本轮留白**。 |

**怎么补**（复用 SIGLA-609 §4.3 继承下来的四条协议，一条不改）：

1. 交互计时 = **原生触摸时间戳 → 首次可见像素变化**；不接受 `onPress` 回调 / rAF / sheet presented 回调 / 驱动器的等待时间。
2. hitch **绑定当时的系统刷新率**报告，不假设固定 60/120 Hz；逐帧样本不足则该轮作废，不得外推。
3. 每个 raw artifact 采集后立即算 SHA256 写 manifest；P95 由入口从原始毫秒数组重算。
4. 计时轮不与重型 profiler 叠跑。
   另加两条本仓既有约束：Release 口径（`dev=false, minify=true`）；采基线时不得同时跑构建 / 全量测试 / profiler。

**最小可跑的实测票形状**（属实现票，不在本 map）：

| 场景 | 建议列表 | 为什么选它 | 要新写的东西 |
|---|---|---|---|
| **最长列表** | `VaultTab` All 档（9,465 行） | 全仓最长，虚拟化差异若存在必在此暴露 | 滚动动作（`tooling/mobile-performance/` 的 journey **零滚动动作**，SIGLA-609 §2 已记） |
| **高频更新 + 长列表** | `PerpMarketsTab`（518 行，行内 WS） | 唯一同时满足「长」与「每行独立高频重渲」的面；也是 recycling 语义最可能出问题的面（§6.1） | 同上 + 回放服务喂稳定行情时间线（`run.mjs` 已有 1200 tick / 100ms 的固定时间线，可复用） |
| **对照组（预期负收益）** | `PreferencesScreen`（17 行） | 用来证伪「短列表换了也不亏」 | 同上 |
| **订单簿** | — | 🔴 **建议不测**：它不是滚动列表（§2.3），没有 before/after 可言。若仍要出数，测的应是「换成列表之后变慢多少」，那是另一张票 | — |

⚠️ **一条从 SIGLA-609 继承的副作用要记在案**：SIGLA-606 的 Notes 把「性能（低端 Android 兑现最明显）」写成整个性能档的排序依据，而 Android 运行时基线已被裁定留白 ⇒ **本票（610）的任何收益主张都不能建立在「低端 Android 会更明显」上**，只能建立在 iOS 数字 + 包体积 + 架构论证上。

### 4.3 ✅ 已实测：数据量级（HL 线上，2026-09-11）

这些不是性能数字，是**输入规模**——决定「哪些列表够长值得换」的唯一客观量。全部用 `curl` 打 HL 生产 endpoint 现查。

| 面 | endpoint / 来源 | 计数 |
|---|---|---|
| perp universe（主 DEX） | `POST api.hyperliquid.xyz/info {"type":"meta"}` | **234**（其中 `isDelisted` 56） |
| perp multiverse（含 HIP-3） | 同上逐 dex（`perpDexs` 返回 11 个，含 `(main)`） | **518** = 234 + xyz 120 + hyna 25 + km 23 + mkts 23 + cash 17 + flx 16 + vntl 15 + para 35 + io 9 + abcd 1 |
| spot universe | `{"type":"spotMeta"}` | **326** pair（tokens 501） |
| outcome questions | `{"type":"outcomeMeta"}` | **19** questions / 159 outcomes |
| validators | `{"type":"validatorSummaries"}` | **35** |
| **vaults** | `GET stats-data.hyperliquid.xyz/Mainnet/vaults`（`contexts/vaults/src/headless/providers/vaultsRuntime.ts:19,25` 构造） | 🔴 **9,472** 行 → 滤掉 7 条 `child` 关系后 **9,465** 进列表；其中 `isClosed` 的 **6,353** 个**不被过滤** |
| locales | `packages/i18n-locales/src/index.ts:28` | **17** |
| 历史表 | `contexts/portfolio/.../accountActivityProjection.ts:30` | 每表封顶 **30** |
| 订单簿 | `screens/trade/order-book/orderBookDepth.ts:39` | 两侧合计 ≤ **20**（每侧 ≤10） |

⚠️ 这些是 **mainnet 当日快照**，会随协议增长变化（perp universe 尤其）。VaultTab 的 9,465 是今天的数，不是上限。

### 4.4 ✅ 已实测：FlashList 自带的 benchmark 工具（本仓可用性核查）

`@shopify/flash-list` 的 `src/index.ts` 另导出一套自测工具：`useBenchmark` / `useFlatListBenchmark` / `useDataMultiplier` / `JSFPSMonitor` / `autoScroll`。

🔴 **不能拿它当本仓的性能证据**，两条理由：
1. `JSFPSMonitor` 量的是 **JS 线程 FPS**（rAF 计数），与 SIGLA-609 协议第 1 条（原生触摸 → 首次可见像素）和第 2 条（hitch 绑当时刷新率）**口径不同**，属协议明确排除的那一类。
2. 它要求把 benchmark 组件挂进 App —— 同样是改生产代码。

作为**辅助工具**它是有价值的（`useFlatListBenchmark` 恰好是 before/after 的现成对照组），但要用必须在实现票里先把它的输出与 SIGLA-609 协议对齐，或明确标为「辅助指标，不入基线」。

### 4.5 ✅ 已实测：运行时 before/after（三场景，SIGLA-661，2026-09-12）

补的是 §4.2 留下的那块空白。当时两条阻塞——「必须真的换组件」与「驱动仍钉在 Maestro」——分别由
SIGLA-661（本节）与 SIGLA-633 解掉。**先读完 §4.5.1 的口径和偏差再看数**。

#### 4.5.1 口径与偏差

| 项 | 本轮实际 |
|---|---|
| 采集入口 | `tooling/mobile-performance/list-virtualization.mjs`（新写） |
| 滚动动作 | `list-scroll-{vault,perp-markets,preferences}.ad`（新写，harness 原有 journey 零滚动动作）：每场景 6 次上滑 + 6 次下滑，间隔固定 800ms，折返点留截图证明手势真的推走了列表 |
| 驱动 | agent-device `0.21.0`（SIGLA-633 移植后）。**导航与数据门用 a11y 选择器**（`id="market-row-BTC"` 等业务组件自带的 id、以及列表外的文本），**手势本身是坐标 fling**——一次 fling 没有语义 target 可点。**零环境变量拼选择器**。回读校验 = 折返点与首尾截图 |
| 设备 | iPhone 17 **simulator**（iOS 26.5）；逐帧实测刷新率 **60Hz**（`16.667ms`），非假设。🔴 **与 SIGLA-661 票面「本票用 iPhone 16 出数」有出入**，见偏差 6 |
| bundle 口径 | `dev=false / lazy=false / minify=true` 的 production bundle（9898 改写 manifest 得到） |
| 变体切换 | `apps/mobile/src/ui/perf-list/PerfList.tsx` 一行 re-export，每个 bundle 只含一个生效实现，无运行时分支 |
| 每格样本 | 3 轮 × 12 次原生触摸 = **36 个 1 秒窗口**，每格 2,088–2,152 个帧间隔 |
| 汇总 | `tooling/mobile-performance/list-virtualization-evidence.mjs`，P95 由**原始毫秒数组**重算 |

**协议四条（SIGLA-609 继承）逐条落位**：① 窗口起点是 `TouchProbe.m` 钩 `UIApplication sendEvent:`
拿到的 `UITouch.timestamp`，不认 `onPress` / rAF / 驱动器等待时间；② 刷新间隔由每帧当时的
`targetTimestamp` 推导，逐帧样本不足时分析器直接抛错、该轮作废，不外推；③ 每个 raw artifact 采集后
立即算 SHA256 写 manifest；④ 计时轮不接 profiler——采集入口显式拒绝 `--profile`。
另：每轮都断言工作区干净（`workingTreeClean`），四个变体各自 `git archive` 归档源码 + lockfile + bundle 校验和。

🔴 **九条偏差，用数前必须一起读**：

1. **不是真机**。CADisplayLink 回调间隔是原生主线程的帧调度样本，不等同 GPU 实际呈现。数字**只在同一台
   simulator 的 before/after 之间可比**，不可跨设备比较、不可当真机基线（Apple 明确建议 hitch 在真机上测）。
   Android 侧仍按 SIGLA-609 §4.4 留白。
2. **native 侧是 dev-client，不是 native Release**。Release 口径只落在 `dev=false / minify=true` 的
   production bundle 上。原因是硬的：AC 要求 `PerpMarketsTab` 那轮吃 9898 的 1200 tick / 100ms 固定
   时间线，而回放靠 dev-client 重定向到 `localhost:9898`，native Release 吃内嵌 bundle、重定向不了；
   三个场景若不同口径就不可比，故全部落在同一条诊断 bundle 路径（与 SIGLA-577/578/580 同）。
3. **`PerpMarketsTab` 量到的是 208 行，不是生产的 518 行**。回放 fixture 的 `perpDexs` 返回 `[null]`
   ⇒ 仅主 DEX。固定时间线换来了 before/after 落在同一条行情上，代价是行数只有生产规模的 40%。
4. **四个变体的 bundle 里都含全部三个候选**——AC#2 的 remap 探针屏（`app/list-remap-probe.tsx`）把它们
   一起 import，expo-router 建路由树时带上了。⇒ 变体间 ~500 B 的体积差**不是装包增量、不得当包体积证据**
   （包体积仍只有 §4.1 的孤岛口径）；对滚动计时它是四个变体共同承担的常量偏置，不偏向任何一方。
5. **`VaultTab` 走真实网络**（`stats-data.hyperliquid.xyz` 不被 `replayBootstrap` 拦截），行数随协议增长漂；
   汇总当时实测 9,472 行（滤掉 7 条 `child` 后 **9,465** 进列表，其中 `isClosed` 的 6,354 个不被过滤）。
6. 🔴 **设备档位与票面不一致**。SIGLA-661 的「不做」写「本票用 iPhone 16 出数并在证据里写明档位」，
   那句话的语境是**真机**（`xcrun devicectl list devices` 本机只有 iPhone 16，而 SIGLA-582 的验收入口钉死
   `marketingName == "iPhone 17"`）。本轮**完全没用真机**，跑在 harness 默认的 `SIGLA_PERF_DEVICE="iPhone 17"`
   simulator 上 ⇒ SIGLA-582 的真机闸一步没碰，但**用的不是 iPhone 16 档位**。四个变体同机同档，
   组内可比性不受影响；跨档位外推本来就被偏差 1 禁掉。
   ✅ **2026-09-12 大佬裁定：不用 iPhone 16 重采**，本节数字即终稿。⇒ 引用这些数字时，档位一律写
   「iPhone 17 simulator」，**不得**写成或默认为 iPhone 16；后续任何票要 iPhone 16 档位的数，得自己重采。
7. **`SpotMarketsTab` 也被连带换了实现**（`useMarketListScroll` 的 ref 类型被 `PerpMarketsTab` 与它共用，
   放宽后两处必须同时换）。它**不在场景表里、本轮没测**，只是 spike 分支上的第 4 个渲染点。
8. **逐轮 manifest 里的 `productionBundleSha256` 与 `perfListSwitch` 两个字段当时是错的**：前者因为入口手拼
   bundle URL、Metro 回了 6 KB 的 `UnableToResolveError` JSON（四个变体错得一模一样），后者的选择器匹配到了
   注释行。两处已在入口修掉（bundle URL 改成用 9898 manifest 的 `launchAsset` 并加体积下限断言）。
   **这一轮的真值是事后按同一 commit 重取的**（`bundle-identity.json` 自带 `provenance` 字段写明），
   不是采集当轮抓取；开关行则由汇总入口从 commit 现读。源码归档与 lockfile 校验和不受影响。
   ⚠️ 「Hermes 校验和」本轮**没有**——诊断路径上 Metro 直出的是 minified JS，Hermes 字节码在设备侧编译，
   `preserve-baseline.mjs` 要的那种 `main.jsbundle` 只有 native Release 才有（见偏差 2）。
9. **截图的校验和是汇总时补齐的**。采集入口当时只把逐帧 ndjson 与 hitch 报告写进 manifest，
   截图漏在外面；汇总入口现在把整个 `runs/` 逐文件算进 `artifactDigests`，入口也已改成当场算。

#### 4.5.2 输入规模

| 场景 | 行数 | 来源 |
|---|---|---|
| `VaultTab` All 档 | **9,465** | `stats-data.hyperliquid.xyz/Mainnet/vaults`，真实网络 |
| `PerpMarketsTab` | **208**（`isDelisted` 53） | 回放 fixture 的冻结 metadata，仅主 DEX（生产是 518，见偏差 3） |
| `PreferencesScreen` | **17** | `packages/i18n-locales` 的 `LOCALES` |

#### 4.5.3 数字

每格 36 个触摸窗口。hitch = 该帧间隔 > 当时刷新间隔的 1.5 倍；`丢帧当量` = Σ max(0, actual/expected − 1)，
即整格「总共丢了多少帧的时长」，比 hitch 计数更抗阈值选择。

| 场景 | 变体 | 帧间隔样本 | hitch | hitch/窗口 | P95 | P99 | 最大帧间隔 | **丢帧当量** |
|---|---|---|---|---|---|---|---|---|
| **VaultTab（9,465 行）** | `FlatList`（before） | 2,091 | **70** | 1.94 | 16.667 | 37.307 | 141.267 | **110.8** |
| | `flash-list@2.0.2` | 2,139 | 10 | 0.28 | 16.667 | 21.482 | 59.515 | **17.2** |
| | `flash-list@2.3.2` | 2,143 | 11 | 0.31 | 16.667 | 19.668 | 58.175 | **14.5** |
| | `legend-list@3.3.11` | 2,145 | 14 | 0.39 | 16.667 | 19.535 | **37.988** | **13.3** |
| **PerpMarketsTab（208 行 + 行内 WS）** | `FlatList`（before） | 2,088 | **71** | 1.97 | 16.667 | 35.463 | 177.623 | **88.9** |
| | `flash-list@2.0.2` | 2,149 | 11 | 0.31 | 16.667 | 17.898 | **29.125** | **9.3** |
| | `flash-list@2.3.2` | 2,146 | 9 | 0.25 | 16.667 | 21.494 | 46.633 | **13.6** |
| | `legend-list@3.3.11` | 2,146 | 13 | 0.36 | 16.667 | 18.225 | 136.655 | **19.3** |
| **PreferencesScreen（17 行，对照组）** | `FlatList`（before） | 2,148 | 4 | 0.11 | 16.667 | 16.667 | 86.455 | **12.2** |
| | `flash-list@2.0.2` | 2,152 | 3 | 0.08 | 16.667 | 16.667 | 75.033 | **8.0** |
| | `flash-list@2.3.2` | 2,148 | 4 | 0.11 | 16.667 | 16.667 | 83.716 | **12.0** |
| | `legend-list@3.3.11` | 2,151 | 2 | 0.06 | 16.667 | 16.667 | 92.964 | **9.0** |

#### 4.5.4 这些数字说了什么、没说什么

**说了的**：

1. **两个长列表场景上，三个候选相对 `FlatList` 都是数量级改善，且彼此不分伯仲。**
   hitch 计数 70/71 → 9~14（**约 5–8 倍**），丢帧当量 110.8/88.9 → 9.3~19.3（**约 5–8 倍**）。
   同一段墙钟时间里 `FlatList` 少出 50~60 帧（2,088–2,091 vs 2,139–2,152），方向一致。
2. **差异全在尾部，不在中位。** 三个场景所有变体的 P50 与 P95 都是 `16.667ms`（= 满帧）。
   分辨力在 P99 / 最大帧间隔 / 丢帧当量上。⇒ **「P95 帧时间」这个指标在本场景下选不出胜负**，
   谁拿它来论证都是在用一个恒等于满帧的数说话。
3. **对照组证伪成功，但方向与「换了会亏」的预期相反**：17 行的 `PreferencesScreen` 上四个变体统计上
   不可分（hitch 2~4，丢帧当量 8.0~12.2，差异远小于长列表场景的量级）。⇒ 本轮**没有量到**短列表
   换库的运行时惩罚；但也**没有量到收益**——短列表换库的理由不能建立在运行时数字上（§2.1-C 的
   「换了是净增开销」在本轮口径下未被证实，也未被证伪）。
4. **三个候选之间没有可分的运行时胜负。** 长列表两场景里三者的丢帧当量都落在 9.3–19.3，互有胜负
   （vault 上 legend 最好、perp 上 flash-2.0.2 最好），差异小于场景间的波动。
   ⇒ **在 flash-list 与 legend-list 之间做选择，本轮运行时数字不提供依据**；判据⑥（§3.1）、
   维护活跃度（§3.2/§3.3）、以及 §4.5.5 的 remap 实测才是有区分度的轴。
5. `flash-list@2.0.2`（Expo 矩阵 pin）与 `@2.3.2`（npm latest）**运行时不可分**。
   ⇒ 若引 flash-list，判据⑥ 的①态 vs ②态之争**不需要**拿运行时性能来权衡。

**没说的**：真机数字 · Android 数字 · native Release 数字 · 冷启动 / TTI（那是 SIGLA-632）·
包体积 export 口径增量（§8-2 仍未测，且本轮 bundle 因偏差 4 更不能用）· 518 行满规模下的 perps 行为 ·
recycling × shared value 的视觉症状（§8-9，本轮只量帧，未逐帧比对渲染正确性）。

#### 4.5.5 🔴 附带解掉 §8-8：`remapProps` 在两个候选上的实测结果

§7.2 点名「全票最可能翻车」的那条，实测结果是**对一半**。探针
（`apps/mobile/src/screens/dev/ListRemapProbe.tsx`，spike 分支）判据取**渲染后的滚动内容高度**
而不是「prop 有没有传下去」——§7.2 的失败模式正是「prop 原样透传但没人解析」，只看 prop 会把失败读成成功。
三行 × 40pt = 120pt 裸内容，`pb-6` 在本仓 NativeWind 下现测 **21pt**（原生 rem 默认 14，不是 web 的 24）。

| 注册方式 | `FlatList`（出厂已注册） | `flash-list@2.0.2` | `flash-list@2.3.2` | `legend-list@3.3.11` |
|---|---|---|---|---|
| `remapProps` | 141 ✅ | 141 ✅ | 141 ✅ | 🔴 **120（完全不生效）** |
| `cssInterop` | — | 141 ✅ | 141 ✅ | 141 ✅ |

**机理**（本仓实测，非推断）：两个候选的 `dist` 都是 `React.createElement` 编译产物、零 `jsx-runtime`
引用，本身都不被 NativeWind 的 `wrapJSX` 换型。差别在转发形态——

- `flash-list` 把未识别 props 经 `...rest` 原样交给 `Animated.ScrollView`
  （`dist/recyclerview/RecyclerView.js:31,357` + `dist/recyclerview/components/CompatScroller.js:2`），
  而 `Animated` 包装层是 **RN 自己的源码**、由 Metro 带 NativeWind jsxImportSource 转译，
  其内层 `<ScrollView>` 被换成 cssInterop 版，`remapProps` 埋的 placeholder 在那里被解析 ⇒ 生效。
- `legend-list` 把 `contentContainerStyle` 显式解构后再套一层嵌套数组转发
  （`react-native.js:6130,6219-6222`），`remapProps` 的 placeholder 到不了解析点 ⇒ 不生效。
  **具体失败步骤未逐步隔离**（已知它同样落在 `ReactNative.Animated.ScrollView` 上，`react-native.js:5993`）。
  `cssInterop` 在渲染前就把 className 解析成真样式、不依赖下游有人认领 placeholder，故对它是唯一可行接法。

⇒ 本轮 A/B 的接法：**flash-list 用 `remapProps`**（与 before 的 `FlatList` 同一档开销，A/B 才对齐），
**legend-list 用 `cssInterop`**。这条不对称本身也是一条选型输入：legend-list 要多接一层
渲染期 interop，而它是否在长列表上有额外成本，本轮口径下未单独拆分。

---

## 5. 与 `@gorhom/bottom-sheet` / `SheetFlatList` 共存

### 5.1 本仓现状：`SheetFlatList` 是什么

`apps/mobile/src/ui/sheetHost.tsx:16,45`：

```ts
import { BottomSheetBackdrop, BottomSheetFlatList, BottomSheetModal, BottomSheetView, ... } from "@gorhom/bottom-sheet";
...
export { BottomSheetFlatList as SheetFlatList };
```

即 `SheetFlatList` = gorhom 的 `BottomSheetFlatList` 直接改名再导出，零包装。消费点 **1 个**（`screens/chart/kline/IndicatorsSheet.tsx:90`）；另 1 个 sheet 列表（`platform/market-picker/MarketPickerSheet.tsx:392`）**绕过了这个门，直接 import `BottomSheetFlatList`**（`:7`）——⚠️ 这违反 ADR-0063 与 `apps/mobile/AGENTS.md:35` 的「gorhom import 只准在 `sheetHost.tsx`」，是个既存事实，与本票正交，**报告，不改**。

`sheetHost.tsx:32` 的行注释说明了它存在的理由：「长列表 sheet（选币）传固定 `snapPoints`，body 自带 `BottomSheetFlatList` 内滚」。

### 5.2 ✅ 官方出口存在：`useBottomSheetScrollableCreator`（本仓装的版本已有）

**结论：能换，且官方文档逐字点名了这两个库。**

本仓 `@gorhom/bottom-sheet@5.2.14` 实测：

- `node_modules/@gorhom/bottom-sheet/src/index.ts` 同时导出 `BottomSheetFlashList`（从 `./components/bottomSheetScrollable`）与 `useBottomSheetScrollableCreator`（从 `./hooks/useBottomSheetScrollableCreator`），以及低层 `createBottomSheetScrollableComponent`。
- `src/hooks/useBottomSheetScrollableCreator.tsx` 的 JSDoc 原文：

  > A custom hook that creates a scrollable component for third-party libraries like **`LegendList` or `FlashList`** to integrate the interaction and scrolling behaviors with th BottomSheet component.

  示例代码（JSDoc 内）：
  ```tsx
  const BottomSheetLegendListScrollable = useBottomSheetScrollableCreator();
  <LegendList renderScrollComponent={BottomSheetLegendListScrollable} />
  ```
- 官方 hooks 文档（`website/docs/hooks.md:91-111`）给的是同一段，`import { LegendList } from '@legendapp/list'`。

**实现原理**（读源码，不猜）：该 hook 返回一个组件，内部把收到的 props 转交 `BottomSheetScrollView`，并把 `data` prop 丢掉：

```tsx
return useCallback(function useBottomSheetScrollableCreator({ data: _, ...props }: T, ref?) {
  return <BottomSheetScrollView ref={ref} {...props}
    focusHook={focusHook} scrollEventsHandlersHook={scrollEventsHandlersHook}
    enableFooterMarginAdjustment={enableFooterMarginAdjustment} />;
}, [...]);
```

⇒ 接线要求只有一条：**候选库必须支持 `renderScrollComponent`**。实测两者都支持——FlashList 在官方 usage 文档里有 `renderScrollComponent` 章节（`documentation/docs/fundamentals/usage.md:643`）；Legend List 的 `react-native.d.ts` 里 `renderScrollComponent` 出现 2 次（在 `LegendListPropsBase` 与 `LegendListPropsOverrides` 的 Omit 列表里，即根导出把它重新收口了，**具体签名未逐字核对 ⇒ 未确认**）。

### 5.3 `BottomSheetFlashList` 已被官方弃用

`node_modules/@gorhom/bottom-sheet/src/components/bottomSheetScrollable/BottomSheetFlashList.tsx` 的运行时行为：

```tsx
useMemo(() => {
  if (!FlashList) { throw 'You need to install FlashList first, `yarn install @shopify/flash-list`'; }
  console.warn('BottomSheetFlashList is deprecated, please use useBottomSheetScrollableCreator instead.');
}, []);
```

官方文档页（`website/docs/components/bottomsheetflashlist.md:11-15`）顶部是一个 warning 框：

> The `BottomSheetFlashList` has been deprecated in favor of a simpler approach using `useBottomSheetScrollableCreator`.

另外两条源码事实：
- FlashList 是**可选依赖**，用 `try { FlashList = require('@shopify/flash-list') } catch (_) {}` 引入，源码注释写明「since FlashList is not a dependency for the library we try to import it using metro optional import」。`@gorhom/bottom-sheet@5.2.14` 的 `dependencies` 只有 `@gorhom/portal@1.0.14` + `invariant@^2.2.4`，确实不含 flash-list。
- 它本地定义的 `FlashListProps<T>` 还带着 `estimatedItemSize?: number` —— 这是 **v1 的形状**（v2 已废弃该 prop，§7.1），说明这个组件是按 FlashList v1 写的。

⇒ **若要换 sheet 内列表，正确的接法是 `useBottomSheetScrollableCreator` + `renderScrollComponent`，不是 `BottomSheetFlashList`。**

### 5.4 已知 issue / 版本要求

| 项 | 事实 |
|---|---|
| 版本要求 | `useBottomSheetScrollableCreator` 在本仓装的 `5.2.14` 上**已存在**（源码实测）。**它从哪个 5.x patch 起引入，未确认**——GitHub 上关联的是 2025-08 的一次 API 修订（维护者 @gorhom 于 2025-08-18 在 X 上公布）与 issue #2414「Add BottomSheetLegendList」（2025-08-14 开、2025-08-17 关） |
| 🟠 官方 mock 不含该 hook | `node_modules/@gorhom/bottom-sheet/mock.js` 实测 `grep -c useBottomSheetScrollableCreator` = **0**。对应上游 issue **#2580「[Bug]: useBottomSheetScrollableCreator is not a function on Jest mock」**（2025-12-03 开，已 closed，但 `5.2.14` 的 `mock.js` 里仍然没有）。⚠️ **对本仓影响有限**：本仓不用官方 mock，走的是每个测试文件自己 `vi.mock("@gorhom/bottom-sheet", ...)`（§2.5） |
| FlashList × bottom-sheet 的 open issue | `Shopify/flash-list` 里搜 `bottom-sheet` 共 8 条，open 的 3 条：#1864「Glith on rendering new item」(2025-08-26) · #1939「**Touch events not working in FlashList v2**」(2025-10-07) · #2299「FlashList v2 (Android): tap-to-edit focuses the wrong row's TextInput」(2026-05-27)。**这三条的正文是否真与 bottom-sheet 相关、还是只在环境信息里提到该包，未逐条核实 ⇒ 未确认** |
| LegendList × bottom-sheet | `LegendApp/legend-list` 里搜 `bottom-sheet` 共 2 条，**均已 closed**：#306「Issue when using sticky headers and bottomsheet」(2025-09-07) · #69「Ability to pass scroll component implementation」(2025-01-16)。后者正是 `renderScrollComponent` 这条能力的来源 |

### 5.5 本仓换 sheet 列表的两个接线点

| 位置 | 现状 | 换后形状 |
|---|---|---|
| `apps/mobile/src/ui/sheetHost.tsx:45` | `export { BottomSheetFlatList as SheetFlatList }` | 改成在本文件内 `useBottomSheetScrollableCreator()` 造一个 scrollable 并 export，或直接 export 该 hook——⚠️ 但 hook 必须在组件内调用，不能在模块作用域；⇒ `SheetFlatList` 从「一个组件」变成「一个要在消费点调 hook 再拼装的形状」，**这是一处真实的 API 形状变化**，两个消费点都要改 |
| `apps/mobile/src/platform/market-picker/MarketPickerSheet.tsx:7,392` | 直接 import gorhom | 同上；顺带可把 ADR-0063 的越门修回来（**属顺带改动，交大佬定**） |

---

## 6. Reanimated / worklets 共存坑

### 6.0 本仓的 Reanimated 面（引自 animation-layer FINDINGS，本票复核未变）

生产代码里 import `react-native-reanimated` 的文件 **8 个**，全在 `apps/mobile/src`：`ui/useLineTabsIndicator.ts` · `ui/LineTabs.tsx` · `ui/SwipeTabs.tsx` · `ui/usePercentSliderInteraction.ts` · `ui/PercentSlider.tsx` · `ui/Coin.tsx` · `screens/trade/positions/tpsl/PositionTpslSheetView.tsx` · `screens/trade/positions/tpsl/RoeSlider.tsx`。

🔴 **与本票的交集是 0**：这 8 个文件里**没有一个**是 §2.1 表里的列表渲染点，也没有一个渲染在列表 item 内部。唯一沾边的是 `ui/Coin.tsx`（远程 logo 淡入，用 `useSharedValue` + `useAnimatedStyle` + `withTiming`），而它**正是 `PerpMarketsTab.tsx:65` 的行内组件**——见 §6.1，这是本节最实的一条。

`sheetHost.tsx` 零 reanimated import（开合动画 100% 是 gorhom 内置行为）。ADR-0122 已裁定动画层维持裸 Reanimated 4 + 显式采纳 CSS animations，本票不改这条。

### 6.1 🔴 真正的坑不是「库和 reanimated 打架」，是 **recycling × shared value**

FlashList 官方 reanimated guide 原文（`documentation/docs/guides/reanimated.md`）：

> You can use hooks such as `useSharedValue` as you would in a normal view. The difference is that **since views get recycled, a value can transfer to an unrelated component.** You will need to reset such values when a view is recycled - for this, you can pass a prop that uniquely identifies the cell (such as `id` of an item) and run a callback via `useEffect`.

对应本仓：`apps/mobile/src/ui/Coin.tsx` 在 `PerpMarketsTab` / `SpotMarketsTab` / `MarketPickerSheet` 的每一行里；它持有一个 `useSharedValue`（`:62`）驱动 opacity 淡入（`:84` `withTiming(1, { duration: 100, reduceMotion: ReduceMotion.System })`）。**换成任何带 recycling 的列表后，这个 shared value 会跨 item 复用** ⇒ 具体表现（logo 该淡入时不淡、或已淡入的直接跳）**未实测**，但机理由官方文档明确点出。

两个候选对这条的处理方式不同：

| | recycling 默认 | 关闭开关 | 配套 hook |
|---|---|---|---|
| FlashList v2 | **始终回收**（`disableRecycling` 是内部 prop，`2.1.0` 的 #1835 明确「Remove `disableRecycling` documentation **to deter developers from using internal prop**」） | 无公开开关 | `useRecyclingState(initial, deps, onReset)`（带 reset 回调）· `useLayoutState` · `useMappingHelper` |
| Legend List | 🔴 **默认 `false`（不回收）** | `recycleItems?: boolean` 是**公开 prop**，README 原文：「`false` (default): Creates new item components every time. Less performant but safer if items have complex internal state.」 | `useRecyclingState` · `useRecyclingEffect` · `useIsLastItem` · `useSyncLayout` |

⇒ 事实陈述：**Legend List 的默认值让本仓的 `Coin` 淡入不会踩这个坑，FlashList 的默认值会。** 但 Legend List 的这个默认值同时意味着「默认档位不吃回收收益」——它自己的 README 把 `recycleItems: true` 列在「Recommended props (Improves performance)」里。

FlashList 官方迁移清单里另有两条同型提醒（`usage.md:34-48`「Important things to know」）：

> 2. **Important**: Scan your `renderItem` hierarchy for **explicit `key` prop definitions and remove them**. If you're doing a `.map()` use our hook called `useMappingHelper`.
> 3. Check your `renderItem` hierarchy for components that make use of `useState` and verify whether **that state would need to be reset** if a different item is passed to that component.

🔴 **本仓命中第 2 条**：`screens/chart/kline/IndicatorsSheet.tsx:101` 的 `renderItem` 内层 `<Pressable key={name} ...>` 是一个显式 `key`（`SheetFlatList` 的 item 根节点上）。`screens/trade/order-book/OrderBookPanel.tsx:474` 的 `key={`a${lvl.px}`}` 不在列表内（订单簿不是列表），不算。

### 6.2 flash-list × reanimated：无代码耦合

- `src/` 对 `reanimated` **0 命中**（`grep -rn "reanimated" src` 空）。
- `src/AnimatedFlashList.tsx` 全文三行，用的是 **RN 内置** `Animated`：
  ```ts
  import { Animated } from "react-native";
  import { FlashList } from "./FlashList";
  const AnimatedFlashList = Animated.createAnimatedComponent(FlashList);
  ```
  ⚠️ 这意味着**若要在 FlashList 上挂 reanimated 的 `useAnimatedScrollHandler` 之类，需要自己 `Animated.createAnimatedComponent`（reanimated 的那个）** —— 官方没提供 reanimated 版包装件。本仓当前**没有**这类需求（8 个 reanimated 文件全不在列表面上）。
- Layout animation 侧官方写：「For layout animations, similarly to the React Native API, you need to call `prepareLayoutAnimationRender()` before removing or inserting an element that you want to animate.」该方法在 ref 上（`usage.md:855` 附近的 FlashList methods 章节）。本仓列表面**零 layout animation**，不构成成本。
- GitHub 搜 `repo:Shopify/flash-list reanimated state:open` → `total_count = 3`，且三条的标题都不是 reanimated 专属问题（#2086「FlashList Android crash with Fabric + Edge-to-Edge during rapid data reordering」· #1934 · #1864）。**这三条正文与 reanimated 的实际关系未逐条核实 ⇒ 未确认。**

### 6.3 legend-list × reanimated：有专门集成，但依赖未声明、上游 issue 密集

- 子路径 `@legendapp/list/reanimated` 提供 `AnimatedLegendList`，模块级导入：
  ```js
  import Reanimated, { useAnimatedRef, useAnimatedStyle, useSharedValue, useScrollViewOffset } from 'react-native-reanimated';
  import { internal, LegendList } from '@legendapp/list/react-native';
  ```
  它从主包拿一组 `internal` 符号（`POSITION_OUT_OF_VIEW` / `IsNewArchitecture` / `getStickyPushLimit` / `typedMemo` / `useArr$` / `useCombinedRef` / `useLatestRef` / `useStableRenderComponent` / `getComponent` / `peek$` / `useStateContext`）—— 即这是一个**跨子路径依赖内部 API 的集成**，不是薄包装。
- 🔴 `react-native-reanimated` **不在 `dependencies`、不在 `peerDependencies`、不在 `peerDependenciesMeta`**（peer 只有 `{"react":"*"}`）。同理 `react-native-keyboard-controller`（`./keyboard` 子路径用）。⇒ 安装期零校验、零 warning，版本不匹配只会在运行时炸。
- 上游 open issue（reanimated 面，2026 年内）：
  - **#489**「Sticky headers jitter with AnimatedLegendList — reanimated pin can't stay frame-locked with the scroll (web and iOS New Arch)」（2026-07-06）
  - **#469**「LayoutView is not an animated component when using reanimated LegendList」（2026-06-11）
  - **#440**「entering/exiting and `skipEnteringExitingAnimations` missing in AnimatedLegendList」（2026-05-11）
  - **#487**「itemLayoutAnimation doesn't trigger when appending item to end of list」（2026-07-04）
  搜 `repo:LegendApp/legend-list reanimated` → `total_count = 52`。
- ⚠️ **本仓当前不需要 `AnimatedLegendList`**（无列表面动画需求）⇒ 上述 issue 对「今天换」不构成阻塞，但它们标注了这条集成路径的成熟度。

### 6.4 worklets / bundleMode / `Animated.createAnimatedComponent`

| 关注点 | 事实 |
|---|---|
| `react-native-worklets` | 两个候选的源码 / 产物对 `react-native-worklets` **0 命中**（flash-list `src/` 与 legend-list 全部 `.mjs` 均无）。两库都不写 worklet，不参与 `react-native-worklets@0.10.1` 的 babel 转换 |
| Reanimated bundleMode | **未确认**。本仓 `apps/mobile/babel.config.js` / `metro.config.js` 是否启用了 Reanimated 4 的 bundle mode、以及两个候选在该模式下的行为，本票未核。两库都不引 reanimated 到自身主入口（flash-list 根本不引；legend-list 只在 `./reanimated` 子路径引），**主入口路径上不存在与 bundleMode 的交互面** |
| `Animated.createAnimatedComponent` | flash-list 自己用 RN 内置版本造 `AnimatedFlashList`（§6.2）。若本仓要用 reanimated 版包裹任一候选，属**新写代码**，不是库的既有能力 |
| Fabric | flash-list 强制 Fabric（§1.4）；legend-list 运行时分支（§1.5）。两条 Android/Fabric open issue（flash-list #2292 / #2399）已列在 §3.2 |
| React Compiler | Expo 官方：「the React Compiler will only run on **application code (no node modules)**」⇒ 候选库内部的 `useMemo` 不进编译、不影响 `pnpm react-doctor`。⚠️ **但 FlashList 官方明确要求消费方手动 memo**：`usage.md:34-48` 第 6 条「**Memoizing props passed to FlashList is more important in v2.** v1 was more selective about updating items … We will instead allow developers to ensure that props are memoized」；`onCommitLayoutEffect` 的文档也写「Make sure FlashList's props are memoized」。这与 `react-doctor/react-compiler-no-manual-memoization`（warn，默认启用，说明原文「Delete the `useMemo` / `useCallback` / `memo` call … React Compiler caches it for you」）**方向相反**——这是与 animation-layer FINDINGS §4.2 对 moti 记下的同型冲突，**是否真会掉分未实测**（本仓的 `renderItem` 目前全是内联箭头函数，React Compiler 已在编译它们） |

---

## 7. 迁移成本

### 7.1 API 差异面（逐条，官方文档口径）

**A. `FlatList` → FlashList v2**

官方迁移页（`documentation/docs/v2-migration.md`）的四类改动：

| 类别 | 项 | 本仓是否命中 |
|---|---|---|
| **移除（v1→v2 废弃）** | `estimatedItemSize` · `estimatedListSize` · `estimatedFirstItemOffset` · `onBlankArea` · `disableHorizontalListHeightMeasurement` · `disableAutoLayout` · `MasonryFlashList`（改 `masonry` prop）· `getColumnFlex` | ❌ 全不命中（本仓从没用过 FlashList v1） |
| **`FlatList` 不支持 / 无意义** | 不实现：`columnWrapperStyle` · `debug` · `listKey`；无意义：`disableVirtualization` · **`getItemLayout`** · `initialNumToRender` · `maxToRenderPerBatch` · `recordInteraction` · `setNativeProps` · `updateCellsBatchingPeriod` · `onScrollToIndexFailed` · `windowSize` | ❌ 全不命中——**本仓这 12 个 prop 一个都没用过**（grep 全部 0 命中） |
| **ref 类型变更** | `useRef<FlatList<T>>` → `useRef<FlashListRef<T>>`（`FlashList` 不再能当 ref 类型） | ✅ **命中 1 处**：`screens/markets/useMarketListScroll.ts:2,11` |
| **`CellContainer` 移除** | v2 不再导出，用 `View` | ❌ 不命中（本仓无 `CellRendererComponent`） |

**ref 方法对照**（`usage.md` 的 FlashList methods 章节）：`scrollToOffset({ offset, animated })` **签名与 `FlatList` 逐字相同** ⇒ `useMarketListScroll.ts:24` 那一行 `ref.current.scrollToOffset({ offset, animated: false })` 不用改。`scrollToIndex` / `scrollToItem` / `scrollToEnd` 同样同形；v2 另新增 `getVisibleIndices()` / `getLayout()` / `scrollToTop()` / `getFirstItemOffset()` / `getWindowSize()` / `getFirstVisibleIndex()`。`onScroll` / `onLayout` / `onContentSizeChange` / `scrollEventThrottle` 全是 ScrollView props（官方：「`FlashList`, as `FlatList`, uses `ScrollView` under the hood」）⇒ `useMarketListScroll` 返回的 5 个 prop 全部原样可用。

`onEndReached` / `onEndReachedThreshold` / `ListHeaderComponent` / `ListFooterComponent` / `ListEmptyComponent` / `ItemSeparatorComponent` / `keyExtractor` / `contentContainerStyle` / `keyboardShouldPersistTaps` **全部支持**（`contentContainerStyle` 在 v2 的 changelog 里写「fully supported now」）。本仓用到的 prop 集合与 v2 完全相交。

🟠 **两条语义变化要认**：
- `maintainVisibleContentPosition` **v2 默认开启**。官方 known-issues 第 3 条：「**Data re-ordering can cause items to move.** This is because `maintainVisibleContentPosition` is enabled by default. If you're running into this then you can disable it by setting `maintainVisibleContentPosition={{disabled:true}}`」。🔴 **本仓 `PerpMarketsTab` / `SpotMarketsTab` 有可排序列头（`MarketSortHeader`）+ 实时 ticker 驱动的排序值** ⇒ 数据重排是常态，这条要逐面验。
- `keyExtractor` 从「建议」变成「强烈建议」：`usage.md` 第 7 条「`keyExtractor` is important to prevent glitches due to item layout changes when going upwards. **We highly recommend having a valid `keyExtractor` with v2.**」`2.1.0` 还加了「warning when keyExtractor is not defined with maintainVisibleContentPosition」。✅ 本仓 9 个渲染点里 **8 个已有 `keyExtractor`**，缺的是 `PreferencesScreen.tsx:47`？—— 复核：它有（`:49` `keyExtractor={(option) => option.lang}`）。⇒ **9/9 全有**，不构成成本。

**B. `FlatList` → Legend List**

Legend List 自称 drop-in（对 `FlatList` **和** `FlashList`）。实测其 `react-native.d.ts` 的类型面：

| 项 | 事实 |
|---|---|
| 支持的 `FlatList` prop | `ListEmptyComponent` · `ListHeaderComponent` · `ListFooterComponent` · `ItemSeparatorComponent` · `keyExtractor` · `onEndReached` · `numColumns` · `onViewableItemsChanged` · `initialScrollIndex` · `extraData` · `columnWrapperStyle` 均在 |
| ScrollView props | 经 `BaseScrollViewProps<ScrollViewProps> = Omit<ScrollViewProps, "contentOffset" \| "maintainVisibleContentPosition" \| "stickyHeaderIndices" \| "removeClippedSubviews" \| "children" \| "onScroll">` 透传 ⇒ `contentContainerStyle` / `keyboardShouldPersistTaps` / `onLayout` / `onContentSizeChange` 可用；🔴 **`removeClippedSubviews` 与 `stickyHeaderIndices` 被 Omit 掉**（本仓两者都没用，不命中） |
| `onScroll` | 被 Omit 后由库自己重新声明（`:374` 与根导出 `:770`），签名仍是 `(event: NativeSyntheticEvent<NativeScrollEvent>) => void` ⇒ `useMarketListScroll` 可用 |
| `estimatedItemSize` | 🔴 **仍在，且是它的推荐用法**（`:187`，JSDoc：「Estimated size of each item in pixels, **a hint for the first render**. After some items are rendered, the average size of rendered items will be used instead.」）——与 FlashList v2 把它废掉的方向**相反** |
| ref 方法 | `scrollToIndex` / `scrollToItem` / `scrollToOffset` / `scrollToEnd` 均在，但**全部返回 `Promise<void>`**（`FlatList` 返回 `void`）。`scrollToOffset({ offset, animated })` 参数同形 ⇒ `useMarketListScroll.ts:24` 的调用点可用（返回值当前被丢弃），**ref 类型要从 `FlatList<Item>` 改成 `LegendListRef`** |
| 本仓不需要但要知道的新概念 | `recycleItems` · `maintainScrollAtEnd` · `alignItemsAtEnd` · `anchoredEndSpace` · `adaptiveRender` · `stickyHeaderConfig` · `useSyncLayout` / `useAdaptiveRender` / `useViewability` 等 8 个自有 hook |
| 🟠 路线图缺口 | README「Upcoming Roadmap」逐字列着**尚未实现**：`Column spans` · `overrideItemLayout` · `Sticky headers` · `Masonry layout` · `getItemType` · `React DOM implementation`。⚠️ 但 `react-native.d.ts` 里 `getItemType` 与 `stickyHeaderConfig` **都已存在** ⇒ **README 的 roadmap 已过期，与类型面不一致**；以类型面为准 |

### 7.2 🔴 本仓专属成本：NativeWind 的 `contentContainerClassName` 必须自己接回来

`react-native-css-interop@0.2.6` 的 `dist/runtime/components.js` 逐行实测：

```js
cssInterop(ScrollView, { className: "style", contentContainerClassName: "contentContainerStyle" });   // :20-23
remapProps(FlatList, { className: "style", ListFooterComponentClassName: ..., ListHeaderComponentClassName: ...,
                       columnWrapperClassName: ..., contentContainerClassName: "contentContainerStyle" }); // :27-33
remapProps(KeyboardAvoidingView, {...});   // :38-41
remapProps(VirtualizedList, {...});        // :42-47
try { cssInterop(require("react-native-safe-area-context").SafeAreaView, { className: "style" }); } catch {}  // :48-54
```

⇒ **注册表里只有 RN 自带组件 + `SafeAreaView`**。FlashList / LegendList 都不在其中。

**失败模式**：`contentContainerClassName="pb-6"` 传给一个没注册 remap 的组件 = 一个无人认领的 prop，被原样透传到底层 `ScrollView` 后**被忽略**。不报错、不 warning、tsc 可能都不红（取决于 props 类型是否允许额外键）。**§2.2 的 6 个渲染点的底部留白会静默消失。**

**修法**（NativeWind 官方 `remapProps` API 存在且正是为此设计：「simplify working with third-party components with multiple 'style' props」）：在 `src/ui/` 或 `src/platform/` 里注册一次，例如

```ts
remapProps(FlashList, { className: "style", contentContainerClassName: "contentContainerStyle",
                        ListHeaderComponentClassName: "ListHeaderComponentStyle",
                        ListFooterComponentClassName: "ListFooterComponentStyle" });
```
⚠️ **本票未验证这个 remap 在两个候选上是否真的生效**（`remapProps` 依赖组件把未知 props 透传到内部 ScrollView，FlashList v2 的 `contentContainerStyle` 是自己消费的）⇒ **未确认**，实现票必须实测。

### 7.3 需要改的文件数（按「全换」上界估）

| 类别 | 文件数 | 明细 |
|---|---|---|
| 列表渲染点 | **8** | §2.1 表 A 的 8 个文件（9 个渲染点） |
| ref 类型 | **1** | `screens/markets/useMarketListScroll.ts` |
| sheet 换门 | **2** | `ui/sheetHost.tsx`（+ `ui/index.ts` 的导出行）· `platform/market-picker/MarketPickerSheet.tsx` |
| NativeWind remap 注册 | **1 新建 + 1 挂载点** | §7.2 |
| 显式 `key` 清理（FlashList 路径） | **1** | `screens/chart/kline/IndicatorsSheet.tsx:101` |
| 依赖登记 | **1** | `apps/mobile/package.json`（+ 脱钉时的 `expo.install.exclude`） |
| **测试** | **≤13** | §2.5 的 13 个文件；其中 `MarketsLifecycle.integration.test.tsx:170,328` 按 `node.type === "FlatList"` 断言，必改 |

⇒ **全换上界 ≈ 生产 13 文件 + 测试 13 文件**。若只换 §2.1-C 归类为「长」的 4 处（VaultTab / PerpMarketsTab / SpotMarketsTab / MarketPickerSheet），则 ≈ 生产 4 + `useMarketListScroll` + sheet 门 2 + remap 1 ≈ **8 文件**，测试 ≈ **6 文件**。

### 7.4 测试影响（含 ADR-0116 的约束）

- **单测/集成测（vitest）**：本仓的 mock 形态是 `vi.mock("react-native", () => ({ ..., FlatList: <假件> }))`。换库后 `FlatList` 不再是被 mock 的目标，得改成 `vi.mock("@shopify/flash-list", ...)` / `vi.mock("@legendapp/list/react-native", ...)`。⚠️ **不能用官方 mock 抄近路**：FlashList 只提供 `jestSetup.js`（内容是 `jest.mock(".../measureLayout", ...)`，**jest 专用**，本仓是 vitest）；Legend List 未提供任何 mock 文件（`npm pack` 解包 29 个文件里无 mock/jest 相关）。
- **官方测试指引的一条重要前提**：FlashList 的 testing 文档写「**By default `FlashList` will mount all items in the test environment.** You can use the following mock to setup measurements to prevent everything from mounting.」⇒ 若不 mock，测试里会全量挂载 —— 对本仓的 `MarketsLifecycle.integration.test.tsx`（断言 WS 订阅生命周期）这不是中性变化。
- **E2E / 回归**：🔒 ADR-0116 已冻结 Maestro（「存量可跑、**不再新增任何 flow**」，`apps/mobile/AGENTS.md:75`）⇒ **不得为本次迁移新增 Maestro flow**；要重复执行走 agent-device 的 `.ad`。UI 验证走 `verify-mobile` skill（iOS simulator + agent-device 读真实 a11y 树）。
- ⚠️ **a11y 树形状可能变**：`verify-mobile` / agent-device 的断言依赖 a11y 树。两个候选的 cell 容器与 `FlatList` 的 `CellRendererComponent` 层级不同（FlashList v2 已移除 `CellContainer` 导出，改用 `View`）⇒ **现有 agent-device 用例是否仍能命中同样的节点，未实测**。

### 7.5 判据⑤「可退出」的替换成本

| 方向 | 成本 |
|---|---|
| 进（`FlatList` → 候选） | §7.3 的文件数 + §7.2 的 remap + §6.1 的 recycling 复核 |
| 退（候选 → `FlatList`） | **对称且更便宜**：组件名改回、ref 类型改回、删 remap 注册、删依赖。因为本仓**没有用到任何候选独有的能力**（无 masonry / 无 sticky headers / 无 inverted / 无 `maintainVisibleContentPosition` 定制 / 无 `getItemType`），退出不需要重写业务逻辑 |
| 退出的隐性成本 | 若迁移过程中为适配 recycling 改写了 item 内部状态（`Coin` 的 shared value 重置等），那部分改写**退回时不必撤销**（对 `FlatList` 无害）⇒ 沉没成本很小 |

⇒ 判据⑤ 两个候选**都过**，且成本量级相同。真正不对称的是判据⑥（§3.1）与判据④ 的方向（§3.2 / §3.3）。

---

## 8. 未验证 / 待实测

**性能类（本票零运行时实测，按 SIGLA-606 证据标准一律标待实测）**

1. ✅ ~~三个场景的 before/after 帧率 / hitch——全部未实测~~ **已由 SIGLA-661 实测，见 §4.5**。⚠️ 补齐的是 **iOS simulator 上的滚动逐帧健康度**；**交互延迟（原生触摸 → 首次可见像素）仍未测**——本轮量的是滚动窗口的帧间隔分布，没有走 README 的录像 + `calibrate.py` + `visible-response.py` 那条 ROI 链路。真机 / Android / native Release 口径同样仍未测（§4.5.1 偏差 1、2）。
2. 🔴 **包体积的 export 口径增量——未实测**。§4.1 给的是孤岛 Hermes 编译，**不是** `expo export` 增量，不得当作「装上去会多 95 KB」的承诺。补法：装包 + 改一个渲染点 + `EXPO_ATLAS=1 npx expo export --platform ios --platform android` 跑 before/after。
3. 🔴 **Android 侧一切运行时数字——本轮结构性留白**（SIGLA-609 §4.4 大佬裁定）。复核触发条件沿用那三条：拿到任一 Android 真机（尤其 Android 7–9 档）· 上架 Play 前 · 任何需要「低端 Android 兑现」作论据的票。
4. 🔄 ~~**`PredictionCardList` 的实际卡片数——未实测**~~ **已由 SIGLA-610 裁决会话（2026-09-12）从上游契约收口**：Gamma 的 `limit` 是**硬顶 100**（`fetchTrendingSurface.ts:43` `TRENDING_LIMIT = 100`；`fetchEventsByKeyset.ts:14` 注释「单页 Gamma 上限（硬顶，`limit=500` 仍回 100）」），且 mobile 侧零分页 ⇒ **~100 量级，不是无界流**。⚠️ 这是**契约上界**不是运行时实测值；「可变高 item 在候选库下的实际表现」仍未测（ADR-0124「仍未实测」第 6 条）。
5. **`IndicatorsSheet` 的 study catalog 规模——未实测**（由 TradingView runtime 运行时供给）。
6. **`MarketPickerSheet` 各 tab 的行数——未逐档实测**（只知同源于 perps multiverse 518 + spot 326）。

**兼容性类**

7. ✅ ~~两个候选在本仓基线上的实际运行结果——未实装、未跑~~ **已由 SIGLA-661 实装并跑通**（§4.5）：`flash-list@2.0.2` / `@2.3.2` / `legend-list@3.3.11` 三者都在本仓基线（Expo SDK 57 / RN 0.86.3 / React 19.2.3 / New Arch / React Compiler / NativeWind 4.2.5）上正常渲染与滚动，四个变体各 9 轮采集零崩溃。⚠️ 覆盖面仅限本票的三个渲染点（Vault / PerpMarkets / Preferences，外加被 ref 类型连带的 SpotMarkets），**sheet 内列表（`MarketPickerSheet` / `IndicatorsSheet`）与可变高卡片流（`PredictionCardList`）未实装**，第 11、13 条不受本轮影响。
8. ✅ ~~`remapProps(FlashList | LegendList, …)` 是否真能生效——未验证~~ **已由 SIGLA-661 实测，见 §4.5.5**：`remapProps` 在 **flash-list 两个版本上生效**、在 **legend-list 上完全不生效**（`pb-6` 静默丢失，内容高度停在裸高）；`cssInterop` 三者都生效。§7.2 的担忧**对一半**，且给出了可行接法。⚠️ legend-list 失效的**具体失败步骤未逐步隔离**（只定位到转发形态差异）。
9. 🔴 **`Coin` 的 shared value 在 recycling 下的实际表现——未实测**（§6.1）。机理由 FlashList 官方文档明确，但本仓的具体症状（不淡入 / 闪跳 / 无感）未见。
10. **`maintainVisibleContentPosition` 默认开启对 `PerpMarketsTab` / `SpotMarketsTab` 排序重排的影响——未实测**（§7.1-A 的 known-issue 第 3 条）。
11. **`useBottomSheetScrollableCreator` + 候选库在本仓 sheet 里的实际手势联动——未实测**。官方 API 存在且点名支持（§5.2），但 gorhom 的 scroll gesture 接管与候选库的滚动模型是否在 `snapPoints` 固定的长列表 sheet 上完好，需要真机/模拟器验。
12. **`useBottomSheetScrollableCreator` 从哪个 `5.x` patch 引入——未确认**（只知本仓装的 `5.2.14` 已有；上游相关动作在 2025-08）。
13. **Legend List 的 `renderScrollComponent` 精确签名——未确认**（类型面显示它在根导出里被 Omit 后重新收口，未逐字核对）。
14. **flash-list 的 3 条 `bottom-sheet` open issue（#1864 / #1939 / #2299）与 3 条 `reanimated` 命中（#2086 / #1934 / #1864）正文与本仓形态的实际相关性——未逐条核实**。
15. **RN 0.86 是否仍支持旧架构——未确认**。RN 官方架构页只声明「With 0.76, The New Architecture is enabled by default」，未找到「移除旧架构」的版本声明。本仓 `newArchEnabled: true` 使这条对 610 不构成阻塞。
16. **Reanimated 4 bundleMode 与两个候选的交互——未核**（§6.4）。两库主入口都不引 reanimated，交互面理论上为空。
17. 🟡 **换库后 a11y 树形状变化对 agent-device / `verify-mobile` 现有用例的影响——部分实测**。SIGLA-661 的三个滚动脚本刻意只用**与实现无关**的定位（业务组件自带的 `id="market-row-BTC"`、列表外的文本、以及坐标滑动），四个变体逐字复用同一份脚本全部跑通 ⇒ 这类定位跨实现稳定。🔴 **但依赖 `role="cell"` 之类由列表容器决定的节点类型的用例未验证**，存量 `.ad` 未逐条复跑。

**本仓代码面（本票发现、与选型正交，报告不改）**

18. 🟠 **`platform/market-picker/MarketPickerSheet.tsx:7` 直接 import `@gorhom/bottom-sheet`**，违反 ADR-0063 与 `apps/mobile/AGENTS.md:35` 的「gorhom import 只准在 `sheetHost.tsx`」。既存事实，与本票正交。
19. 🔴 **`VaultTab` 渲染 9,465 行且不滤已关闭的 6,353 个 vault**（§4.3）。这是产品行为问题，不是虚拟化问题——**先滤掉 closed 可能比换库更省**。⚠️ 是否该滤是产品决策，不在本票射程，**交大佬定**。
20. **持仓/订单（`.map()`）与历史（`ScrollView`）仍不是列表**（§2.4，SIGLA-609 §5.3 已记）。「要不要先变成列表」是独立问题，答案不依赖本票选型。
21. **`apps/mobile` 全域零分页**（零 `onEndReached` / `fetchNextPage` / `useInfiniteQuery`），而 `contexts/prediction` 已有 3 处 `useInfiniteQuery`（`useEventTrades` / `useComments` / `usePredictionActivity`）供 web 壳消费。⇒ mobile 侧要不要接这些无界数据源，是另一张票的输入。

**判据面**

22. **判据⑤ 的替换成本只给了文件数量级（§7.3），没有做实际迁移演练**，成本数字未验证。
23. 🔄 ~~**若最终不引，需要的「复核触发条件」本票未拟**~~ **裁决已出（2026-09-12，[ADR-0124](../../adr/0124-mobile-list-layer-flashlist-v2-as-single-virtualization-primitive.md)：引 `@shopify/flash-list@^2.3.2`，全量替换，上 ESLint 闸）**，成文的 6 条复核触发条件见该 ADR §Consequences，以它为准。本票原列的可观测量保留在此备查：`@shopify/flash-list` 恢复产品提交节奏或 Expo 把 pin 抬到 2.2+ · `@legendapp/list` 进入 Expo 矩阵 · `VaultTab` 改为服务端/客户端过滤后行数量级下降 · `PredictionCardList` 实测卡片数超过某阈值 · mobile 侧开始接分页（届时 `onStartReached` / `maintainVisibleContentPosition` 这类 v2 新能力才变成正收益）· Android 真机到位使 §4.2 的实测可跑。

---

## 9. 参考链接

### Expo 官方

- **F1** `@shopify/flash-list` 的 Expo SDK 文档页（`npx expo install @shopify/flash-list`；平台行 Android · iOS · tvOS · Web · Included in Expo Go；「A React Native component that provides a fast and performant way to render lists」）—— <https://docs.expo.dev/versions/latest/sdk/flash-list/> · <https://docs.expo.dev/versions/v57.0.0/sdk/flash-list/>
- **F2** SDK 57 矩阵（本机实测 `node_modules/expo/bundledNativeModules.json`，expo `57.0.21`，123 条）：`@shopify/flash-list = "2.0.2"`（第 122 行）· `@legendapp/list` **NOT LISTED**（全文件搜 `legend` 零命中）· 另录 `react-native-reanimated = 4.5.1` / `react-native-worklets = 0.10.1` / `react-native-gesture-handler = ~2.32.0` / `react-native-screens = ~4.26.0` / `expo-image = ~57.0.4`；`@gorhom/bottom-sheet` 与 `nativewind` 亦 NOT LISTED。线上同一份：<https://github.com/expo/expo/blob/sdk-57/packages/expo/bundledNativeModules.json>
- **F3** 包体积分析与 Expo Atlas（`EXPO_ATLAS=true`；`.expo/atlas.jsonl` 按机密源码对待）—— <https://docs.expo.dev/guides/analyzing-bundles/>
- **F4** React Compiler 只编译应用代码：「the React Compiler will only run on application code (no node modules), and only when bundling for the client」—— <https://docs.expo.dev/guides/react-compiler/>
- **F5** ⚠️ Expo 博客《What is the best React Native list component?》（**2024-11-07**，比较 ScrollView / FlatList / SectionList / FlashList，结论「this is the list component React Native developers should use in 95% of the apps」）。**发表于 FlashList v2 与 Legend List 1.0 之前，全文未提 Legend List** ⇒ 本票只作线索，不作依据 —— <https://expo.dev/blog/what-is-the-best-react-native-list-component>

### React Native 官方

- **F6** `FlatList`：「A performant interface for rendering basic, flat lists, supporting the most handy features」—— <https://reactnative.dev/docs/flatlist>
- **F7** Performance（Perf Monitor / systrace；「务必在 release build 测性能」）—— <https://reactnative.dev/docs/performance>
- **F8** New Architecture landing：「**With 0.76, The New Architecture is enabled by default in all the React Native projects.**」；**未找到「移除旧架构」的版本声明** —— <https://reactnative.dev/architecture/landing-page>

### 库官方 —— `@shopify/flash-list`

- **F9** 首页 / 安装：「Fast & performant React Native list. No more blank cells.」「**Swap from FlatList in seconds. Get instant performance. Build for RN's new architecture.**」「✅ You can use this library with Development Builds. **No config plugin is required.**」；「If you're running on **old architecture** … use … Version 1.x documentation」 —— <https://shopify.github.io/flash-list/docs/> （源：`documentation/docs/index.mdx`）
- **F10** 迁移指南（「**New architecture is required** - v2 only works on top of React Native's new architecture」+ 移除 prop 清单 + ref 类型 `FlashList`→`FlashListRef` + `CellContainer`→`View`）—— <https://shopify.github.io/flash-list/docs/v2-migration> （源：`documentation/docs/v2-migration.md`）
- **F11** What's new in v2（新增 `masonry` / `onStartReached` / `maintainVisibleContentPosition`（默认开）/ `onCommitLayoutEffect` / `maxItemsInRecyclePool`；新 hook `useLayoutState` / `useRecyclingState` / `useMappingHelper` / `useFlashListContext`；Deprecated 段逐条列出 `estimatedItemSize` 等）—— <https://shopify.github.io/flash-list/docs/v2-changes> （源：`documentation/docs/v2-changes.md`）
- **F12** Usage（「Important things to know」9 条，含「remove explicit `key` props」「**Memoizing props passed to FlashList is more important in v2**」「`keyExtractor` … **We highly recommend**」；完整 props 表；FlashList methods 含 `scrollToOffset({offset, animated})` / `prepareForLayoutAnimationRender()`；「**Unsupported `FlatList` props**」段列 `columnWrapperStyle` / `debug` / `listKey` / `getItemLayout` / `windowSize` 等）—— <https://shopify.github.io/flash-list/docs/usage> （源：`documentation/docs/fundamentals/usage.md`，1014 行）
- **F13** Known issues（第 3 条：「**Data re-ordering can cause items to move.** This is because `maintainVisibleContentPosition` is enabled by default…`{{disabled:true}}`」）—— <https://shopify.github.io/flash-list/docs/known-issues> （源：`documentation/docs/known-issues.md`）
- **F14** Reanimated guide（「**since views get recycled, a value can transfer to an unrelated component.** You will need to reset such values when a view is recycled」；layout animation 要先调 `prepareLayoutAnimationRender()`）—— <https://shopify.github.io/flash-list/docs/reanimated> （源：`documentation/docs/guides/reanimated.md`）
- **F15** Testing guide（「**By default `FlashList` will mount all items in the test environment.**」；给的是 `require("@shopify/flash-list/jestSetup")`，**jest 专用**）—— <https://shopify.github.io/flash-list/docs/testing> （源：`documentation/docs/guides/testing.md`）
- **F16** GitHub releases（`v2.0.0` 2025-07-31「Removed v1 code and **dropped old architecture support**」· `v2.0.3` 「Fix Jest mock returning undefined in v2.0.0」· `v2.1.0` 「Remove `disableRecycling` documentation **to deter developers from using internal prop**」+「Add warning when keyExtractor is not defined with maintainVisibleContentPosition」· `v2.2.1` 「Fix sticky header list disappearing when currentStickyIndex -1 **on RN 0.83**」· `v2.2.3` 「Remove x,y from measureParentSize — **fixes Fabric sticky header offset**」· `v2.3.0` 「feat(scroll): add inverted prop」· `v2.3.2` 「fix(recycling): **disable removeClippedSubviews to prevent Android crash**」）—— <https://github.com/Shopify/flash-list/releases>

### 库官方 —— `@legendapp/list`（Legend List）

- **F17** README（「written purely in Typescript with **no native dependencies**」「**Drop-in Replacement:** API compatibility with `FlatList` and `FlashList`」「**100% JS:** No native module linking required」；`recycleItems` 的 `false` **是默认值**：「`false` (default): Creates new item components every time. Less performant but safer if items have complex internal state.」；「Upcoming Roadmap」列 `Sticky headers` / `getItemType` / `Masonry` 等仍未实现——**与类型面不一致，已过期**）—— <https://github.com/LegendApp/legend-list#readme>
- **F18** 官方文档站 —— <https://www.legendapp.com/open-source/list/> ⚠️ **JS 渲染页，本轮 WebFetch 取不到正文**（与 animation-layer FINDINGS 对 `legendapp.com/open-source/motion` 的遭遇同型）。本票对它的全部陈述来自 GitHub README + `npm pack` 解包产物（`package.json` / `react-native.d.ts` / `react-native.mjs` / `reanimated.mjs` / `CHANGELOG.md`）+ npm metadata + GitHub API，**没有一条来自官方文档站正文**。

### 库官方 —— `@gorhom/bottom-sheet`

- **F19** `useBottomSheetScrollableCreator` 官方文档（「creates a scrollable component for third-party libraries like **`LegendList` or `FlashList`**」+ `renderScrollComponent` 示例用 `@legendapp/list`）—— <https://gorhom.dev/react-native-bottom-sheet/hooks#usebottomsheetscrollablecreator> （源：`website/docs/hooks.md:91-111`）
- **F20** `BottomSheetFlashList` 官方文档（warning 框：「The `BottomSheetFlashList` has been **deprecated** in favor of a simpler approach using `useBottomSheetScrollableCreator`」）—— <https://gorhom.dev/react-native-bottom-sheet/components/bottomsheetflashlist> （源：`website/docs/components/bottomsheetflashlist.md:11-15`）
- **F21** issue #2580「[Bug]: `useBottomSheetScrollableCreator` is not a function on Jest mock」（closed，2025-12-03；报告者场景正是 `@legendapp/list` + `@gorhom/bottom-sheet`）—— <https://github.com/gorhom/react-native-bottom-sheet/issues/2580>；issue #2414「Add BottomSheetLegendList」（2025-08-14 开 / 2025-08-17 关）—— <https://github.com/gorhom/react-native-bottom-sheet/issues/2414>

### NativeWind 官方

- **F22** `remapProps`（「simplify working with third-party components with multiple 'style' props」；文档**未给 FlashList / 列表组件的示例**）—— <https://www.nativewind.dev/docs/api/remap-props>

### npm / GitHub 指标（2026-09-11 实测）

- **F23** `npm view @shopify/flash-list`：latest **`2.3.2`**（`2026-06-10T06:06:04.569Z`）· `time.modified` 同日 · `time["2.0.2"] = 2025-08-05T18:46:47.816Z` · `time["2.0.0"] = 2025-07-31T20:47:30.437Z` · 79 个版本 · `license MIT` · `peerDependencies {"@babel/runtime":"*","react":"*","react-native":"*"}` · **`dependencies` 字段不存在**（`2.0.2` 曾有 `{"tslib":"2.8.1"}`）· `dist.unpackedSize = 849050` / `fileCount = 300`（`2.0.2` = `1144749` / `350`）· maintainers 6 人全为 `@shopify.com` · 周下载 **1,451,803**（2026-09-04→09-10）
- **F24** `GET api.github.com/repos/Shopify/flash-list`：`archived=false` · `pushed_at = 2026-09-07T08:04:46Z` · `open_issues_count = 199`（Search API 拆分：**issues 71 + PRs 128**）· stars **7,223** · `license MIT`。commits since `2025-09-11` ≥ 73；since `2026-06-11` = **5，全部 CI chore**；最后一条产品提交 `2026-06-09 feat(sticky-headers): configure sticky header zIndex (#2311)`
- **F25** flash-list 相关 open issue（标题原文）：#2292「fix(android): use `unstable_getBoundingClientRect` for synchronous layout measurement on New Arch」(2026-05-22) · #2399「v2: Android view flattening removes ViewHolderCollection's container, breaking row position」(2026-07-24) · #2086「FlashList Android crash with Fabric + Edge-to-Edge during rapid data reordering」(2026-02-03) · #1939「Touch events not working in FlashList v2」(2025-10-07) · #2299「FlashList v2 (Android): tap-to-edit focuses the wrong row's TextInput」(2026-05-27) —— <https://github.com/Shopify/flash-list/issues>
- **F26** `npm view @legendapp/list`：dist-tags `{latest: "3.3.11", next: "2.1.0-next.1", beta: "3.0.0-beta.56"}` · `time["3.3.11"] = 2026-09-11T11:04:24.821Z`（**调研当日**）· `time.created = 2024-11-20` · **267 个版本 / 105 个 stable**（`1.0.0` 2025-04-23 · `2.0.0` 2025-09-04 · `3.0.0` 2026-05-28）· `license MIT` · `peerDependencies {"react":"*"}` · `peerDependenciesMeta {react-dom: {optional}, react-native: {optional}}` · `dependencies {"use-sync-external-store":"^1.5.0"}` · `dist.unpackedSize = 2301487` / `fileCount = 29` · maintainer `jmeistrich` **单人** · 周下载 **397,624** · `description`「Legend List is a **drop-in replacement for FlatList** with much better performance and supporting dynamically sized items.」
- **F27** `GET api.github.com/repos/LegendApp/legend-list`：`archived=false` · `pushed_at = 2026-09-11T11:04:30Z` · `open_issues_count = 86`（拆分：**issues 58 + PRs 28**）· stars **3,356** · `license MIT`。commits since `2026-06-11` >100（单页上限截断）。最近 5 条提交全在 2026-09-09~11（`fix: retry unaligned scroll-to-end requests on Android` 等）
- **F28** legend-list 相关 issue（标题原文）：#489「Sticky headers jitter with AnimatedLegendList — reanimated pin can't stay frame-locked with the scroll (web and iOS New Arch)」(2026-07-06, open) · #469「LayoutView is not an animated component when using reanimated LegendList」(2026-06-11, open) · #440「entering/exiting and `skipEnteringExitingAnimations` missing in AnimatedLegendList」(2026-05-11, open) · #487「itemLayoutAnimation doesn't trigger when appending item to end of list」(2026-07-04, open) · #493「Inverted (scaleY) list: appended self-sizing items paint one frame at estimated positions before the measure lands (visible flash, new-arch iOS)」(2026-07-09, open) · #516「Android Fabric may drop the v2 initialScrollIndex native offset after mount」(2026-08-07, closed) · #306「Issue when using sticky headers and bottomsheet」(2025-09-07, closed) · #69「Ability to pass scroll component implementation」(2025-01-16, closed) —— <https://github.com/LegendApp/legend-list/issues>

### 包内源码实测（`npm pack` 解包，2026-09-11）

- **F29** `@shopify/flash-list@2.3.2`：无 `.podspec` / `ios/` / `android/` / `codegenConfig`；`files = ["dist","src","jestSetup.js","!__tests__"]`；`src/native/` 只有 `PlatformHelper.{ts,ios.ts,android.ts,web.ts}` + `versionCheck.ts`。`src/index.ts` 末尾 `if (!isNewArch()) { throw new Error(ErrorMessages.flashListV2OnlySupportsNewArchitecture); }`；`src/errors/ErrorMessages.ts` 的该键值逐字为 `"FlashList v2 is only supported on new architecture"`；`src/isNewArch.ts` 判据 = `global.nativeFabricUIManager || global.__turboModuleProxy || Platform.OS === "web"`。`versionCheck.ts` 的 `isRN083OrAbove()` **唯一消费者**是 `src/recyclerview/components/StickyHeaders.tsx:241`。`src/AnimatedFlashList.tsx` 用 **RN 内置** `Animated.createAnimatedComponent`。`grep -rn "reanimated" src` = **0**。`jestSetup.js` 内容是 `jest.mock(".../measureLayout", ...)`（jest 专用）
- **F30** `@legendapp/list@3.3.11`：无原生目录；29 个文件的单 bundle 形态；`exports` 七个子路径（`./react-native` / `./react` / `./reanimated` / `./keyboard` / `./keyboard-legacy` / `./section-list` / `./animated`）。`react-native.mjs` 里 `var IsNewArchitecture = f !== void 0 && f != null`（`f` = `global.nativeFabricUIManager`）+ 10+ 处运行时分支（含 `IsNewArchitecture ? PositionViewState : PositionViewAnimated`）；仓库根有 `example-oldarch/`。全部 `.mjs` 的外部 import 汇总 = `react` / `react-native` / `react-dom` / `react-native-reanimated` / `react-native-keyboard-controller` / `use-sync-external-store/shim` / 自身子路径 —— **后两个第三方包均未在 `peerDependencies` 声明**。`react-native.d.ts`：`BaseScrollViewProps = Omit<ScrollViewProps, "contentOffset"|"maintainVisibleContentPosition"|"stickyHeaderIndices"|"removeClippedSubviews"|"children"|"onScroll">`（:127）· `estimatedItemSize?: number`（:187，JSDoc「a hint for the first render」）· `recycleItems?: boolean`（:412）· ref 的 `scrollToIndex/Item/Offset/End` **全返回 `Promise<void>`**（:643,657,669,634）
- **F31** `@gorhom/bottom-sheet@5.2.14`（本仓 `node_modules`）：`src/index.ts` 同时导出 `BottomSheetFlashList` 与 `useBottomSheetScrollableCreator` 与 `createBottomSheetScrollableComponent`；`src/components/bottomSheetScrollable/BottomSheetFlashList.tsx` 用 `try { require('@shopify/flash-list') } catch {}` 可选引入 + 运行时 `console.warn('BottomSheetFlashList is deprecated…')`，且其本地 `FlashListProps` 仍带 **v1 的 `estimatedItemSize`**；`src/hooks/useBottomSheetScrollableCreator.tsx` 把 props 转交 `BottomSheetScrollView` 并丢掉 `data`。`mock.js` 中 `grep -c useBottomSheetScrollableCreator` = **0**。`peerDependencies` 含 `react-native-reanimated: ">=3.16.0 || >=4.0.0-"` / `react-native-gesture-handler: ">=2.16.1"`；`dependencies` 只有 `@gorhom/portal@1.0.14` + `invariant@^2.2.4`
- **F32** `react-native-css-interop@0.2.6`（本仓 `node_modules`）`dist/runtime/components.js`：`cssInterop(ScrollView, {className, contentContainerClassName})` :20-23 · `remapProps(FlatList, {className, ListFooterComponentClassName, ListHeaderComponentClassName, columnWrapperClassName, contentContainerClassName})` :27-33 · `remapProps(KeyboardAvoidingView, …)` :38-41 · `remapProps(VirtualizedList, …)` :42-47 · `cssInterop(SafeAreaView, …)` :48-54。**无 FlashList / LegendList 注册**

### SIGLA-661 运行时实测（2026-09-12，spike 分支 `spike/sigla-661-list-virtualization-ab`，每轮工作区干净）

- 采集入口 `tooling/mobile-performance/list-virtualization.mjs` · 汇总入口 `tooling/mobile-performance/list-virtualization-evidence.mjs`
- 滚动脚本 `tooling/mobile-performance/list-scroll-{vault,perp-markets,preferences}.ad`
- 探针 `tooling/mobile-performance/TouchProbe.m` + 分析器 `tooling/mobile-performance/analyze-frame-hitches.mjs`
- remap 探针 `apps/mobile/src/screens/dev/ListRemapProbe.tsx`（spike 分支）
- 变体 commit：`flatlist` `7a661e526` · `flash-list@2.0.2` `e088a2b6a` · `flash-list@2.3.2` `f85688be8` · `legend-list@3.3.11` `726561a18`
- 原始 artifact（逐帧 ndjson / 截图 / 逐轮 manifest / 源码归档 / `report.json`）留 Git 外证据目录 `~/sigla-evidence/SIGLA-661/`，其 `README.md` 记复现步骤
- Apple 口径参考：[Improving app responsiveness](https://developer.apple.com/documentation/xcode/improving-app-responsiveness)（hitch 应在真机上测，simulator 只作辅助）

### 本仓实测（2026-09-11，commit `ddd049919`，工作区干净）

- **F33** 非测试代码的 `FlatList` 面：**9 个 JSX 渲染点 / 8 文件** + 1 处 ref 类型 + 2 处 re-export（§2.1）。`SectionList` / `VirtualizedList` / `FlashList` / `LegendList` 在 `apps/mobile/src` = **0**；`apps/web` / `contexts` / `packages` / `tooling` 的 `FlatList` = **0**
- **F34** `contentContainerClassName` 挂在 `FlatList` 上的渲染点 = **6**（§2.2）；`ListHeaderComponentClassName` / `ListFooterComponentClassName` / `columnWrapperClassName` = **0**
- **F35** `apps/mobile/src` 全域 `onEndReached` / `fetchNextPage` / `useInfiniteQuery` / `hasNextPage` = **0**；`contexts/prediction` 有 3 处 `useInfiniteQuery`（`useEventTrades.ts:231` / `useComments.ts:143` / `usePredictionActivity.ts`），mobile 壳未消费
- **F36** 数据量级（HL 生产 endpoint 现查）：perp 主 DEX **234**（delisted 56）· perp multiverse **518**（11 个 dex）· spot **326** · outcome questions **19** / outcomes **159** · validators **35** · **vaults 9,472 → 入列表 9,465，其中 closed 6,353** · locales **17** · 历史表上限 **30** · 订单簿两侧 ≤ **20**
- **F37** 包体积孤岛实测（esbuild `0.28.1` + `node_modules/hermes-compiler/hermesc/osx-bin/hermesc -emit-binary -O`）：flash-list `2.3.2` = 60,106 B min / **95,107 B hbc**（as-used）· 65,612 / **108,692**（全导出）；legend-list `3.3.11` = 126,695 / **188,727**（as-used）· 129,766 / **195,639**（全导出）。对照 SIGLA-609 Android Hermes 基线 `20,176,183 B`
- **F38** `apps/mobile/ios/Podfile.properties.json:4` = `"newArchEnabled": "true"`；⚠️ `apps/mobile/ios/` 被 `apps/mobile/.gitignore:4` 忽略（本地 prebuild 产物）。`apps/mobile/app.json:55` `"reactCompiler": true`
- **F39** `apps/mobile/package.json` 的 `expo.install.exclude` 当前只有 `["typescript"]`
- **F40** 测试侧：`FlatList` 在 `*.test.tsx` 的命中文件 **13 个**（§2.5）；典型 mock 形态见 `screens/markets/MarketsScreen.integration.test.tsx:39-55`；`MarketsLifecycle.integration.test.tsx:170,328` 按 `node.type === "FlatList"` 断言

### 本仓内部裁决（引用原文出处）

- **F41** SIGLA-620 判据⑥ 三态措辞（§3.1 逐字引用）—— Linear SIGLA-620 结论 comment，2026-09-11T07:42Z（经 [animation-layer-FINDINGS.md](./animation-layer-FINDINGS.md) §3.1 转引）
- **F42** SIGLA-609 的测量协议四条 + 三条阻塞 + 包体积基线 + 「609 点名的四屏里两屏不是虚拟化列表」—— [`perf-baseline-FINDINGS.md`](./perf-baseline-FINDINGS.md) §2 / §3 / §4.3 / §4.4 / §5
- **F43** ADR-0035 决策 3「行为原语按需、surgical 引入」—— `docs/adr/0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md`
- **F44** ADR-0063（bottom sheet 单一命令式 host；**gorhom import 只准在 `sheetHost.tsx`**）—— `docs/adr/0063-mobile-sheets-imperative-bottomsheetmodal-single-host.md` + `apps/mobile/AGENTS.md:35`
- **F45** ADR-0116（agent-device 为驱动；**Maestro 冻结：存量可跑、不再新增 flow**）—— `docs/adr/0116-agent-device-as-mobile-verification-driver.md` + 文末 2026-09-10 补记 + `apps/mobile/AGENTS.md:75`
- **F46** ADR-0121 决策 1（判据改写成「**它把什么带进这个仓**」）· 决策 2 三条判据（浮层用 sheet 表达不了 / a11y 成本高 / **不污染样式层**）· 「已认的成本」段的逐条认账写法 —— `docs/adr/0121-mobile-component-layer-rn-primitives-as-behavior-source-no-rnr-registry.md`
- **F47** ADR-0122（动画层维持裸 Reanimated 4 + 显式采纳 CSS animations；**禁 `ReduceMotion.Never`**；entering-exiting builder 必须模块级常量）—— `docs/adr/0122-mobile-animation-layer-bare-reanimated-4-with-css-animations-no-declarative-wrapper.md` + `apps/mobile/AGENTS.md:49`
- **F48** 动画层的仓内 Reanimated 面盘点（8 个生产文件，全不在列表面上）—— [`animation-layer-FINDINGS.md`](./animation-layer-FINDINGS.md) §2.1

### SIGLA-700 `maintainVisibleContentPosition` 逐面重测（2026-09-15，ADR-0130「屏常驻+断数据」落地后，承 ADR-0124 决策 6-4 的重测要求）

markets 从「失焦卸载」改成「常驻 + 断数据」后，列表从「每次进屏都是新列表」变成长期常驻 + 实时重排，ADR-0124 决策 6-4 明令这时不得照抄 SIGLA-663 那一轮的结论。iPhone 17 simulator + dev build 实测，**两面仍留默认值（不加 `disabled`）**：

- **F49** `PerpMarketsTab` 滚到中段静置 20s：视口首三行（POL / FET / PAXG）身份与顺序零漂移，价格原地更新（POL `0.097675` → `0.097777`）；连切「最新价格」列头两次（desc → asc）行序正确、滚动偏移守住（desc 首行 DASH `54.568` 而非 BTC ⇒ 不是被拽回顶）、无空洞 / 重叠 / 重复行。
- **F50** `SpotMarketsTab` 同法：静置 20s 视口首三行（WACKO / MAC / NAB）与首行价 `0.00000633` 逐字不动；连切列头两次（TSLAX… ⇄ WACKO…）行序正确、无重复行。
- **口径限制**：simulator 非真机，Android 未测。


## SIGLA-1687 收藏导入（2026-10-28）

基线 `fb2fc81276bad24e7f5c8939e6681e742aa1cd6e`，iPhone17 Pro Max模拟器（F6061DDC-A26C-4867-BEC9-D3C1558291CE，ios26.5），主仓testnet壳／Metro8081／真实testnet API。Favorites先仅ETH，Profile显式导入本机BTC后，API、筛选结果及传给FlashList的data均已BTC+ETH，实际画面仍仅ETH；点击Markets回顶即出现BTC。

原因是FlashList v2默认maintainVisibleContentPosition把旧ETH维持在顶部，新插入且排序在前的BTC处于屏外，符合[上游已知行为](https://shopify.github.io/flash-list/docs/known-issues/)。关闭Markets整屏ScreenRows（含搜索列表）的锚定，保留原有滚动偏移；SheetList及聊天列表不改。该结论更新此前PerpMarketsTab／SpotMarketsTab默认策略在现行统一Markets整屏上的适用范围。

实测命令 `node .scratch/sigla-1687-1708/repro-import-ui.mjs`：已登录随机未入金钱包，移除BTC→Profile显式导入→返回Favorites→等待4秒→原生截图OCR断言BTC与ETH均可见。修改前连续失败（missing BTC），修改后连续两次通过。此问题依赖真实原生列表滚动锚定，Vitest替代列表不覆盖；不新增只断言props的镜像测试。操作记录、红绿日志和截图在主仓`.scratch/sigla-1687-1708/`。

本轮只验证收藏前置插入与返回可见性；未重新覆盖所有perp／spot排序滚动组合，历史SIGLA-700数据继续作为历史记录。Android、真机与native Release未测。
