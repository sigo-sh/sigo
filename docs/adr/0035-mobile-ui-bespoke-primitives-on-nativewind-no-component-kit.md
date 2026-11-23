---
status: accepted
date: 2026-06-21
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0047-mobile-trade-form-sheets-native-formsheet-routes
  - 0114-mobile-theme-preference-and-single-token-source
  - 0121-mobile-component-layer-rn-primitives-as-behavior-source-no-rnr-registry
  - 0126-mobile-third-party-dependency-admission-criteria-and-first-batch
  - 0175-mobile-sheets-native-true-sheet-single-host
  - 0331-two-shell-convergence-mirror-logic-in-context-headless-and-symmetric-feature-tree
codified_in: []
---

# 移动端 UI = 自建原语（NativeWind）+ 单一行为库，不引 RN 组件 kit

> ⚠️ 路径注记：本文中的旧壳路径（`apps/web/src/app/*` / `apps/mobile/src/{auth,components,…}` 等）已按 [ADR-0053](./0053-shell-directory-structure-role-buckets.md) 目录重排——换算见其「路径追溯」表；正文保持历史原貌不改写。

{NOTE_TEXT}

## Status

accepted（2026-06-21，移动端 UI 组件库选型 grilling 产出）。承接 [ADR-0033](./0033-native-mobile-app-react-native-reusing-react-free-core.md)（RN+Expo 壳）、[ADR-0034](./0034-platform-neutral-default-export-headless-and-web-subpath.md)（headless 复用边界），落地其遗留的「样式地基另案」。

> ⚠️ **部分 superseded by [ADR-0114](./0114-mobile-theme-preference-and-single-token-source.md)**（2026-09-05）：**只取代决策 5 的「纯 dark；light 主题暂缓」这半条**——原生 App 现提供持久化的 System / Light / Dark，light 档与 dark 档 key 完全对称。决策 5 的其余部分不变：token 命名仍以 web `theme.css` 为权威、`long/short` 沿用仓库现名、**色盲(cb) scheme 继续暂缓**。本 ADR 的决策本体（自建视觉原语 / 不引组件 kit / `@gorhom/bottom-sheet`）完全不动；决策 5 提到的 `colors.ts` 模块已被 `src/platform/theme/palette.ts`（两档对称、className 与 imperative 共用的单一真相源）取代。

> ⚠️ **部分 superseded by [ADR-0121](./0121-mobile-component-layer-rn-primitives-as-behavior-source-no-rnr-registry.md)**（2026-09-11）：**只取代决策 3 的判据表述**——原判据「纯行为原语才值得引，预置视觉 kit 一律不引」判的是**运行时包**，射不到 shadcn 式 **copy-paste registry**（`react-native-reusables`）这个形态。新判据改问「**它把什么带进这个仓**」（拖尾运行时依赖 + token 词汇 + 构建配置），并把 **`@rn-primitives/*` 升格为批准的行为原语来源**（与 `@gorhom/bottom-sheet` / `react-native-pager-view` 同级，三条准入判据见 ADR-0121 决策 2）。**本 ADR 的决策本体（自建视觉原语 / 不引组件 kit）在 Expo SDK 57 基线上重新举证后维持并被强化**；决策 3 里「唯一现引的是 gorhom」那句枚举早已由下方 SIGLA-604 注记扩充。另：本 ADR 原文说的「14 原语」是 2026-06 快照，今天实际 **25 个**（权威清单 `src/ui/index.ts`）。

