# 性能基线 FINDINGS（SIGLA-609）

> **票面问题**：建立 `apps/mobile` 的性能基线——包体积、冷启动、列表滚动 FPS / 掉帧——并产出首测数据。
> **硬约束**：基线为 Expo SDK 57 / RN 0.86.3（SIGLA-625），首测必须跑在 SDK 57 上（SIGLA-629 已落地，`1835e4abc`）。
> **采集日期**：2026-09-11 ｜ **采集 commit**：`31645cc35`（develop，工作区有未提交改动，见 §6 限制）

---

## 一、结论摘要

| # | 轴 | 裁决 | 一句话理由 |
|---|---|---|---|
| 1 | **包体积** | **`expo export` + Expo Atlas**（零新增依赖，已出数） | Expo 官方文档点名的分析工具；`EXPO_ATLAS=true` 是 expo CLI 内置，不装包 |
| 2 | **冷启动** | **引 `expo-observe`**，SDK 57 矩阵内 `~57.0.20`，判据⑥ 第①态直接过 | Expo 第一方、双端对等、指标定义写在官方文档里；可发自建 OTEL，不锁 EAS |
| 3 | **交互延迟 / 帧 hitch** | **继承 `tooling/mobile-performance/`；把它的 Maestro 驱动移植到 agent-device** | 协议（原生触摸→首次可见像素、hitch 绑当时刷新率、artifact 逐个 SHA256）远超票面要求，直接继承；驱动依赖未安装且已被 ADR-0116 撤走角色的 Maestro，按 ADR-0116 同向移植到 `.ad` |
| 4 | **列表滚动 FPS** | **Flashlight 出局**；iOS 走 hitch 链补滚动动作，**Android 侧本轮留白** | `@perf-profiler/*` 最后发版 2024-07-17，判据④ 不过；Android 低端真机大佬裁定「不用管」 |

**首测已出的只有包体积**（§5）。冷启动与滚动 FPS 需要产品代码接线（`ObserveRoot`）+ Release 构建 + 真机，属实现票范围，见 §7。

---

## 二、🔴 票面前提订正：本仓不是「零工具」

SIGLA-606 的现状基线表写「包体积/启动度量：零工具」——**对包体积与冷启动为真，对性能度量整体为假**。

`tooling/mobile-performance/`（56 个文件，`@sigla/mobile-performance`）是 SIGLA-571~582 那轮留下的完整 harness：

| 文件 | 能力 |
|---|---|
| `run.mjs` | 回放 runner：自持 9898 回放服务，1200 tick / 100ms 固定行情时间线，BTC 永续 + HYPE/USDC 现货各一轮 |
| `TouchProbe.m` + `calibrate.py` + `visible-response.py` | **原生触摸时间戳 → 首次可见像素**的校准链：捕获 UIKit `UITouch.timestamp`，CADisplayLink 写 native clock + 六位视觉标记，录屏后按标记对齐 PTS。**明确不是** `onPress`、**不是** rAF、**不把 sheet presented 回调当首帧** |
| `analyze-frame-hitches.mjs` | 按**每帧当时的 target interval** 报 1 秒窗口 hitch，不假设固定刷新率；样本不足直接失败 |
| `WorkloadProbe.m` + `analyze-workload.mjs` | 真实 `RCTMountingManager.performTransaction:` 主线程事务耗时；经同 checkout Metro 的 `/symbolicate` 归因到 domain / 通知交付 / React renderer，保留 other/idle/GC 与未归因热点 |
| `sigla-582-*.mjs` | 真机验收入口：IPA 解包核 `Info.plist`/`codesign`、CPU/内存时间序列、thermal、Power Profiler、逐 artifact SHA256、P95 由入口从原始毫秒数组重算 |
| `compiler-coverage.mjs` | 用真实 mobile Babel 配置转换热组件，核 React Compiler / NativeWind JSX runtime / Reanimated worklet 转换是否生效 |
| `preserve-baseline.mjs` | 保存 Release 产物 zip + 源码归档 + lockfile + Hermes 校验和，供跨时间复现 |

