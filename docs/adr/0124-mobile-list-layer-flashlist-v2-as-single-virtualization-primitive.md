---
status: accepted
date: 2026-09-12
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 移动端列表层：FlashList v2 作为唯一虚拟化原语，裸 `FlatList` 归零并上 ESLint 闸

## Status

> ⚠️ 决策 4 的 `SheetList` 内部实现（gorhom `useBottomSheetScrollableCreator`）随 [ADR-0175](./0175-mobile-sheets-native-true-sheet-single-host.md) 换为原生 TrueSheet `scrollable`；「sheet 内列表单门」形态与对外 props 不变。
>
> ⚠️ **ADR-0176 订正**（2026-10-16）：上条已被 [ADR-0176](./0176-mobile-sheets-back-to-gorhom-with-public-config-fixes.md) 撤回——底座回到 gorhom，`SheetList` 内部实现恢复为 gorhom `useBottomSheetScrollableCreator` + `src/ui` 的 `FlashList`（即本 ADR 决策 4 原文）。

accepted（2026-09-12，wayfinder map [SIGLA-606](https://linear.app/forsigner/issue/SIGLA-606) 的决策票 [SIGLA-610](https://linear.app/forsigner/issue/SIGLA-610) grilling 产出）。

事实底座 = SIGLA-610 的 spike FINDINGS（[`docs/spikes/mobile-rn-libs/list-virtualization-FINDINGS.md`](../spikes/mobile-rn-libs/list-virtualization-FINDINGS.md)，849 行 / 引证 F1–F48），运行时 before/after 数字由 [SIGLA-661](https://linear.app/forsigner/issue/SIGLA-661) 在 spike 分支真的换掉组件后补齐（同文件 §4.5）。

**不 supersede 任何 ADR。** 三处交界：

- **落定 [ADR-0035](./0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md) §Considered Options 的「另案之二」**——原文「长列表性能（`@shopify/flash-list` vs `FlatList`，先 FlatList，卡了再上）」。0035 把它划出决策本体、单列待裁，本 ADR 裁的就是它。**0035 的决策本体不受影响**（另案之一已由 [ADR-0120](./0120-mobile-chart-two-axes-handrolled-svg-and-webview-tradingview.md) 落定）。
- 🔴 **触发 [ADR-0123](./0123-mobile-image-layer-expo-image-replaces-bare-rn-image.md) 的复核条件 4**——该 ADR 决策 4 把 `recyclingKey` 记为「暂不加」，理由逐字是「610 裁了换 FlashList 时它才是必需品」，Consequences 复核条件 4 逐字是「SIGLA-610 裁定换 FlashList ⇒ 决策 4 的 `recyclingKey` 从『暂不加』转为必需」。**本 ADR 即该触发事件**，见决策 6。
- 承 [ADR-0063](./0063-mobile-sheets-imperative-bottomsheetmodal-single-host.md) 的「gorhom import 只准出现在 `sheetHost.tsx`」——sheet 内列表换门时该门的形状变了（决策 4），门的规则不变。

## 背景

票面问题是：**「12 处裸 `FlatList` 该不该换？换成什么？」** 调研把票面的**三个实测场景里的两个**证伪了，也把「12 处」证伪了，运行时补测又把「换哪个」这一问的预期依据抽掉了。本 ADR 因此裁的是一个与票面不同形状的问题。

### 🔴 票面前提逐条核实

| 票面 | 实测（`apps/mobile/src`，commit `ddd049919`，工作区干净） |
| -- | -- |
| 「12 处裸 `FlatList`」 | **9 个 JSX 渲染点 / 8 文件**。另 1 处只作 ref 类型（`useMarketListScroll.ts:11`）、2 处是 `BottomSheetFlatList` 的 re-export |
| 「历史记录（长列表 + 分页）」 | 🔴 **既不长也无分页**：`ACCOUNT_ACTIVITY_ROW_LIMIT = 30` 封顶，`ScrollView` + `.map()` 渲染；`apps/mobile/src` 全域 `onEndReached` / `fetchNextPage` / `useInfiniteQuery` **0 命中** |
| 「订单簿（高频更新）」 | 🔴 **不是滚动列表**：`BOOK_MAX_DEPTH = 20`、行高钉死 21pt、`.map()`、全部行恒在视口内 |
| — | 🔴 **全仓最长的列表不在票面里**：`VaultTab.tsx:243` 的 All 档实测 **9,465 行**（HL 返回 9,472，只滤 7 条 child 关系），比行情列表（perps 518 / spot 326）大一个数量级 |

### 🔴 最后一条是本 ADR 决策 3 的全部理由

票面点名了三个场景，其中两个不是列表；而**全仓最长的那个列表，票面、`AGENTS.md`、以及此前 SIGLA-609 的静态盘点，三处都没有它**。⇒ **「按行数逐处裁决换不换」这条规则，在本仓已被实证为不可执行**——它要求 review 时知道运行时行数，而本仓证明了没人知道。

### 运行时 before/after（SIGLA-661，iOS simulator，2026-09-12）

每格 36 个原生触摸窗口（3 轮 × 12 次滑动），2,088–2,152 个帧间隔。hitch = 帧间隔 > **当时**刷新间隔的 1.5 倍（不假设固定刷新率，承 SIGLA-609 协议）；**丢帧当量** = Σ max(0, actual/expected − 1)。

| 场景 | 变体 | hitch | P99 | 最大帧间隔 | 丢帧当量 |
| -- | -- | --: | --: | --: | --: |
| **VaultTab（9,465 行）** | `FlatList` | **70** | 37.3 | 141.3 | **110.8** |
| | `flash-list@2.0.2` | 10 | 21.5 | 59.5 | 17.2 |
| | `flash-list@2.3.2` | 11 | 19.7 | 58.2 | 14.5 |
| | `legend-list@3.3.11` | 14 | 19.5 | 38.0 | 13.3 |
| **PerpMarketsTab（208 行 + 行内 WS）** | `FlatList` | **71** | 35.5 | 177.6 | **88.9** |
| | `flash-list@2.0.2` | 11 | 17.9 | 29.1 | 9.3 |
| | `flash-list@2.3.2` | 9 | 21.5 | 46.6 | 13.6 |
| | `legend-list@3.3.11` | 13 | 18.2 | 136.7 | 19.3 |
| **PreferencesScreen（17 行，对照组）** | `FlatList` | 4 | 16.7 | 86.5 | 12.2 |
| | `flash-list@2.0.2` | 3 | 16.7 | 75.0 | 8.0 |
| | `flash-list@2.3.2` | 4 | 16.7 | 83.7 | 12.0 |
| | `legend-list@3.3.11` | 2 | 16.7 | 93.0 | 9.0 |

三条可直接进裁决的事实：

1. **两个长列表场景上，三个候选相对 `FlatList` 都是数量级改善**：hitch 70/71 → 9~14，丢帧当量 110.8/88.9 → 9.3~19.3（**约 5–8 倍**）。⇒ **「换」立得住。**
2. 🔴 **三个候选之间没有可分的运行时胜负**，`flash-list@2.0.2` 与 `@2.3.2` 也不可分。⇒ **「引哪个」与「哪个版本」，运行时数字不提供任何依据**；决策 1 / 决策 2 必须靠别的轴。
3. **17 行对照组四变体统计上不可分**。⇒ 短列表换库**既没量到惩罚，也没量到收益**。这条同时是决策 3 的边界条件：决策 3 **不是**性能主张。

**差异全在尾部**：三个场景所有变体的 P50 与 P95 都是 `16.667ms`（满帧）。拿「P95 帧时间」论证任何一方，都是在用一个恒等于满帧的数说话。

🔴 **口径限制是硬的**（用这些数字前必读 FINDINGS §4.5.1 逐条）：iOS simulator 不是真机 · native 侧是 dev-client（JS 侧为 `dev=false / minify=true` 的 production bundle，非 native Release）· PerpMarketsTab 量到的是 **208** 行不是生产的 518（回放 fixture 的 `perpDexs` 只给主 DEX）· 四个变体的 bundle 都含全部三个候选，变体间 ~500 B 体积差**不是装包增量** · **Android 运行时整体留白**（SIGLA-609 §4.4 裁定）⇒ **本 ADR 的收益主张一律不得建立在「低端 Android 兑现最明显」上**。

## 决策

### 决策 1：引 `@shopify/flash-list`，否掉 `@legendapp/list`

准入六判据（SIGLA-606「全过才准入」，判据⑥ 按 [SIGLA-620](https://linear.app/forsigner/issue/SIGLA-620) 三态措辞）：

| 判据 | `@shopify/flash-list` | 证据 |
| -- | -- | -- |
| ① New Architecture | ✅ **强制要求，本仓已满足** | 官方迁移页「New architecture is required - v2 only works on top of React Native's new architecture」。实现是 `src/index.ts` 末尾一句模块级 `throw`（判据 `global.nativeFabricUIManager \|\| global.__turboModuleProxy`）⇒ **不是原生链接约束**。本仓 prebuild 产物 `ios/Podfile.properties.json:4` = `"newArchEnabled": "true"` ⇒ **纯加分** |
| ② config plugin / 纯 JS | ✅ **纯 JS** | `npm pack` 解包：无 `.podspec` / `ios/` / `android/` / `codegenConfig`；`grep codegenNativeComponent\|TurboModuleRegistry\|requireNativeComponent` 零命中。官方安装页「No config plugin is required」。Expo 另有一页官方 SDK 文档 |
| ③ 双端对等 | ✅ | 平台分叉只在 `src/native/config/PlatformHelper.{ios,android,web}.ts` 的常量表。Expo SDK 页平台行 = Android · iOS · tvOS · Web · Expo Go。⚠️ 两条 Android open issue（#2292 同步 layout 测量 · #2399 view flattening 破行位）已登记进复核面 |
| ④ 近 12 个月维护 | ✅ 过，🟠 **曲线在走平** | `pushed_at = 2026-09-07`，since `2025-09-11` 的 commit ≥73；但**最后一条产品提交是 `2026-06-09`**，此后 4 条全是 CI chore ⇒ 约 3 个月零产品提交。对冲面：Shopify 组织账号维护（6 个 npm maintainer 全 `@shopify.com`）· 周下载 **1,451,803** · stars 7,223 |
| ⑤ 可退出 | ✅ **对称且退比进便宜** | 本仓**没有用到任何候选独有能力**（无 masonry / sticky headers / inverted / `getItemType`）⇒ 退出 = 改回组件名 + 还原 ref 类型 + 撤 remap 注册 + 删依赖，不重写任何业务逻辑 |
| ⑥ Expo 矩阵（三态） | **②态**，见决策 2 | `node_modules/expo/bundledNativeModules.json:122` pin `"2.0.2"`（线上 `sdk-57` 分支逐字一致） |

**`@legendapp/list` 出局，三条轴同向，运行时不参与举证**（数字上两者不可分）：

| 轴 | flash-list | legend-list |
| -- | -- | -- |
| 判据⑥ | **①/②态** —— 在矩阵内 | 🔴 **③态** —— 全文件搜 `legend` 零命中，且 Expo 无官方页 |
| NativeWind `contentContainerClassName` | `remapProps` **生效**（SIGLA-661 实测，渲染后内容高度 141 = 120 裸高 + 21pt `pb-6`） | 🔴 **完全不生效**（内容高度停在 120，静默丢 padding）；必须改用 `cssInterop`，多一层渲染期 interop |
| 拖尾依赖 | **0**（`dependencies` 字段不存在） | `use-sync-external-store` + 🔴 **两个未声明的传递依赖**：子路径 `./reanimated` / `./keyboard` 模块级 import `react-native-reanimated` / `react-native-keyboard-controller`，而 peer 只声明 `react` |
| 判据④ 方向 | 3 个月零产品提交，**组织维护** | 调研当日仍在发版（267 版本 / 105 stable），🟠 **单人维护 `jmeistrich`** —— 正是 [ADR-0122](./0122-mobile-animation-layer-bare-reanimated-4-with-css-animations-no-declarative-wrapper.md) 判据④ 否掉的 `@legendapp/motion` 同一人 |

🔴 **这里要说清一条区分，否则会被读成双标**：legend-list 的判据④ 是**过的**（本仓不因单人维护否决一个日更的库）。它出局是因为**另外三条**——判据⑥ 第③态、remap 不生效、未声明传递依赖——而 flash-list 在这三条上全好。单人维护只是写进复核触发条件的一条尾部风险，不是否决理由。

`@legendapp/list` 的**唯一结构性优势**是 `recycleItems` 默认 `false`（不回收 ⇒ 天然不踩决策 6 的坑），但它自己的 README 把 `recycleItems: true` 列在「Recommended props (Improves performance)」里 ⇒ 那个默认值同时意味着默认档位不吃回收收益。**不构成保留理由。**

### 决策 2：装 `^2.3.2` 脱钉，判据⑥ 落②态并登记

| 装法 | 判据⑥ | 裁定 |
| -- | -- | -- |
| `2.0.2`（跟 Expo pin） | ①态，直接过 | ❌ |
| **`^2.3.2`（npm latest）** | **②态** | ✅ |

Expo 的 pin **落后 13 个月 / 9 个 release**（`2.0.2` 发布 `2025-08-05`，`2.3.2` 发布 `2026-06-10`）。逐条核实这中间三条被点名的修复对本仓的射程：

| `2.x` 修复 | 打不打得到本仓 |
| -- | -- |
| `2.2.1` sticky header list disappearing on RN 0.83 | ❌ **打不到**——本仓 `stickyHeaderIndices` **零命中** |
| `2.2.3` fixes Fabric sticky header offset | ❌ 同上 |
| `2.3.2` **disable `removeClippedSubviews` to prevent Android crash** | 🔴 **打得到**——该 prop 是**库内部 recycling 行为**，与本仓传不传无关（本仓 `removeClippedSubviews` 亦零命中，不影响）。⚠️ 落在**运行时留白的 Android 侧**，本仓无法实测证伪 |
| `2.0.3` fixes Jest mock returning undefined | ❌ 本仓是 vitest 且不用官方 mock |

⇒ **一条打得到，且是崩溃级、落在测不了的平台上。** 钉 `2.0.2` = 明知已修仍主动装回带已知 Android 崩溃面的版本，这是技术债不是保守；②态登记是 SIGLA-620 写好的合规通道，代价只是一条登记 + 复核条件。且 flash-list 是**纯 JS**（无 pod / 无 codegen / 不进 prebuild）⇒ 脱钉的结构性风险面比原生模块小一个量级。

登记三件套（SIGLA-620 措辞，缺一不可）：

1. `apps/mobile/package.json` 的 `expo.install.exclude` 加 `"@shopify/flash-list"`（当前该数组只有 `"typescript"`）；
2. **脱钉理由**：Expo pin 落后 9 个 release，其中 `2.3.2` 的 Android recycling 崩溃修复打在本仓形态上且 Android 侧本仓无实测能力；
3. **复核触发条件**：见 Consequences 第 1 条。

⚠️ **该登记进 [SIGLA-627](https://linear.app/forsigner/issue/SIGLA-627) 的 `scripts/expo-matrix-guard.mjs` 探针覆盖面**，不得靠人肉记账。

### 决策 3：全量替换 —— 9 个渲染点一个不留，`apps/mobile` 的裸 `FlatList` 归零

**不按行数分档，不留「短列表继续用 FlatList」的例外。**

🔴 **这不是性能主张。** 运行时数据只支持长列表那两格（决策依据见背景第 1 条），17 行对照组四变体不可分 ⇒ **短列表的换入零性能收益、零性能惩罚，两边都没量到**。全换的理由是另外三条，逐条独立于性能：

1. 🔴 **按行数分档这条规则在本仓已被实证不可执行。** 它要求 review 时知道运行时行数——而本仓**全仓最长的列表（9,465 行）三处盘点全漏了**（票面、`AGENTS.md`、SIGLA-609 静态盘点）。一条要靠「写的人自己判断这列表长不长」的规则，等价于没有规则。全换把判断消灭掉。
2. **测试侧的两套范式才是真成本。** 本仓不用官方 mock，13 个测试文件各自 `vi.mock("react-native", …)` 手写 `FlatList` 假件。只换 4 处 ⇒ 13 个文件里一半 mock `FlatList`、一半 mock `@shopify/flash-list`，两套假件长期并存；全换 ⇒ 一套。
3. **NativeWind remap 同理**：分档要求 `FlatList` 的内置 remap 与 FlashList 的自注册 remap 同时活着，且新写列表的人要知道自己落在哪一侧。

逐处归属（9 渲染点 / 8 文件）：

| # | `file:line` | 行数（2026-09-11 现查） | 归属 |
| --: | -- | --: | -- |
| 1 | `screens/earn/VaultTab.tsx:243` | 🔴 **9,465** | 实测有收益 |
| 2 | `screens/markets/PerpMarketsTab.tsx:141` | 518（实测 208） | 实测有收益 |
| 3 | `screens/markets/SpotMarketsTab.tsx:149` | 326 | 同型推定（与 #2 同构：等高行 + 行内 WS 切片） |
| 4 | `platform/market-picker/MarketPickerSheet.tsx:392` | 数百（sheet 内） | 决策 4 |
| 5 | `screens/earn/StakingTab.tsx:215` | 35 | 统一原语 |
| 6 | `screens/prediction/browse/PredictionCardList.tsx:40` | **~100 量级，可变高** | 统一原语（见下） |
| 7 | `screens/markets/OutcomesMarketsTab.tsx:110` | ≤19 | 统一原语 |
| 8 | `screens/account/PreferencesScreen.tsx:47` | 17 | 统一原语（= 对照组本体） |
| 9 | `screens/chart/kline/IndicatorsSheet.tsx:90` | 未实测（sheet 内） | 决策 4 |

**#6 `PredictionCardList` 的量级本 ADR 补测收口**（FINDINGS §8-4 原列「未实测」）：上游 Gamma 的 `limit` 是**硬顶 100**（`fetchTrendingSurface.ts:43` `TRENDING_LIMIT = 100`；`fetchEventsByKeyset.ts:14` 注释「单页 Gamma 上限（硬顶，`limit=500` 仍回 100）」），且 mobile 侧零分页 ⇒ **~100 量级，不是无界流**。文件头注释「网格上百张卡，全量挂载会在低端机上掉帧」是**用 `FlatList` 而非 `.map()`** 的理由，不是换库的理由——本 ADR 不引用它。它是全仓唯一「可变高 + 中等长度」的面，FlashList v2 对可变高是原生支持（v2 已废掉 `estimatedItemSize`），但**本仓零实测** ⇒ 换入理由记在「统一原语」轴上，**不记性能**。

**明确不动的三处**（它们不是列表，换了才是错）：

- 订单簿 `OrderBookPanel.tsx:472,523` —— 定档 20 行、行高 21pt、全在视口内、零滚动。
- 持仓/订单 `PositionsOrdersPanel.tsx:90,375` —— `.map()` 全量渲染。
- 历史记录 `HistoryScreen.tsx:198` + `historyTables.tsx:86` —— `ScrollView` + `.map()`，三表各封顶 30 行。

🔒 后两者「要不要先变成列表」是独立问题（SIGLA-609 §5.3 已记），**答案不依赖本 ADR**，本 ADR 不裁。

### 决策 4：sheet 内列表改走 `useBottomSheetScrollableCreator`，`SheetFlatList` 换形

`BottomSheetFlashList` **已被 gorhom 官方弃用**（源码 `console.warn` + 文档 warning 框），且它本地的 `FlashListProps<T>` 还带着 `estimatedItemSize` —— 那是 **v1 的形状**。⇒ **不走它。**

正确接法是本仓已装的 `@gorhom/bottom-sheet@5.2.14` 导出的 `useBottomSheetScrollableCreator`，其 JSDoc 逐字点名「third-party libraries like `LegendList` or `FlashList`」，接线要求只有一条：候选库支持 `renderScrollComponent`（FlashList 官方 usage 文档有专章）。

🔴 **这带来一处真实的 API 形状变化，必须认**：hook 只能在组件内调用，不能在模块作用域 ⇒ `ui/sheetHost.tsx:45` 的 `export { BottomSheetFlatList as SheetFlatList }`（零包装改名导出）**从「一个组件」变成「要在消费点拼装的形状」**，两个消费点都要改。

🔒 **ADR-0063 的单门规则不变，且顺带修回**：`platform/market-picker/MarketPickerSheet.tsx:7` 今天**直接 import `@gorhom/bottom-sheet`**，违反 ADR-0063 与 `apps/mobile/AGENTS.md` 的「gorhom import 只准在 `sheetHost.tsx`」。该行正是本次要换掉的接线点本身 ⇒ **换完必然清理**，不属超纲改动。

### 决策 5：NativeWind remap 单点注册

`react-native-css-interop@0.2.6` 的 `dist/runtime/components.js` 只为 RN 自带组件 + `SafeAreaView` 预注册 remap；FlashList 不在其中。失败模式是**静默**的：`contentContainerClassName` 变成无人认领的 prop，被透传后忽略，不报错、不 warning、tsc 不红 ⇒ **6 个渲染点的底部留白静默消失**（`PerpMarketsTab:145` / `SpotMarketsTab:153` / `OutcomesMarketsTab:113` / `PredictionCardList:50` / `VaultTab:247` / `StakingTab:219`）。

裁定：**在 `src/ui/` 下单点注册一次 `remapProps(FlashList, …)`，不在消费点各自处理。** 已由 SIGLA-661 实测生效（渲染后内容高度 141 = 裸高 120 + `pb-6` 21pt），机理是 flash-list 把未识别 props 经 `...rest` 交给 `Animated.ScrollView`，那层由 Metro 带 NativeWind jsxImportSource 转译、placeholder 在内层被解析。

本仓**零使用** `ListHeaderComponentClassName` / `ListFooterComponentClassName` / `columnWrapperClassName`，但注册表一并写全（零边际成本，省掉下次踩同一个静默坑）。

### 决策 6：recycling 的三条配套

FlashList v2 **始终回收**，`disableRecycling` 是内部 prop（`2.1.0` 的 #1835 明确「Remove `disableRecycling` documentation to deter developers from using internal prop」）⇒ **没有「关掉回收」这条退路**，配套必须做齐。

| # | 事项 | 裁定 |
| --: | -- | -- |
| 1 | **`Coin` 的 shared value × recycling** —— `ui/Coin.tsx:62` 持 `useSharedValue` 驱动 100ms 淡入，官方 reanimated guide 逐字警告「since views get recycled, **a value can transfer to an unrelated component**」 | 🔒 **顺序裁定：[SIGLA-652](https://linear.app/forsigner/issue/SIGLA-652)（expo-image 替换）先落地。** ADR-0123 决策 4 + 决策 6 会**删掉这个 shared value**（`transition` 取代手写淡入 + `loadedAssetLogos` 孤儿清理）⇒ 坑直接不存在。反序做则要临时上 `useRecyclingState` 再在 652 里删掉，白写白删 |
| 2 | **`recyclingKey`** | 🔴 **ADR-0123 决策 4 的「暂不加」由本 ADR 转为必需**（该 ADR 复核条件 4 逐字点名本票）。`Coin` 的 `expo-image` 必须传 `recyclingKey`（= coin symbol）。⚠️ **兜底分支**：若 652 实机比对判 `transition` 观感退化而回退保留手写淡入（ADR-0123 决策 4 自留的退路），则本条改为 `useRecyclingState(initial, deps, onReset)` 重置，**不得两条都不做** |
| 3 | **显式 `key` 清理** | 官方 usage「Scan your `renderItem` hierarchy for explicit `key` prop definitions and **remove them**」。本仓命中 **1 处**：`screens/chart/kline/IndicatorsSheet.tsx:101` 的 `<Pressable key={name}>`。（`OrderBookPanel.tsx:474` 的 `key` 不在列表内，不算） |
| 4 | **`maintainVisibleContentPosition` v2 默认开启** | 官方 known-issues 第 3 条「Data re-ordering can cause items to move」。🔴 **本仓 `PerpMarketsTab` / `SpotMarketsTab` 有可排序列头（`MarketSortHeader`）+ 实时 ticker 驱动的排序值 ⇒ 数据重排是常态**。裁定：**实现票逐面实测**，报红则显式 `maintainVisibleContentPosition={{ disabled: true }}`；🔴 **不得未验证就照抄默认值** |

`keyExtractor` 不构成成本：9/9 渲染点已全有（v2 把它从「建议」抬成「强烈建议」）。

### 决策 7：ESLint 闸禁裸 `FlatList` / `SectionList` / `VirtualizedList`

迁移完成后 `apps/mobile/src` 对这三者的违例数为 **0** ⇒ 上 `no-restricted-imports` 闸，报红文案指向本 ADR 与 `src/ui` 的列表出口。

🔴 **这条与 ADR-0122「不加新机器闸——零现存违例，不为假想失败模式建闸」不矛盾，输入值不同**：0122 那题**没有迁移**（零违例 = 一直是零）；本题是**迁移后归零**，闸守的是刚付过成本的成果，失败模式（下一个人顺手写 `FlatList`）**已由本 ADR 的背景实证过一次**——9 个渲染点全是裸 `FlatList`，正是因为没有任何东西挡住它。

## Consequences

### 复核触发条件（全部可证伪）

1. **Expo 把 pin 抬到 `2.3.2` 或更高** ⇒ 撤 `expo.install.exclude` 登记，判据⑥ 回①态。
   - ✅ **已触发（2026-10-27，[SIGLA-1694](https://linear.app/forsigner/issue/SIGLA-1694)）**：SDK 58 的 `bundledNativeModules.json` pin `2.3.2`，exclude 已撤，`package.json` 精确钉 `2.3.2`，判据⑥ 回①态。
2. **`@shopify/flash-list` 产品提交停滞满 12 个月**（口径：非 CI/chore 的 commit）⇒ 判据④ 翻红，重开候选集；`@legendapp/list` 是第一顺位替补，届时它的判据⑥③态与 `cssInterop` 代价需重新称量。
3. **`@legendapp/list` 进入 Expo 兼容矩阵** ⇒ 决策 1 的最大一条不对称消失，重开。
4. **mobile 侧开始接分页**（`onEndReached` / `useInfiniteQuery` 出现）⇒ `onStartReached` / `maintainVisibleContentPosition` 从「要逐面验的风险」变成正收益，决策 6-4 重测。
5. **拿到 Android 真机**（尤其 Android 7–9 档）⇒ 补 Android 运行时数字，本 ADR 背景的口径限制第 5 条解除。
6. 🔴 **[SIGLA-662](https://linear.app/forsigner/issue/SIGLA-662) 落地**（滤掉 VaultTab 的 6,353 个已关闭 vault）⇒ 实测基数从 **9,465 → ~3,112**，背景表里 VaultTab 那四格数字**不可再逐字引用**。⚠️ **但决策不变**：3,112 仍比已证实有收益的 SpotMarketsTab（326）大一个数量级。**本 ADR 不等 662**，两件事正交。

### 已认的成本

- **改动面**：生产 **13 文件**（9 渲染点 / 8 文件 + `useMarketListScroll` ref 类型 + `sheetHost.tsx` + `ui/index.ts` + remap 注册 + `package.json`），测试 **≤13 文件**。其中 `MarketsLifecycle.integration.test.tsx:170,328` 按 `node.type === "FlatList"` 断言，**必红必改**。
- **测试环境的一条前提**：FlashList 官方 testing 文档「**By default `FlashList` will mount all items in the test environment**」⇒ 对 `MarketsLifecycle.integration.test.tsx`（断言 WS 订阅生命周期）这不是中性变化，实现票必须逐条核对订阅计数断言。官方只提供 `jestSetup.js`（jest 专用），**本仓 vitest 用不上**，假件仍要自己写。
- **依赖体积**：孤岛口径 Hermes 字节码 **95,107 B**（只用 `FlashList`）≈ Android 基线的 **+0.47%**。🔴 **这不是 `expo export` 增量**，不得当承诺（FINDINGS §8-2 未动）。
- 🔒 **ADR-0116 约束**：Maestro 已冻结，**不得为本次迁移新增 flow**；要重复执行走 agent-device 的 `.ad`。
- ⚠️ **a11y 树形状可能变**：SIGLA-661 的三个滚动脚本刻意只用与实现无关的定位（业务组件自带 `id`、列表外文本、坐标滑动），四变体逐字复用全部跑通 ⇒ 这类定位跨实现稳定。🔴 **但依赖 `role="cell"` 之类由列表容器决定的节点类型的存量 `.ad` 未逐条复跑**，实现票须复跑。

### 仍未实测（不得在后续讨论中被当成已验证）

1. **交互延迟（原生触摸 → 首次可见像素）** —— SIGLA-661 量的是滚动窗口的帧间隔分布，没走 ROI 校准链路。
2. **真机 / Android / native Release 三个口径** —— 全部留白。
3. **`expo export` 口径的包体积增量**。
4. ~~**sheet 内手势联动**~~ —— ✅ **已实测通过**（SIGLA-664，iPhone 17 simulator）：`MarketPickerSheet` 与 `IndicatorsSheet` 两处，列表跟手滚动 · 列表未到顶时下滑只回滚列表不关 sheet · 到顶后继续下滑正常 `enablePanDownToClose` · 点击命中手指下那一行。**两个渲染点都不退回**，门的形状是 `ui/sheetHost.tsx` 的 `SheetList`（决策 4）。口径限制：simulator 非真机，Android 未测。
5. **`maintainVisibleContentPosition` 对可排序行情列表的影响**（决策 6-4）。
6. **`PredictionCardList` 可变高 item 在 FlashList v2 下的实际表现** —— 换入理由记在统一原语轴，非性能。
7. **flash-list 的 3 条 `bottom-sheet` open issue（#1864 / #1939 / #2299）与本仓形态的实际相关性** —— 正文仍未逐条核实；但 SIGLA-664 的 AC-0 实测里，#1939（触摸事件失效）/ #2299（点中错行）**在本仓两个 sheet 列表上均未复现**（iOS simulator；#2299 原报是 Android，本仓 Android 未测）。
8. **`useBottomSheetScrollableCreator` 从哪个 `5.x` patch 引入** —— 只知本仓装的 `5.2.14` 已有。

### 实现票

**三张，串行，不可并行**：

| 票 | 范围 | 阻塞 |
| -- | -- | -- |
| [SIGLA-663](https://linear.app/forsigner/issue/SIGLA-663) **A** | 引 `@shopify/flash-list@^2.3.2` + `expo.install.exclude` 登记 + `remapProps` 单点注册 + 3 个屏内等高长列表（VaultTab / PerpMarketsTab / SpotMarketsTab）+ `useMarketListScroll` ref 类型 + 决策 6-2/6-4 | blocked-by [SIGLA-652](https://linear.app/forsigner/issue/SIGLA-652)（决策 6-1 的顺序裁定） |
| [SIGLA-664](https://linear.app/forsigner/issue/SIGLA-664) **B** | sheet 内两处换门：`sheetHost.tsx` 的 `SheetFlatList` 换形 + `MarketPickerSheet` + `IndicatorsSheet` + 收回 ADR-0063 越门 + 决策 6-3 显式 `key` 清理 | blocked-by A |
| [SIGLA-665](https://linear.app/forsigner/issue/SIGLA-665) **C** | 剩余 4 处屏内列表（StakingTab / OutcomesMarketsTab / PreferencesScreen / PredictionCardList）+ 裸 `FlatList` 归零 + 决策 7 的 ESLint 闸 | blocked-by A、B |

串行的两条硬理由：B 依赖 A 装好的依赖与 `src/ui` 的 remap 单门；C 的 ESLint 闸要在违例数**真的**为 0 时才能上，否则闸本身要开白名单——那正是决策 7 要避免的东西。

**本 ADR 不裁、已单独开票**：[SIGLA-666](https://linear.app/forsigner/issue/SIGLA-666)（`ready-for-human`）—— 决策 3「明确不动的三处」里的持仓/订单与历史记录，「要不要先变成虚拟化列表」连带「历史 30 行上界与分页」是**产品决策**，超出本 ADR 与 SIGLA-606 map 的射程。订单簿在该票里是陪衬不是候选（定档 20 行零滚动，换了是纯净增开销）。

### 文档

`apps/mobile/AGENTS.md` 的「与根宪法的分叉」表**今天没有列表这一行**——这正是背景第一条实证的盲区本身。本 ADR 补上。
