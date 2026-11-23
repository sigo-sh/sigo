---
status: accepted
date: 2026-09-12
supersedes: []
amends:
  - 0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit
superseded_by: []
amended_by:
  - 0177-mobile-built-in-wallet-native-key-vault-and-unified-agent-signing
codified_in: []
---

# 移动端第三方依赖准入判据与首批引入清单（总 ADR）

## Status

accepted（2026-09-12，wayfinder map [SIGLA-606](https://linear.app/forsigner/issue/SIGLA-606) 的收口票 [SIGLA-619](https://linear.app/forsigner/issue/SIGLA-619) 产出）。**本 ADR 落地即关闭该 map。**

决策 2「第③态的登记载体」的条目 schema **部分 Superseded by [ADR-0177](./0177-mobile-built-in-wallet-native-key-vault-and-unified-agent-signing.md)** 决策 7：登记表扩 `ecosystem` / `status` / `version` 字段，`expo-matrix-guard` 判据 3 只适用于 npm 条目（Rust crate / gradle / 构建工具不进 `package.json`）。六判据、三态与证据标准不变。

这是 map 的**总 ADR**：它不重复各分题的论证，只做三件事——把**判据**与**证据标准**写成可引用的条文、把 **14 张决策票的结论收成一张清单**、把**判据⑥ 第③态的条文留白补齐**。每条结论的论证在各自的 ADR 或决策票里，本文只给一句话 + 出处。

**本 map 共产出 7 份 ADR**（不是 Destination 原计划的 3 份）：

| ADR | 题 | 出处票 | 与既有 ADR 的关系 |
| -- | -- | -- | -- |
| [0120](./0120-mobile-chart-two-axes-handrolled-svg-and-webview-tradingview.md) | 图表两轴 | SIGLA-617 | **部分 supersede ADR-0040**（只取代「反转触发条件」一条） |
| [0121](./0121-mobile-component-layer-rn-primitives-as-behavior-source-no-rnr-registry.md) | 组件层 | SIGLA-614 | **部分 supersede ADR-0035**（只取代决策 3 的判据表述） |
| [0122](./0122-mobile-animation-layer-bare-reanimated-4-with-css-animations-no-declarative-wrapper.md) | 动画层 | SIGLA-640 | 不 supersede |
| [0123](./0123-mobile-image-layer-expo-image-replaces-bare-rn-image.md) | 图片层 | SIGLA-612 | 不 supersede |
| [0124](./0124-mobile-list-layer-flashlist-v2-as-single-virtualization-primitive.md) | 列表层 | SIGLA-610 | 不 supersede；**落定 ADR-0035 §Considered Options 另案之二** |
| [0125](./0125-mobile-storage-layer-expo-sqlite-kv-store-replaces-async-storage.md) | 存储层 | SIGLA-611 → 本票裁定 | 不 supersede |
| **0126（本文）** | 准入判据 + 首批清单 | SIGLA-619 | 不 supersede |

原计划的三份里，「①准入判据+清单」= 本文，「②组件层」= 0121，「③图表底座」= 0120。多出的四份是分题各自够格独立成文——**这本身是 map 的产出之一**：题面预估的「一份 ADR 盖多轴」在 0122 / 0123 / 0124 / 0125 上都不成立。

## 基线

🔒 **本 ADR 的每一个版本号都以 Expo SDK 58 / RN 0.88.0 矩阵为准**（[SIGLA-1694](https://linear.app/forsigner/issue/SIGLA-1694) 升级时按 SDK 58 重判过一遍判据⑥；此前基线是 SDK 57 / RN 0.86.3，由 [SIGLA-625](https://linear.app/forsigner/issue/SIGLA-625) 裁定、[SIGLA-629](https://linear.app/forsigner/issue/SIGLA-629) 落地）。下文论证段落里的「SDK 57」是当时举证的语境，不是现行版本。

🔴 **基线本身是这份 ADR 的一部分**：625 的裁决是「**先升再定案**」——614 / 617 的剩余疑点纸面答不了，纸面定案会产出一份自己都不敢引用的 ADR。后续所有决策都是在 SDK 57 上重新举证的，615 / 613 的部分结论因此被推翻（`victory-native` 的硬红与 Skia 天花板双双消失、RNR 的判据⑥ 无解消失）。

## 决策

### 决策 1：准入六判据（全过才准入）

> 引入任何第三方运行时依赖前，逐条过下面六条。**六条全过才准入**，任一不过即否决——不设「虽然④不过但很好用」这种例外（先例：`moti` / Flashlight / `tailwindcss-animate` / `@stacklatte/chart-core` 四条都是判据④ 单条否决）。
>
> 1. **New Architecture（Fabric / TurboModule）官方支持。**
> 2. **Expo config plugin 可用，或纯 JS**——不破 prebuild 流程。
> 3. **iOS + Android 双端对等。**
> 4. **近 12 个月有维护活动。**
> 5. **可退出**——替换成本能估出来。
> 6. **该库不得成为升 Expo SDK 的单点阻塞**（三态，见决策 2）。

三条使用说明，都是本 map 实测出来的：

- 🔴 **判据④ 判的是「本仓实装的那条版本线」，不是包名。** 先例：`@react-native-async-storage/async-storage` 的包整体很活跃（3.x 在 2026 年发了 6 版），但矩阵钉、本仓实装的 **2.x 线最后发版 2025-06-05，15 个月零 backport** ⇒ 判据④ 不过（ADR-0125）。只看 npm 主页会得出相反结论。
- **判据④ 不过 ⇒ 直接否决，不走「写成复核触发条件」那条通道。** 反例边界：`@shopify/react-native-skia` 判据④ 仍黄（持续发版，只是单个 issue 卡着）⇒ 写复核条件；`moti` 是 `pushed_at` 停、npm 停、维护者对核心阻塞的唯一回复停在一年前 ⇒ 直接否决（ADR-0122）。**区别是「还在发版但某条没修」vs「整条线停了」。**
- **判据⑤ 要同时估「进」和「退」。** 本 map 多次出现退比进便宜（没用到候选独有能力 ⇒ 退出不重写业务逻辑），也出现过退出成本硬红（`victory-native` 会让 25 条 vitest 全变死代码 ⇒ ADR-0120 据此否决）。

### 决策 2：判据⑥ 的三态，与第③态的登记载体

三态措辞承 [SIGLA-620](https://linear.app/forsigner/issue/SIGLA-620)（逐字）：

> **⑥ 该库不得成为升 Expo SDK 的单点阻塞。** Expo 矩阵 pin 是**证据**，不是规则。按三态分别处理：
>
> - **① 在矩阵内且版本对齐** —— 直接过，无需举证。
> - **② 在矩阵内但故意脱钉** —— 必须同时满足：(i) 在 `apps/mobile/package.json` 的 `expo.install.exclude` 登记；(ii) 写明脱钉理由；(iii) 写明升 Expo SDK 时的复核触发条件。
> - **③ 矩阵无收录** —— 矩阵不提供证据，改由判据 ①（New Architecture）②（config plugin / 纯 JS）④（维护活跃）**独立举证**，并同样登记复核触发条件。

620 之所以改写成三态，是因为二分法与现实对不上：本仓 75 条依赖实测 **32 在矩阵内 / 56 不在 / 5 条在矩阵内但已脱钉**——56 条落在原判据无法评价的第三态。

#### 🔴 补齐条文留白：第③态的登记载体

620 对第③态只说「同样登记复核触发条件」，**没定登记在哪**。SIGLA-611 实测指出 `expo.install.exclude` 对第③态**无机器意义**（矩阵里本就没有的包，`expo install` 不会改写它的版本，写进去不生效）。本 ADR 补齐：

> **第③态登记在 `apps/mobile/dependency-admissions.jsonc`**，每条一个对象：`{ package, tier, reason, reviewTrigger, adr }`。第②态**两处都要登记**——`expo.install.exclude` 管机器行为，登记表管理由与复核条件。
>
> 由 [SIGLA-627](https://linear.app/forsigner/issue/SIGLA-627) 的 `scripts/expo-matrix-guard.mjs` 守三条：
> 1. 每个 `tier: 2` 的包必须同时出现在 `expo.install.exclude`；
> 2. 每个**矩阵无收录的运行时依赖**必须在登记表里有 `tier: 3` 条目；
> 3. 登记表里的包必须仍在 `package.json` 内（防表随包一起烂掉）。
>
> 🔒 **不许加豁免既存白名单**（627 票面原话）——存量三态登记是该票的活，不是靠白名单绕过。
>
> 非 npm 条目（cargo / gradle / cocoapods / build-tool，ADR-0177 决策 7）与 `apps/mobile/modules/*` 原生构建清单的一致性另由 `scripts/native-dependency-admissions.mjs` 守（SIGLA-1490，挂 `pnpm arch:audit`）：构建清单里的依赖必须有登记、登记必须仍在构建清单且版本线一致、进了构建清单即须 `admitted` 并带判据 ①～⑤ 逐条举证。

### 决策 3：证据标准

> **权威源序**：Expo 官方 docs > React Native 官方 docs > 库官方 docs > npm / GitHub 指标 > 社区文章。
>
> 每条准入结论**必须附具体文档 URL**（照根宪法对 HL 官方文档那条的规矩办）。
>
> 🔒 **性能类主张必须附本仓实测数字，不接受引用第三方 benchmark。**

这条在本 map 里被实际执行过，留下三条可引用的先例：

- **MMKV 的「~30x faster than AsyncStorage」被拒作论据**——出自第三方 benchmark 仓库（ADR-0125）。
- **Expo 官方博客的「FlashList 是 95% 的 app 该用的列表组件」只当线索不当依据**——该文发表于 FlashList v2 与 Legend List 1.0 之前，全文未提后者（ADR-0124）。
- **ADR-0120 明写「本 ADR 不含任何性能主张」**，因为大佬拍板不等 SIGLA-632 的实测，性能疑点全部转写成复核触发条件。

🔴 **一条同样要遵守的反向纪律**：结论不能建立在没测的东西上，**也不能假装测过**。本 map 的 Android 运行时基线是**结构性留白**（SIGLA-609 §4.4 大佬裁定）⇒ map Notes 里「低端 Android 兑现最明显」这条排序依据**本轮全程无实测支撑**，610 / 611 / 612 的收益主张一律不得建立在它上面。

### 决策 4：首批引入清单

#### 4.1 引（新增运行时依赖，15 条）

| 包 | 版本 | 判据⑥ | 一句话结论 | 出处 | 实现票 |
| -- | -- | -- | -- | -- | -- |
| `@sentry/react-native` | `8.26.x` | 🟠 **②态**（SDK 57 矩阵 `~7.11.0`，**结构性滞后一个 major**；SDK 58 矩阵已抬到 `~8.28.0`，实装时按 ①态取矩阵版本） | 崩溃与错误遥测；Bugsnag / Crashlytics 双双出局。🔴 `annotateReactComponents` 必须关，官方 Expo 示例的 `sendDefaultPii: true` 照抄即事故 | [607](https://linear.app/forsigner/issue/SIGLA-607) + [620](https://linear.app/forsigner/issue/SIGLA-620) | [626](https://linear.app/forsigner/issue/SIGLA-626) |
| `expo-updates`（EAS Update） | `~58.0.21` | ①态 | OTA 合规可接（ADPLA §3.3.1(B) 为 interpreted code 开口）。🔴 `runtimeVersion` **反直觉地选 `appVersion` 而非官方推荐的 `fingerprint`**；production 一律 `--rollout-percentage 10` 起步；**OTA 不是 kill switch** | [608](https://linear.app/forsigner/issue/SIGLA-608) | [669](https://linear.app/forsigner/issue/SIGLA-669) |
| `expo-observe` | `~58.0.16` | ①态 | 本地启动度量（cold launch / bundle load / TTR / TTI）。🔴 **只作本地度量**，`reportError()` 与 JS error 记录一律不启用 | [609](https://linear.app/forsigner/issue/SIGLA-609) | [632](https://linear.app/forsigner/issue/SIGLA-632) |
| `@rn-primitives/*`（按需，逐个） | — | ③态 | **升格为批准的行为原语来源**（与 sheet 底座 / pager-view 同级；sheet 底座 SIGLA-1918 起为 TrueSheet），三条准入判据见 ADR-0121 决策 2。🔒 **只收行为层，不抄 registry 样式层** | [614](https://linear.app/forsigner/issue/SIGLA-614) / ADR-0121 | [639](https://linear.app/forsigner/issue/SIGLA-639) |
| `react-native-keyboard-controller` | 矩阵 `1.22.7` | ①态 | **只治非-sheet 的全屏表单（Android）与 Bot 对话屏**；iOS 全屏表单自 [ADR-0253](./0253-mobile-ios-form-keyboard-native-insets-and-swiftui-host-door.md) 改走 RN 原生 `automaticallyAdjustKeyboardInsets`；原生 sheet 内避让归 TrueSheet 自己（ADR-0233），再接会双重避让（原理由「碰 gorhom sheet 撞两个 open issue」随 gorhom 退役失效） | [618](https://linear.app/forsigner/issue/SIGLA-618)① | [639](https://linear.app/forsigner/issue/SIGLA-639) |
| `expo-haptics` | `~58.0.7` | ①态 | 三条铁律：只对用户自己动作的**结果**震 / 绝不对 WS 推送震 / 一次动作只震一次。前置三件套（单一门面 + Preferences 开关 + 白名单表）必须同批落 | [618](https://linear.app/forsigner/issue/SIGLA-618)② | [641](https://linear.app/forsigner/issue/SIGLA-641) |
| `sonner-native` | `0.27.0` | ③态（①②④ 独立举证过） | 自建 toast 退役。**零新增原生依赖 + 零传递依赖**，六条 peer 在 SDK 57 / SDK 58 上均全满足（58：gesture-handler 3.3 ≥2.28、reanimated 4.7.1、worklets 0.13.0、screens 4.30、safe-area 5.10、svg 15.16）。🔴 iOS 默认包 `FullWindowOverlay` = ADR-0063 判出局的那个，取值须双平台实测后定 | [621](https://linear.app/forsigner/issue/SIGLA-621) | [623](https://linear.app/forsigner/issue/SIGLA-623) |
| `expo-image` | `~58.0.17` | ①态 | 全量替换 3 处裸 RN `Image`，显式 `memory-disk`，关掉 libdav1d。🔴 真理由是「不传 `cache` 在 Android 等于 `noStore()`」与「iOS `RCTImageCache` 回前台全部重解码」，不是票面的「没有缓存层」（后者为假） | [612](https://linear.app/forsigner/issue/SIGLA-612) / ADR-0123 | [651](https://linear.app/forsigner/issue/SIGLA-651) / [652](https://linear.app/forsigner/issue/SIGLA-652) / [653](https://linear.app/forsigner/issue/SIGLA-653) |
| `@shopify/flash-list` | `2.3.2` | ①态（SDK 58 矩阵 pin `2.3.2`；SDK 57 时矩阵 `2.0.2`、落后 13 个月 / 9 release，按 ②态脱钉，ADR-0124 复核条件 1 于 SIGLA-1694 触发后撤 exclude） | **唯一虚拟化原语**，裸 `FlatList` 归零 + ESLint 闸，**不按行数分档** | [610](https://linear.app/forsigner/issue/SIGLA-610) / ADR-0124 | [663](https://linear.app/forsigner/issue/SIGLA-663) / [664](https://linear.app/forsigner/issue/SIGLA-664) / [665](https://linear.app/forsigner/issue/SIGLA-665) |
| `expo-sqlite`（用 `expo-sqlite/kv-store`） | `~58.0.14` | ①态 | 取代 AsyncStorage（后者实装线 15 个月零发版，判据④ 不过）。同步 API **只在一处用**，不为同步去动跨 context 与第三方契约 | [611](https://linear.app/forsigner/issue/SIGLA-611) → 本票 / ADR-0125 | [667](https://linear.app/forsigner/issue/SIGLA-667) / [668](https://linear.app/forsigner/issue/SIGLA-668) 🆕 |
| `expo-web-browser` | `~58.0.7` | ①态（与 SDK 58 `bundledNativeModules.json` 对齐；此前已是 Privy / wagmi 链上的可选传递依赖，锁文件同版本） | Bot 回答的网页来源一律经系统内置浏览器（SFSafariViewController / Custom Tabs）打开，地址栏常显（`enableBarCollapsing: false`）；不自建 WebView。原生模块，**引入需重编 native** | [1649](https://linear.app/forsigner/issue/SIGLA-1649) | [1659](https://linear.app/forsigner/issue/SIGLA-1659) |
| `@expo/ui` | `~58.0.24` | ①态（与 SDK 58 `bundledNativeModules.json` 对齐；此前已是锁文件里的传递依赖） | iOS 系统原生 pull-down 菜单（SwiftUI `Menu` + inline `Picker`）与长按上下文菜单（SwiftUI `ContextMenu`，带 preview / destructive），只经 `src/ui` 的 `Menu` / `ContextMenu` 两个原语用，Android 退化 `ChoiceSheet`。🔴 **票面原定的 `zeego` 判据④ 否决**：3.0.6 最后发版 2025-03-21，其精确钉的 peer `react-native-ios-context-menu` 3.1.0 / `react-native-ios-utilities` 5.1.2 / `@react-native-menu/menu` 1.2.2 均超 12 个月零发版。原生模块，**引入需重编 native** | [1677](https://linear.app/forsigner/issue/SIGLA-1677) | [1677](https://linear.app/forsigner/issue/SIGLA-1677) |
| `@react-native-community/datetimepicker` | `9.2.1` | ①态（钉 SDK 58 矩阵版本；比矩阵新的 npm 版本不跟，跟了即 ②态脱钉） | iOS compact `UIDatePicker`（`TimePicker` 原语），Android 走 `DateTimePickerAndroid.open` 系统对话框。原生模块，**引入需重编 native** | [1677](https://linear.app/forsigner/issue/SIGLA-1677) | [1677](https://linear.app/forsigner/issue/SIGLA-1677) |
| `@expo/dom-webview` | `~58.0.2` | ①态（SDK 58 `bundledNativeModules.json` 收录；SDK 57 时是自动安装的传递 peer） | 不是新能力：SDK 58 的 `@expo/log-box`（expo 自带 dev 错误浮层）把它列为**必需** peer `^58.0.2`，而 `autoInstallPeers` 下锁文件粘在 SDK 57 时自动装的 `57.0.1`、pnpm 不会主动换代，`expo-doctor` 判版本不符。改为 mobile 显式声明矩阵版本，交给 `expo install` 管。本仓代码零 import | [1694](https://linear.app/forsigner/issue/SIGLA-1694) | [1694](https://linear.app/forsigner/issue/SIGLA-1694) |
| `expo-symbols` | `~58.0.4` | ①态（与 SDK 58 `bundledNativeModules.json` 逐字对齐；此前已是 expo-router 的可选 peer） | iOS 图标换 SF Symbols（ADR-0203 决策 8），**只经 `src/ui` 的 `Icon` 单门用**（`Icon.ios.tsx` 的 `SymbolView`；ESLint `ICON_SINGLE_DOOR_BANS` 守门），字形名经 `ui/foundation/iconName.ts` 单一映射表从 Ionicons 名对照。六判据：① Expo Module（`expo-modules-core`，JSI / TurboModule），[Expo Modules API](https://docs.expo.dev/modules/overview/) 即 New Architecture 原生；② 纯 autolinking、无 config plugin，`expo-module.config.json` 只声明 `SymbolModule`，prebuild 流程不变；③ 包本身两端可用（[官方文档](https://docs.expo.dev/versions/latest/sdk/symbols/)：iOS 原生 SF Symbols，Android / web 走 Material Symbols 字体的 JS 实现），本仓按 ADR-0203 决策 8 / 9 **刻意**在 Android 走 Ionicons——能力（画图标）两端对等、只是字形来源按平台分；🔴 与 `burnt` 的判据③ 否决不同：那是能力本身在 Android 缺席；④ 58.x 线 6 周内 5 版（58.0.0 · 2026-09-10 → 58.0.4 · 2026-10-03 = npm latest）；⑤ 退出成本低：删 `Icon.ios.tsx` 即全端回 Ionicons，另改两处直用 SF 名的点（`TabsLayout` 的 `sf`、`EmptyState` 的 `systemImage`）；⑥ ①态。类型依赖 `sf-symbols-typescript`（devDependency，只供映射表把值域收到 SF Symbols 4.2 = iOS 16.4 最低支持版本）不进运行时、不在本表。原生模块，**引入需重编 native** | [1692](https://linear.app/forsigner/issue/SIGLA-1692) | [1692](https://linear.app/forsigner/issue/SIGLA-1692) |
| `expo-document-picker` | `~58.0.4` | ①态（与 SDK 58 `bundledNativeModules.json` 逐字对齐） | 云电脑 composer 的附件入口（选任意类型文件：csv / json / md / txt / pdf / xlsx，规格 `docs/bot/computer.md` §3.5），**只经 `platform/bot/pickComputerFile.ts` 一扇门用**；系统文件选择器，不申请相册 / 文件权限。六判据：① Expo Module（`expo-modules-core`，New Architecture 原生）；② 纯 autolinking，config plugin 仅用于可选 iCloud 容器（本仓不用），prebuild 流程不变；③ iOS `UIDocumentPickerViewController` / Android `ACTION_OPEN_DOCUMENT` 两端对等；④ Expo SDK 58 核心包，随 SDK 发版；⑤ 退出成本低：删一个调用点 + 换回「只能选图片」的 `expo-image-picker`（能力降级，非重写业务）；⑥ ①态。原生模块，**引入需重编 native** | — | [2211](https://linear.app/forsigner/issue/SIGLA-2211) |
| `@lodev09/react-native-true-sheet` | `4.0.1`（精确钉，带原生 patch） | ③态（SDK 58 矩阵无收录；登记见 `apps/mobile/dependency-admissions.jsonc`） | **全仓唯一 bottom sheet 底座**（ADR-0233，SIGLA-1918 起），只经 `src/ui` 的 `Sheet` 门用（ESLint `TRUE_SHEET_SINGLE_DOOR_BAN`）；取代 `@gorhom/bottom-sheet` | ADR-0233 / [SIGLA-1907](https://linear.app/forsigner/issue/SIGLA-1907) | [1908](https://linear.app/forsigner/issue/SIGLA-1908)～[1918](https://linear.app/forsigner/issue/SIGLA-1918) |
| ~~`@gorhom/bottom-sheet`~~ | 已移除 | — | **SIGLA-1918 随 TrueSheet 迁移收口移除**（连同 `@gorhom/portal` 传递依赖与 `patches/@gorhom__bottom-sheet@5.2.14.patch`）。原记录：ADR-0035 / ADR-0063 / ADR-0176 的 sheet 底座；ESLint `GORHOM_RETIRED_BAN` 防回潮（无门） | ADR-0233 | [1918](https://linear.app/forsigner/issue/SIGLA-1918) |
| ~~`expo-build-properties`~~ | 已移除 | — | **SIGLA-1694 随 SDK 58 移除**：唯一用途 `ios.enableSceneSupport` 在 SDK 58 起为 no-op（prebuild 模板自带 `SceneDelegate` 与 `UIApplicationSceneManifest`），本依赖无其他用途。原记录：只为开 `ios.enableSceneSupport`——iOS 27 拦下未采用 UIScene 生命周期的 App，Xcode 27 编出的包启动即崩（`___UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption`） | [1686](https://linear.app/forsigner/issue/SIGLA-1686) | [1686](https://linear.app/forsigner/issue/SIGLA-1686) / [1694](https://linear.app/forsigner/issue/SIGLA-1694) |

#### 4.2 引「零依赖方案」（用内置或自建，4 条）

| 面 | 结论 | 出处 | 实现票 |
| -- | -- | -- | -- |
| 下拉刷新 | RN 内置 `RefreshControl`，只上 6 处；Trade / Chart / 所有 sheet 内列表**明确不给**（与 `enablePanDownToClose` 是同一手势） | [618](https://linear.app/forsigner/issue/SIGLA-618)③ | [642](https://linear.app/forsigner/issue/SIGLA-642) |
| 骨架屏 | **不引库**，~~用 NativeWind 已内置的 `animate-pulse`~~ → 改用 Reanimated 4 原生 CSS animation（[ADR-0150](./0150-mobile-animation-never-via-nativewind-css-interop.md)：`animate-pulse` 卸载不停，UI 线程泄漏，SIGLA-892）。2026 年没有一个 RN skeleton 库同时满足「活跃维护 + 官方支持 reanimated 4 + 不依赖无 Fabric 的 `react-native-linear-gradient`」。实测 54 处 `ActivityIndicator` 里只有 **9 处**该换骨架 | [618](https://linear.app/forsigner/issue/SIGLA-618)④ | [643](https://linear.app/forsigner/issue/SIGLA-643) |
| 图表手势读数 | **零依赖**：`percentSliderMath` 的 worklet 纯函数 + RNGH + Reanimated 4；命中测试抽纯函数 + vitest。**这同时是拒绝第三方库内置读数的理由**（其 `PriceText` / `DatetimeText` 接管金额格式化 ⇒ 破 `platform/format/` 单门 + 绕开「派生归读模型」） | [617](https://linear.app/forsigner/issue/SIGLA-617) / ADR-0120 | [634](https://linear.app/forsigner/issue/SIGLA-634) / [635](https://linear.app/forsigner/issue/SIGLA-635) / [636](https://linear.app/forsigner/issue/SIGLA-636) |
| 声明式动画 | **不引包装库**，裸 Reanimated 4 + **显式采纳 CSS animations 作为第一方声明式层**。不引的实质理由是「**没有值得抽象的重复**」：全仓 `withTiming` 2 处、`withSpring`/`withDecay`/`withRepeat`/`withSequence`/`withDelay` 各 0 | [640](https://linear.app/forsigner/issue/SIGLA-640) / ADR-0122 | [647](https://linear.app/forsigner/issue/SIGLA-647) / [648](https://linear.app/forsigner/issue/SIGLA-648) / [649](https://linear.app/forsigner/issue/SIGLA-649) / [650](https://linear.app/forsigner/issue/SIGLA-650) |

#### 4.3 维持现状（3 条）

| 面 | 结论 | 出处 |
| -- | -- | -- |
| 轻图底座 | 维持自建 `react-native-svg` 手搓。**不是默认继承 ADR-0040**：SDK 57 上候选集真的重开过（`victory-native` 与 Skia 的两条硬红双双消失），重开后仍维持，理由换成四条与 SDK 无关的 | [615](https://linear.app/forsigner/issue/SIGLA-615) / [617](https://linear.app/forsigner/issue/SIGLA-617) / ADR-0120 |
| K 线宿主 | 维持 `react-native-webview` + vendored TradingView，**并追认为正式决策**（此前无 ADR，只活在 PRD）。原生候选在 indicator（110 个内建）与 drawing（104 个 LineTool）两项上**都是完全的零**，且 TradingView 官方不提供 native SDK | [616](https://linear.app/forsigner/issue/SIGLA-616) / [617](https://linear.app/forsigner/issue/SIGLA-617) / ADR-0120 |
| 日期时间 | 维持纯 `Intl`。🔴 **locale 覆盖面上 `Intl` 严格优于候选**——本仓支持 `fil-PH` 而 date-fns 无 `fil`/`tl`、dayjs 只有 `tl-ph` ⇒ 引库 = 对 17 分之 1 的语言**确定性降级** | [638](https://linear.app/forsigner/issue/SIGLA-638) / [644](https://linear.app/forsigner/issue/SIGLA-644) |

#### 4.4 🔒 具名否决（记名是为了防重提；要翻案得先满足对应 ADR 的复核触发条件）

| 候选 | 否决的那一条 | 出处 |
| -- | -- | -- |
| Bugsnag | `@bugsnag/source-maps` 停更 2 年（判据④） | 607 |
| Firebase Crashlytics | 文档不提 Hermes symbolication + 拖整个 firebase SDK | 607 |
| Flashlight / `@perf-profiler/*` | 26 个月零更新（判据④）；`@perf-profiler/flashlight` 在 npm 404 | 609 |
| `react-native-reusables` **registry 源码** | 主题双源手工同步 / 强制 `inlineRem:16` 让 444+ className 尺寸漂移 / 21 个 shadcn token 撞 `palette.test.ts` 对齐闸。🔴 **行为层 `@rn-primitives/*` 是收的**，别混 | 613 / 614 / ADR-0121 |
| `tailwindcss-animate` | 2023-08-28 停更（判据④） | 613 |
| `@shopify/react-native-skia`（作轻图底座） | 引它是**净增** iOS +6MB / AAB +4MB / **全 ABI APK +41.3MB**，而 `react-native-svg` 有 4 处非图表消费方删不掉 ⇒ 优势面与需求面不重叠 | 615 / 617 / ADR-0120 |
| `victory-native` | 判据⑤ 硬红：25 条 vitest 全变死代码，`probabilityCurveMath` 咬合内核实测的 Polymarket 官方轴形态 | 615 / 617 |
| `react-native-wagmi-charts` | 🟠 **最强反对方，ADR-0120 单设复核条件，不许打包否掉**。挡住它的是测试资产、2 周龄、`snapToPoint` 每次 scrub 跨线程 `runOnJS` | 615 / 617 |
| `@stacklatte/chart-core` | 周下载 8 / 单人维护（判据④⑤） | 616 |
| `klinecharts` | canvas 库，落地 RN 仍必须 WebView ⇒ 换不掉宿主 | 616 |
| `burnt` | `expo-module.config.json` 是 `platforms:["ios"]`，**Android 根本没有原生模块**（判据③），且 18 个月未发版 | 618 |
| `react-native-toast-message` | 🔴 **没有队列**（`useToast.js:79` 逐字 `// TODO: use a queue`），而「白拿队列」是引它的唯一实质理由 | 621 |
| `moti` | 判据④ 硬否决（`pushed_at` / npm / 维护者回复三线全停）+ `framer-motion@^6.5.1` 硬 dependency 且 peer 只到 React 18 | 640 / ADR-0122 |
| `@legendapp/motion` | 判据⑥③态而**①官方零声明**（GitHub 搜 new architecture / fabric / reanimated → `total_count = 0`）、引擎是 RN 内置 `Animated`、**reduce-motion 零支持** | 640 / ADR-0122 |
| `dayjs` / `date-fns` | 🔴 locale 覆盖面**确定性降级**（无 `fil`）；dayjs 的 `timezone` 插件源码自己就是 `Intl.DateTimeFormat` 包装 ⇒ **是加一层不是替代** | 644 |
| `@formatjs/intl-relativetimeformat` | 217.5 KiB 换一个 mobile 零消费方的能力；相对时间走自写纯函数 + Lingui `plural()` | 644 |
| `@legendapp/list` | 判据⑥③态 + `remapProps` **完全不生效**（必须改 `cssInterop`）+ 两个未声明的传递依赖。🔴 **它的判据④ 是过的**，单人维护不是否决理由 | 610 / ADR-0124 |
| `react-native-mmkv` + `react-native-nitro-modules` | 判据①～⑤ 全过，但被 `expo-sqlite/kv-store` 在每条准入轴上支配：③态 ×2 · 破 Expo Go · 本仓由此成为 Nitro 首个使用者（多跟一条 `0.x` 线） | 611 → 本票 / ADR-0125 |

### 决策 5：雾区收口 —— 三条全部判出 map 射程

map 的 **Not yet specified** 三条，本票逐条判定**全部超出 destination**（「准入判据 + 该引哪些 RN 社区共识类库」），各自开票带走，**不再留雾**：

| 雾区条目 | 判定 | 理由 | 票 |
| -- | -- | -- | -- |
| **离线 / 弱网态** | 出 map 射程 | `@react-native-community/netinfo` **已装**，问题不是「引不引」而是「要不要成体系的离线态」——那是产品与实时内核的题。且它依赖遥测拿真实断线数据，而 Sentry 接入被大佬裁定暂缓 | [672](https://linear.app/forsigner/issue/SIGLA-672)（`ready-for-human`，blocked-by [626](https://linear.app/forsigner/issue/SIGLA-626)） |
| **钱包栈体积** | 出 map 射程 | SIGLA-609 实测 `viem`+`ox`+`@noble/curves`+`@scure/bip39`+`abitype` 占 JS 包 **22%**、`@reown/appkit-*` 另 ~3.7%——**比本 map 看过的任何一个候选库都大一个量级**，但它是**已准入依赖的按需加载**问题，不是准入问题 | [670](https://linear.app/forsigner/issue/SIGLA-670) |
| **Lingui 运行时复数栈** | 出 map 射程 | 644 删掉 238 KiB 后仍约 **539 KiB**，存在理由只有一条：Lingui 运行时要 `Intl.PluralRules` 而 Hermes 无原生实现。这是 **i18n 架构**（ADR-0012 / 0094 的地盘） | [671](https://linear.app/forsigner/issue/SIGLA-671) |

🔴 **第 2、3 条合起来是本 map 最大的一条自我批评**：map 在 10 个候选库上逐条过六判据，而**单是钱包栈就占 JS 包 22%，比全部候选加起来还大**。判据管的是「新东西进不进来」，没有任何一条管「已经进来的东西有多大」。**这是判据的结构性盲区**，本 ADR 记下来，不在此 map 修。

## Consequences

### 机器闸

| 闸 | 守什么 | 归属 |
| -- | -- | -- |
| `scripts/expo-matrix-guard.mjs` | 判据⑥ 三态登记（决策 2 的三条） | [627](https://linear.app/forsigner/issue/SIGLA-627) |
| ESLint `no-restricted-imports`（列表） | 裸 `FlatList` / `SectionList` / `VirtualizedList` | [665](https://linear.app/forsigner/issue/SIGLA-665) / ADR-0124 |
| ESLint 护栏（图片） | 裸 RN `Image` | [653](https://linear.app/forsigner/issue/SIGLA-653) / ADR-0123 |

🔒 **三道闸一律不许加白名单绕过。** 建闸的判据在 ADR-0124 决策 7 与 ADR-0122 里已经对照过：**迁移后归零 ⇒ 建闸守成果；一直是零且无迁移 ⇒ 不为假想失败模式建闸。**

### 🔴 全 map 未兑现 / 未实测的清单（交接用，不得被当成已完成）

1. **Android 运行时基线整体留白**（SIGLA-609 §4.4）。所有性能结论只有 iOS simulator 数字。
2. **Sentry 决策是「引」，但大佬裁定暂不接入**（SIGLA-609 结论 comment）⇒ [626](https://linear.app/forsigner/issue/SIGLA-626) 状态 Backlog，且**离线态那张票被它挡着**。
3. **实现票全部未开工**（629 是唯一 Done 的）。清单见 4.1 / 4.2 的「实现票」列，本票另补切 6 张（667 / 668 / 669 / 670 / 671 / 672）。
4. **`@rn-primitives/*` 一个都还没实际引入**——ADR-0121 批准的是「来源」，具体引哪个由三条准入判据逐个判。
5. **判据⑥ 存量三态登记未落地**（627），⇒ 决策 2 补的登记载体今天**还没有文件**。
6. 各 ADR 自带的「仍未实测」清单：0120（性能疑点全转复核条件）· 0123（前后台往返闪烁未验）· 0124（8 条）· 0125（性能零数字 + 数据迁移前提是假设）。

### 本 map 的方法论产出（比结论更耐用的部分）

1. 🔴 **票面前提的证伪率高得离谱。** 逐条记：「12 处 FlatList」实为 9 · 「19 处裸 Image」实为 3 · 「AsyncStorage 14 处」无一种口径对得上 · 「历史记录是长列表 + 分页」两条都假 · 「订单簿要测虚拟化」它根本不滚动 · 「本仓纯 dark 主题」假 · 「没有图片缓存层」四层都在 · 「14 个自建原语」实为 25。**开票时的现状描述一律当假设,不当事实。**
2. **最贵的东西往往不在题面里。** VaultTab 的 9,465 行列表、占包 22% 的钱包栈，两者都是在查别的东西时撞见的。
3. **「先升基线再定案」是对的**（625）。在旧基线上定案会产出一份自己都不敢引用的 ADR——615 / 613 的部分结论确实被新基线推翻了。
4. **判据是会撞现实的**（620：二分法 → 三态；本票：第③态无登记载体）。**判据本身也要有复核机制**，不能写完就当石板。