**结论：609 不是「建一套工具链」，是「接一套已有的，补它没有的三项」。** 它没有的是：① 包体积 ② 冷启动 ③ **列表滚动 FPS**——`journey.yaml` / `sigla-580-journey.yaml` 里零滚动动作，现有 hitch 分析绑在触摸探针窗口上。

---

## 三、🔴 既有 harness 今天跑不起来——三条阻塞

1. **驱动依赖 Maestro，本机未安装，且角色已被 ADR-0116 撤走。**
   `run.mjs:131` 与 `run.mjs:178` 硬编码 `path.join(process.env.HOME, ".maestro/bin/maestro")`；本机 `which maestro` 为空。ADR-0116（Accepted，2026-09-10）把「驱动 / 探索」与「沉淀」两个角色交给 agent-device，Maestro 只剩「回归执行」，而该角色在文末补记里**已裁决不设载体**。
   ⚠️ 讽刺的是 ADR-0116 拒绝全局安装的理由（「代码里硬编码绝对路径」）正是 `run.mjs` 这两行。

2. **探针建在 RN 0.81 时代，未在 0.86.3 上复验。**
   `WorkloadProbe.m` 打的是 `RCTMountingManager.performTransaction:`；SDK 57 把 RN 从 0.81.4 抬到 0.86.3、React 19.1→19.2、reanimated 4.1→4.5、worklets 0.5.1→0.10.1。探针是否仍命中同一符号未验。

3. **设备档位不满足任何既有协议。**
   `xcrun devicectl list devices` 只有一台 **iPhone 16（iPhone17,3）** physical/paired；SIGLA-582 的验收入口**只接受** `hardwareProperties.marketingName == "iPhone 17"`，明文写着 `productType` 含 `iPhone17` 或同名 simulator **都不能替代**。
   Android 侧零真机，只有 `Medium_Phone_API_36` 一个 emulator。

---

## 四、工具链裁决（逐条）

### 4.1 包体积 → `expo export` + Expo Atlas ✅ 已落地

Expo 官方「Analyzing bundle size」文档点名 Expo Atlas 为推荐工具。**不需要单独安装**——`EXPO_ATLAS=true` 是 expo CLI 内置开关：

```sh
cd apps/mobile
EXPO_ATLAS=1 npx expo export --platform ios --platform android --output-dir <out>
npx expo-atlas .expo/atlas.jsonl   # 可视化（可选）
```

🔴 **`.expo/atlas.jsonl` 含每个模块的原始与转换后源码**（本轮 147 MiB），Expo 官方明文要求**按机密源码对待**。**不得进仓**，只提交聚合后的数字。

⚠️ `--platform all` 会带上 web 并因缺 `react-native-web` 报 `CommandError`；本仓 platforms 含 `web` 但未装该依赖，故必须显式 `--platform ios --platform android`。

判据：零新增依赖、纯 CLI、双端对等、随 Expo 本体维护、可退出（删一个环境变量）、矩阵天然过。**六判据全过。**

### 4.2 冷启动 → 引 `expo-observe`

SDK 57 pin 表（`expo@57.0.21/bundledNativeModules.json`）：`expo-observe => ~57.0.20` ⇒ **判据⑥ 第①态「在矩阵内且版本对齐」直接过**。

官方指标定义（照抄，不自造口径）：

| 指标 | 起点 | 终点 |
|---|---|---|
| **Cold launch**（native-only） | 进程创建 | 系统完成内存分配、runtime 初始化、代码/资源加载与组件装配，**UI 渲染之前** |
| **Warm launch** | OS 把已存在的进程切到前台 | view hierarchy 重建完成 |
| **Bundle load** | JS 字节码开始加载 | 求值完成，**`runApplication` 执行之前** |
| **TTR**（Time to First Render） | 原生启动完成 | 根 React 组件首次出现在屏幕 |
| **TTI**（Time to Interactive） | 启动 | 调用 `markInteractive()` 之时；官方称其为「最重要的启动指标」 |