> 注记（2026-09-11，SIGLA-617）：§Considered Options 划出的两个另案之一——**「K 线/深度图（webview-TradingView vs 原生 chart 库，独立 spike/issue）」——已由 [ADR-0120](./0120-mobile-chart-two-axes-handrolled-svg-and-webview-tradingview.md) 落定**：维持 `react-native-webview` + vendored TradingView Advanced Charts（RN 原生候选在 indicator 与 drawing 两项上均为零，且 TradingView 官方不提供 native SDK）。**另案之二「长列表性能（`@shopify/flash-list` vs `FlatList`，先 FlatList，卡了再上）」仍开着**，归 [SIGLA-610](https://linear.app/forsigner/issue/SIGLA-610)。本 ADR 的决策本体不受影响。

> 注记（2026-09-12，SIGLA-610）：**另案之二已由 [ADR-0124](./0124-mobile-list-layer-flashlist-v2-as-single-virtualization-primitive.md) 落定** —— 引 `@shopify/flash-list` v2 作为唯一虚拟化原语、裸 `FlatList` 归零并上 ESLint 闸。🔴 **原文「先 FlatList，卡了再上」这条策略本身被推翻**：它要求 review 时知道运行时行数，而本仓实证全仓最长的 9,465 行列表被三处盘点同时漏掉 ⇒ 按行数自判不可执行，改为不分档全换。§Considered Options 划出的两个另案至此**全部闭合**，本 ADR 的决策本体仍不受影响。

> ⚠️ **（已回滚：[ADR-0176](./0176-mobile-sheets-back-to-gorhom-with-public-config-fixes.md) 回到 gorhom）决策 3 的 sheet 底座曾部分 superseded by [ADR-0175](./0175-mobile-sheets-native-true-sheet-single-host.md)（2026-10-16）**：`@gorhom/bottom-sheet` 退役，底座换原生 `@lodev09/react-native-true-sheet`。本 ADR 当年否决它的理由「原生 sheet 长相受系统约束、牺牲设计保真」对 3.x 不成立（`backgroundColor` / `cornerRadius` / `grabberOptions` 均可定制），剩余偏差（系统 dimming、iOS 26 外观）列在 ADR-0175 决策 6。

> 注记（2026-09-11，SIGLA-604）：决策 3 的「行为原语按需、surgical 引入」现有**第二个**落地件——`react-native-pager-view`（`src/ui/SwipeTabs`，同级面板型 tab 的横滑身）。决策本体不动，只是决策 3 里「唯一现引的是 `@gorhom/bottom-sheet`」这句枚举不再是全集；判据仍是「纯行为原语才值得引，预置视觉 kit 一律不引」。

> 注记（2026-06-22）：本 ADR §背景/§Considered Options 引述的「NativeWind v5-preview」**样式引擎版本前置**已被 [ADR-0037](./0037-mobile-styling-engine-nativewind-v4-tailwind-v3.md) 调整为 **NativeWind v4 stable + Tailwind v3**（v5-preview 工具链无法编译 Tailwind v4 输出，设备实证）。本 ADR 的**决策本体不变**——自建视觉原语 / 不引组件 kit / `@gorhom/bottom-sheet`，在 v4 下照常成立。

## 背景

`apps/mobile` 的样式引擎已定（**NativeWind v5-preview** + 平台中立 TS token `src/theme/colors.ts`，源自 web `theme.css`；ADR-0033 §Consequences 的「样式地基另案」+ issue 02）。现要回答：**RN 有没有组件库、本项目要不要引一个。**

关键约束来自设计稿 `docs/design-system/mockups/Hyperliquid-builder-App/src/ui.jsx`：它是一套 **~14 个强专属的交易盘视觉原语**（`Btn/Card/Segmented/Chip/Tag/Toggle/Stepper/PercentSlider/Row/Sheet/BottomNav/Header`），填充面、无边框、品牌青、JetBrains Mono 数字——**不是** Material/iOS 通用控件，且其中绝大多数是「视觉无行为」的（本质 `View+Text+Pressable+className`）。web 侧 `@sigla/uikit`（shadcn/Radix，DOM 强绑定）**不可被 RN 消费**，故 mobile 必须有自己的原语层，问题只是「自建 vs 引库」。

RN 组件库分三类，逐类核对契合度：样式引擎（Tamagui/Unistyles）—— 已选 NativeWind，Tamagui 自带编译器冲突；预置视觉组件（RN Paper/NativeBase/RN Elements）—— 自带观感会与专属设计打架；shadcn 式 copy-in（RN Reusables/gluestack-ui v2）—— 可当种子但对「视觉无行为」原语是净负；纯行为原语（@gorhom/bottom-sheet 等）—— 真正值得引。

## 决策

1. **不引入任何「预置视觉组件 kit」**（RN Paper/NativeBase/gluestack 默认主题等）。设计稿专属度过高，引 opinionated kit = 要么大面积覆写其样式（净负：既背库 API 又没省改皮的活），要么妥协设计稿。
2. **视觉原语 100% 自建**（NativeWind `className`，对齐 mockup `ui.jsx`）。`Btn/Card/Chip/Tag/Row/Segmented/Stepper/Toggle` 等「视觉无行为」原语手写即几十行；RN Reusables/gluestack **只作读源码参考，不引为依赖**。沿用现有 `Section`/`Stat`（`apps/mobile/src/components/account/`）的写法。
3. **行为原语按需、surgical 引入**：唯一现引的是 **`@gorhom/bottom-sheet`**（+ 其 peer **`react-native-gesture-handler`**，本仓库尚未装）——对应 mockup 的 `Sheet`（mobile 主交互容器：下单/转账/picker）。选 @gorhom（JS 驱动、对 handle/圆角/动画 100% 像素可控）而非 `@lodev09/react-native-true-sheet`（原生 sheet、长相受约束），理由 = 设计保真 > 原生手感。`PercentSlider` 用 gesture-handler+reanimated **手写**，不引 slider 库。
4. **物理落点 = `apps/mobile/src/ui/`**（本地原语层，与 `components/` 业务组件分开）。当前**唯一消费方是 `apps/mobile`**（RN 原语不可能被 `apps/web` 或响应式 web 消费），按 YAGNI 不建包；待出现**第二个 RN 消费方**再抽 `packages/mobile-uikit`（`@sigla/mobile-uikit`，与 web `@sigla/uikit` 对称）。
5. **token：补子集、theme.css 为命名权威**。把原语实际依赖、现 `colors.ts` 尚缺的 ~tier（`surface2/surfaceHi`、`text2/text3`、`upDim/downDim`、`scrim/shadow/hair`）补齐，**纯 dark**；light 主题 + 色盲(cb) scheme 暂缓（mockup 有但非已验证产品需求）。命名仍**以 web `theme.css` 为 source of truth**、mockup 仅作视觉参考：web 已有等价的复用（`muted-foreground`≈`text2`），web 确实缺的多级 tier 顺势补进 theme.css 保同源（别 fork 成 mockup 词汇），`long/short` 沿用仓库现名不改 `up/down`。

## Considered Options

- **预置视觉 kit（RN Paper / NativeBase / RN Elements）** — 否。自带 Material/iOS 观感，覆写到专属设计 = 净负收益；NativeBase 已停更。
- **Tamagui / Unistyles（样式引擎类）** — 否。已选 NativeWind v5；Tamagui 自带编译器与之冲突。
- **shadcn 式种子 copy-in（RN Reusables / gluestack-ui v2）** — 否（作依赖）。和 web uikit 同血统（shadcn），但其价值在 `@rn-primitives` 的 a11y/焦点/浮层行为；mobile 的 Select/Dropdown/Dialog 多被 bottom Sheet 取代，「视觉无行为」原语引它是净负。**保留为读源码参考**；若未来 mobile 真长出 Select/Dropdown/Tooltip 浮层族，可重启评估。
- **true-sheet（原生 bottom sheet）** — 否。原生手感好但长相受 `UISheetPresentationController` 约束，与「100% 对齐设计稿」摩擦。
- **直接建 `packages/mobile-uikit` 包 / 扩 `@sigla/uikit` 加 `.native` 跨端单包** — 否。前者为不存在的第二消费方先付包开销（违最小变更）；后者把干净的 web shadcn/Radix 包拖进 RN 兼容泥潭。

## Consequences

- **新依赖**：`@gorhom/bottom-sheet` + `react-native-gesture-handler`（peer，须装 + iOS prebuild 重跑）；二者均跑在已装的 `react-native-reanimated`/`react-native-worklets` 上。
- **划出本决策之外、各自单列**：长列表性能（`@shopify/flash-list` vs `FlatList`，先 FlatList，卡了再上）；K 线/深度图（webview-TradingView vs 原生 chart 库，独立 spike/issue）。二者均**不**属于「要不要引 UI 组件库」。
- **token 升级路线不变**：`colors.ts` 仍按 ADR-0033 既定——待样式方案 stable 再升级为 web+mobile 共享包并由其生成 web CSS 变量；本 ADR 只在该模块内补 dark tier，不改路线。
- **后续若反转**（引入 shadcn 种子或浮层库）触发条件已写明：mobile 长出 Select/Dropdown/Dialog/Tooltip 浮层族。