另有：Update download time、navigation 指标（每路由 first render / warm render / TTI，SDK 56+）、memory warnings（iOS only，SDK 57+）。

接线：`ObserveRoot` 包根布局（自动量 TTR）+ `useObserve()` 的 `markInteractive()`（splash 后初始化完成时调）。**不支持 Expo Go，需 dev build**——本仓已是 dev-client，不构成阻塞。
支持面：Android / iOS / tvOS，文档未标注平台差异。
出口：可发 EAS Observe，**也可发任意 OTEL 兼容后端**。

🔴 **本轮只作本地度量用，不接生产遥测**（大佬裁定：Sentry 暂不接入）。`expo-observe` 的 `reportError()` 与 SDK 57 起的 JS error 记录**一律不启用**——那是 SIGLA-607 的地盘，本票不碰、不重开 607。

### 4.3 交互延迟 / 帧 hitch → 继承协议 + 把驱动移植到 agent-device

**裁决（Q2 = (a)，大佬拍板）：把 `run.mjs` 的 Maestro 驱动移植到 agent-device 的 `.ad` 脚本，不为性能 harness 装回 Maestro。**

理由与代价：

- **与 ADR-0116 同向**。该 ADR 已把「驱动 / 探索」与「沉淀」两个角色交给 agent-device，Maestro 的「回归执行」角色在文末补记里裁决不设载体。留着 Maestro 驱动等于让本仓唯一的性能 harness 挂在一个已无角色的工具上。
- **顺手消掉 ADR-0116 自己点名的脚枪**。它拒绝全局安装的理由原话是「代码里硬编码绝对路径」——`run.mjs:131` 与 `run.mjs:178` 正是两处 `path.join(process.env.HOME, ".maestro/bin/maestro")`。移植后 harness 改由根 `devDependencies` 里钉死版本的 agent-device 驱动，`pnpm exec` 调用，任何人装出同一个二进制。
- **agent-device 的模型对这套 harness 是净增益**：读真实 a11y 树取 ref、下命令、回读校验。`run.mjs` 现在靠 `-e` 传 9 个环境变量给 YAML 拼选择器（`SIZE_INPUT` / `SLIDER_EXPECTED` / `CONFIRM_SHEET`…），正是 ADR-0116 列举的「盲写 YAML 再跑，红了分不清是 flow 错还是 App 错」。
- 🔴 **代价要认**：这是一次性移植工作，涉及 `journey.yaml`、`sigla-580-journey.yaml`、`recovery.yaml` 三份 flow 与 `run.mjs` 的两处调用点，**且移植后必须证明回放仍满足 `run.mjs` 既有的机器断言**（`ticks !== 1200` / `delivered === 0` / `recoveredMessages === 0` / `before.active` 四条任一不满足即失败）。移植不是翻译 YAML，是要让新驱动在同一 120 秒窗口内跑完同样的交互。
- **本轮不做**：属实现票范围（改 `tooling/` 代码 + 真机/模拟器验证），见 §7。609 自己要的三项不依赖它——包体积已出，冷启动靠 `expo-observe`，滚动 FPS 的采集动作是新写的。

**继承下来的是协议，共四条，后续所有性能主张照此办**：

1. 交互计时 = **原生触摸时间戳 → 首次可见像素变化**。不接受 `onPress` 回调、rAF、sheet presented 回调、Maestro 等待时间。
2. hitch **绑定当时的系统刷新率**报告，不假设固定 60/120 Hz；逐帧样本不足则该轮作废，不得外推。
3. 每个 raw artifact 采集后**立即算 SHA256** 写进 manifest；P95 由入口从原始毫秒数组重算，不接受预先算好的统计量。
4. **计时轮不与重型 profiler 叠跑**（Time Profiler / Allocations / Tracing）。归因需要额外 trace 时用同一输入另跑一轮，并在限制里写明。

附加两条本仓既有约束：Release 口径（`dev=false, minify=true`）；采基线时不得同时跑构建、全量测试或 profiler。

### 4.4 列表滚动 FPS → Flashlight 出局，iOS 补滚动动作，Android 留白

**Flashlight 出局（判据④ 不过）**：`@perf-profiler/android@0.13.0` 与 `@perf-profiler/profiler@0.10.11` 的 npm `time.modified` 均为 **2024-07-17**，距采集日 26 个月无发版。按 SIGLA-618 立下的口径「对生产依赖，未发版的修复等于不存在」，判据④ 直接否。（`@perf-profiler/flashlight` 在 npm 上 404，不存在该包名。）

**RN 官方文档在这条上给不出可用答案**：`reactnative.dev/docs/performance` 至今只推荐 Dev Menu 的 Perf Monitor 与 systrace，并强调「JS 线程性能在 dev 模式下严重劣化，务必在 release build 测」。Perf Monitor 是目测读数、不产可比 artifact，不能当基线。

**iOS 路径**：沿用 `TouchProbe.m` 的逐帧时间戳 + `analyze-frame-hitches.mjs`，**新增滚动动作**（现有 journey 零滚动）。

🔴 **Android 路径本轮留白**（Q1，大佬裁定「不用管」）。emulator 的 FPS / 冷启动数字不可当基线——它跑在宿主 CPU、GPU 走宿主驱动，瓶颈与低端真机不同类。
**复核触发条件**：① 拿到任一 Android 真机（尤其 Android 7–9 档，SIGLA-616 已点名该档是 System WebView 版本风险区）；② 上架 Play 前；③ 任何需要「低端 Android 兑现」作论据的票。
⚠️ **副作用要记在案**：SIGLA-606 的 Notes 把「性能（低端 Android 兑现最明显）」写成整个性能档的排序依据。Android 侧留白 ⇒ **这条排序依据本轮无实测支撑**，610 / 611 / 612 的收益主张只能建立在 iOS 数字 + 包体积 + 架构论证上。

---

## 五、首测数据（SDK 57，2026-09-11）

### 5.1 包体积

口径：`EXPO_ATLAS=1 npx expo export --platform ios --platform android`（Release 口径，`dev=false, minify=true`，Hermes 字节码）。

| 指标 | Android | iOS |
|---|---|---|
| **Hermes bytecode** | **20,176,183 B（19.24 MiB）** | **19,995,136 B（19.07 MiB）** |
| 模块数 | 6,807 | 6,732 |
| transformed JS 合计 | 29.02 MiB | 28.70 MiB |
| Metro bundle 耗时 | 49,121 ms | 70,193 ms |
| assets | 9.6 MiB / 64 文件（双端共用） | 同 |
| `dist/` 总计 | 48 MiB | 同 |

⚠️ 这是 **JS 侧**体积，**不含**原生二进制、frameworks 与 App Store 瘦身后的下载体积。原生侧体积要等一次 Release 构建（见 §7）。

### 5.2 per-package 归因（Android，transformed 口径，前 20）

| # | bucket | KiB | % |
|---|---|---|---|
| 1 | `apps/mobile` | 3262.1 | 11.0% |
| 2 | **`viem`** | **2969.9** | **10.0%** |
| 3 | **`ox`** | **1786.1** | **6.0%** |
| 4 | `react-native-reanimated` | 1512.2 | 5.1% |
| 5 | `react-native` | 1462.8 | 4.9% |
| 6 | `expo-router` | 1193.5 | 4.0% |
| 7 | **`@noble/curves`** | **1129.0** | **3.8%** |
| 8 | `@nktkas/hyperliquid` | 911.0 | 3.1% |
| 9 | `contexts/prediction` | 891.4 | 3.0% |
| 10 | `zod` | 804.5 | 2.7% |
| 11 | `contexts/perps` | 725.5 | 2.4% |
| 12 | `@expo/vector-icons` | 590.6 | 2.0% |
| 13 | `libphonenumber-js` | 528.5 | 1.8% |
| 14 | `@formatjs/intl-getcanonicallocales` | 474.5 | 1.6% |
| 15 | `@walletconnect/utils` | 471.6 | 1.6% |
| 16 | `@reown/appkit-react-native` | 469.9 | 1.6% |
| 17 | `@reown/appkit-ui-react-native` | 412.3 | 1.4% |
| 18 | `@gorhom/bottom-sheet` | 359.8 | 1.2% |
| 19 | `@polymarket/client` | 355.0 | 1.2% |
| 20 | `@scure/bip39` | 354.7 | 1.2% |

iOS 侧逐条在 ±0.1% 内一致，不单列。完整 bucket 表见附件 JSON（`atlas-android.json` / `atlas-ios.json`，存 Git 外证据目录）。

🔴 **最大单块是 EVM / 钱包栈**：`viem` + `ox` + `@noble/curves` + `@scure/bip39` + `abitype`（332.6 KiB / 1.1%）≈ **22.1%**，比 `apps/mobile` 全部自有代码（11.0%）大一倍。`@reown/appkit-*` 三个包合计另占 ~3.7%。
**这条不在 609 题面里，也不在本 map 的任何一张票里**——包体积档真正的大头不是图片库、不是组件 kit、不是图表库，见 §7 新增议题。

### 5.3 列表与滚动面静态盘点（`apps/mobile/src`，排除测试）

| 实现 | 数量 |
|---|---|
| 裸 `FlatList` | **10 个文件 / 24 处** |
| `FlashList` | **0** |
| `SectionList` | **0** |
| 含 `ScrollView` 的文件 | 21 |

`FlatList` 所在文件：`ui/sheetHost.tsx`、`platform/market-picker/MarketPickerSheet.tsx`、`screens/prediction/browse/PredictionCardList.tsx`、`screens/chart/kline/IndicatorsSheet.tsx`、`screens/earn/StakingTab.tsx`、`screens/earn/VaultTab.tsx`、`screens/markets/OutcomesMarketsTab.tsx`、`screens/markets/SpotMarketsTab.tsx`、`screens/markets/PerpMarketsTab.tsx`、`screens/account/PreferencesScreen.tsx`。

（SIGLA-606 现状表写的「12 处裸 FlatList」与此口径不同，以本表为准。）

🔴 **609 点名要覆盖的四屏里，两屏根本不是虚拟化列表**：

| 票面点名的屏 | 实际实现 |
|---|---|
| 行情列表 | `FlatList`（Perp / Spot / Outcomes 三个 tab 各一） |
| 交易页 | 组合屏，列表部分见下 |
| **持仓 / 订单** | 🔴 **`.map()` 全量渲染**——`PositionsOrdersPanel.tsx:90`、`:375` |
| **历史记录** | 🔴 **`ScrollView` 全量渲染**——`HistoryScreen.tsx:198` |

**这是 SIGLA-610 的关键输入**：最该虚拟化的两个面连 `FlatList` 都还没有 ⇒ 610 的问题不止「FlashList v2 vs Legend List vs 留 FlatList」，还包括「这两面要不要先变成列表」。

---

## 六、限制与不可复现因素

- 采集时工作区**有未提交改动**（`git status` 显示 11 个已跟踪文件被修改 + 若干未跟踪），基准 commit `31645cc35` 无法逐字复现本次数字。后续复测须在干净工作区做，并按 `preserve-baseline.mjs` 的做法固定源码归档 + lockfile + Hermes 校验和。
- `EXPO_ATLAS` 会改变 Metro 的序列化路径（多写一份 atlas），**Metro bundle 耗时（49s / 70s）不能当构建性能基线**，只作采集记录。
- 归因口径是 **transformed 源码字节数**（Metro 转换后、Hermes 编译前），不是 Hermes 字节码的逐包占用——Hermes 编译不保持逐模块线性关系。百分比只作**相对量级**使用，不得当作「删掉 X 就省 Y MiB」的承诺。
- assets 9.6 MiB 为 export 产物口径，未含原生侧图标 / 启动图。

---

## 七、未决与后续

**属实现票（产品代码改动 + Release 构建 + 真机），不在本 map**：

1. 装 `expo-observe@~57.0.20`，`ObserveRoot` 包根布局、splash 后调 `markInteractive()`；指标只落本地 / 自建 OTEL，**不启用 `reportError()`**。
2. 出一次 iOS Release 构建，量原生侧体积（IPA / .app，可复用 `sigla-582-ipa-inspection.mjs`）。
3. iOS 真机（iPhone 16）跑冷启动 + 四屏滚动 FPS；滚动动作需新写（既有 journey 零滚动）。
4. **把 `tooling/mobile-performance/` 的 Maestro 驱动移植到 agent-device**（§4.3）：`journey.yaml` / `sigla-580-journey.yaml` / `recovery.yaml` 三份 flow + `run.mjs:131,178` 两处调用点；验收 = 回放仍满足 `run.mjs` 既有四条机器断言（`ticks === 1200`、`delivered > 0`、`recoveredMessages > 0`、交互未超 120 秒窗口）。**这张票与上面 1~3 可并行，互不阻塞。**
5. Android 运行时基线留白，按 §4.4 的三条触发条件复核。

**本轮新浮出、不在本 map 任何一张票里的议题**：

- 🔴 **EVM / 钱包栈占 JS 包 22%**（`viem` 10% + `ox` 6% + `@noble/curves` 3.8% + `@scure/bip39` 1.2% + `abitype` 1.1%），另有 `@reown/appkit-*` ~3.7%。本 map 的包体积档议题（`expo-image` / 图表库 / 组件 kit）合计量级远小于这一块。是否值得单开一张「钱包栈体积与按需加载」的效率票，交大佬定。
- `@formatjs/intl-getcanonicallocales` 474.5 KiB / 2 个模块——polyfill 体积可疑，值得核一次 Hermes 是否已自带（`Intl` 在新版 Hermes 上支持面已扩）。

---

## 八、引证

**Expo 官方**
- 包体积分析与 Expo Atlas（`EXPO_ATLAS=true`、`.expo/atlas.jsonl` 按机密源码对待）：<https://docs.expo.dev/guides/analyzing-bundles/>
- `expo-observe` SDK 参考（安装、`ObserveRoot` / `markInteractive()` / `logEvent()` / `reportError()`、Android+iOS+tvOS、不支持 Expo Go、可发自建 OTEL）：<https://docs.expo.dev/versions/latest/sdk/observe/>
- EAS Observe 指标定义（cold / warm launch、bundle load、TTR、TTI、navigation 指标 SDK 56+、memory warnings SDK 57+ iOS-only）：<https://docs.expo.dev/eas/observe/reference/metrics/>

**React Native 官方**
- Performance（Perf Monitor、systrace、「务必在 release build 测性能」）：<https://reactnative.dev/docs/performance>

**Apple 官方**（经 `tooling/mobile-performance/README.md` 继承）
- Improving app responsiveness（hitch 应在真机测，模拟器只能作辅助）：<https://developer.apple.com/documentation/xcode/improving-app-responsiveness>
- Measuring power use with Power Profiler（充电时 overall system power 显示为 0）：<https://developer.apple.com/documentation/xcode/measuring-your-app-s-power-use-with-power-profiler>

**本仓实测（2026-09-11）**
- SDK 57 pin 表：`npm pack expo@57.0.21` → `package/bundledNativeModules.json`，`expo-observe => ~57.0.20`
- Flashlight 维护状态：`npm view @perf-profiler/android time.modified` = `2024-07-17T16:52:07.496Z`；`@perf-profiler/profiler` 同日；`@perf-profiler/flashlight` 404
- 设备清单：`xcrun devicectl list devices` = 一台 iPhone 16（iPhone17,3）physical/paired；`emulator -list-avds` = `Medium_Phone_API_36`；`which maestro` = 空
- 包体积与归因：见 §5
