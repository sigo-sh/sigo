# react-native-reusables（RNR）能力面与兼容性摸底 — SIGLA-613

> **票**：SIGLA-613（父票 SIGLA-606「mobile 第三方依赖准入判据与 RN 社区共识类库引入」）
> **性质**：纯摸底，**只产出事实与引证，不做「引不引」的裁决**（裁决归 SIGLA-614）。
> **调研日期**：2026-09-11。所有版本号 / 仓库状态均为当日现查，非训练记忆。
> **被测对象**：`founded-labs/react-native-reusables`（原 `mrzachnugent/react-native-reusables`），main HEAD = `2026-07-02T14:21:49Z`。
> **本仓基线**：Expo SDK 54 / RN 0.81.4 / React 19.1.0 / NativeWind 4.2.5 + Tailwind 3.4.17 / reanimated 4.1.1 + worklets 0.5.1 / gesture-handler 2.28 / react-native-screens 4.16.0 / react-native-svg 15.12.1 / @gorhom/bottom-sheet 5.2.14 / zustand 5.0.8。

---

## 1. 结论摘要（事实，不含裁决）

1. **RNR 不是运行时依赖，是 shadcn 式 copy-paste registry**：`npx @react-native-reusables/cli add <x>` 把 `.tsx` 源码抄进你自己的 `components/ui/`。源码所有权不丢，但**它抄进来的源码有运行时依赖**（见 §4）。
2. **样式引擎档位与本仓完全对齐**：RNR 现同时维护 **nativewind flavor（NativeWind v4 + Tailwind v3）** 与 **uniwind flavor（Uniwind + Tailwind v4）** 两套镜像组件。nativewind flavor 正是本仓 ADR-0037 的那一档 —— 这条是最大的正向事实。
3. **官方模板的版本基线比本仓高两档**：RNR 官方 template / registry 的 devDeps 钉在 **Expo SDK 56 / RN 0.85.3 / React 19.2.3 / reanimated 4.3.1 / worklets 0.8.3 / RNS 4.25.2**。本仓是 SDK 54 / RN 0.81.4 / React 19.1 / reanimated 4.1.1 / worklets 0.5.1 / RNS 4.16.0。**没有任何官方文档声明 RNR 对 Expo 54 的支持或不支持**；社区在 discussion #457 里问过 Expo 54，**无 maintainer 回复**。
4. **能力面互补度极高、重叠度极低**：RNR 的 32 个 UI 组件里，只有 `button / card / badge / switch(≈Toggle) / tabs(≈LineTabs) / separator / skeleton` 这 7 个与本仓 25 个自建原语在概念上重叠，且**视觉语义全部对不上**（RNR 是 shadcn new-york 通用观感，本仓是交易盘专属稿）。RNR **真正补的是浮层族**：Dialog / AlertDialog / Select / DropdownMenu / ContextMenu / Menubar / Popover / Tooltip / HoverCard / Accordion / Collapsible —— 这 11 个本仓一个都没有，且全是「手搓无障碍成本高」那一类。
5. **RNR 覆盖不到的缺口仍在**：**Toast 没有**（`@rn-primitives/toast` 存在但 RNR registry 不出 toast 组件）、**Slider 没有**、Table / BottomSheet / Form / DatePicker 都没有。本仓的 PercentSlider、SheetHost 族、交易语义原语（SideToggle / Tag / Coin / Row / Stepper / Sparkline / Blockie）RNR **零覆盖**。
6. 🔴 **与 ADR-0063 的正面冲突已确认**：RNR 自 2025-08 起把 **全部 portal 内容在 iOS 上包进 `react-native-screens` 的 `FullWindowOverlay`**（dialog / select / dropdown-menu / popover / tooltip 五个文件逐一实证）。而 ADR-0063 的纠偏结论写死：`FullWindowOverlay` 容器正是本仓「命令式 BottomSheetModal 崩/退后台」的两个真因之一，**RN0.81 + reanimated 4 新架构下已被本仓实测判出局**。
7. 🔴 **第二套 portal 机制引入**：RNR 浮层走 `@rn-primitives/portal`（zustand 模块级 store + `<PortalHost/>`），与 gorhom 的 `@gorhom/portal` 是**两套互不知情的 teleport**。它继承 host 处 context（与 ADR-0063 决策 3 同型的 context 丢失陷阱），且**同样吃 metro 双实例静默 no-op**（本仓已在 css-interop / valtio / gorhom 三处踩过这个坑）。
8. 🟠 **主题对接是硬摩擦，不是接线活**：RNR 的主题模型 = shadcn 的 21 个 token（`background/foreground/card/popover/primary/secondary/muted/accent/destructive/border/input/ring/radius/chart-1..5`）写在 `global.css` 的 `:root` / `.dark:root`，`darkMode: 'class'`，**外加一份手工同步的 `theme.ts`**。本仓 ADR-0114 / SIGLA-520 刚刚**废掉的**就是这个形态：颜色唯一真相源改为 `palette.ts` + NativeWind `vars()` 打在根 View，**刻意不依赖 NativeWind 的 colorScheme 解析**。RNR 组件源码里直接写着 `dark:bg-input/30`、`dark:border-input` 这类 variant —— 本仓既没有 `--input` 这个 token，`dark:` 这条解析链也被主动绕开了。
9. ⚠️ **两处任务书前提需订正**：(a)「设计稿纯 dark」已过期 —— ADR-0114 / ADR-0118 后本仓是 **System / Light / Dark 三档偏好、light/dark 两档 palette 完全对称**；(b) 本仓**已有 toast**（`src/screens/trade/feedback/TradeToastProvider.tsx`，trade 域 stub、挂在 root，不在 `src/ui/`）。

---

## 2. 兼容性：逐条过准入六判据

### 2.1 RNR 本体（copy-paste registry，非运行时包）

| # | 判据 | 判定 | 事实与引证 |
|---|---|---|---|
| 1 | New Architecture 官方支持 | 🟢 **过**（间接实证，无显式声明） | RNR 官方 template 钉 RN 0.85.3 + reanimated 4.3.1 + worklets 0.8.3。RN 0.82 起**不可能 opt out 新架构**（Expo SDK 54 changelog：「In React Native 0.82, it will no longer be possible to opt out of the New Architecture.」），reanimated 4「works only with the React Native New Architecture」。故 RNR 的运行基线天然就是新架构。**但 RNR 文档里没有一句显式的 New Arch 支持声明**。 |
| 2 | Expo config plugin 可用或纯 JS | 🟢 **过** | RNR 本体零原生代码、零 config plugin —— 抄进来的就是 `.tsx`。拖尾依赖里也没有需要 plugin 的（`react-native-screens` / `react-native-svg` 本仓已装）。安装指引只改 `metro.config.js`（`inlineRem: 16`）、`tailwind.config.js`、`global.css`、`tsconfig` paths。 |
| 3 | iOS + Android 双端对等 | 🟡 **基本过，但有平台分叉** | 组件内部大量 `Platform.select({ web: ... })`（web 专属 hover/focus-visible/aria）。iOS↔Android 的差异只有一处但很关键：`const FullWindowOverlay = Platform.OS === 'ios' ? RNFullWindowOverlay : React.Fragment` —— **iOS 走独立 UIWindow 层，Android 走裸 Fragment**，两端浮层的 z-order / 手势 / 与 native modal 的叠放语义**不对等**，需两端各自 QA。 |
| 4 | 近 12 个月有维护活动 | 🟢 **过** | main HEAD `2026-07-02`（约 2.3 个月前），1209 commits，8.65k star / 314 fork / 16 open issue，MIT，未 archive。2026-07-02 那批 commit 内容是「improve accessibility for all components that use a portal and reduce motion」——说明维护在动真章而非挂机。CLI latest `0.7.1`（2026-03-14）。 |
| 5 | 可退出 | 🟢 **过（本体）／🟡（拖尾）** | copy-paste 源码在自己仓里，删文件即退出，**无供应商锁**。但退出成本 ≠ 零：退出时要一并清掉 §4 的运行时拖尾（`@rn-primitives/*` + `lucide-react-native` + `cva/clsx/tailwind-merge`）与 `tailwind.config` / `global.css` 里为它加的 21 个 shadcn token。 |
| 6 | 在 Expo SDK 54 兼容矩阵内 | 🟠 **未证实，也未证伪** | **没有任何官方来源声明 RNR 的 Expo SDK 支持范围**。可用的事实只有：官方 template/registry 钉 Expo SDK 56 / RN 0.85；社区 discussion #457「Expo 54 是否影响 RNR」**无 maintainer 回复**，跟帖只有 NativeWind v5 / Tailwind v4 的抱怨（"It breaks with Tailwind v4"）。**反向的有利事实**：registry 的 nativewind flavor 依赖 `nativewind ^4.2.2` + `tailwindcss ^3.4.14`，与本仓 4.2.5 / 3.4.17 同档；组件源码用到的 API（reanimated `FadeIn/FadeOut/ReduceMotion`、RNS `FullWindowOverlay`、RN `Platform/Pressable`）在 RN 0.81 / reanimated 4.1 时代均已存在。**结论：要过判据 6 只能靠 spike 实测，文档给不出答案。** |

**React 19 + React Compiler**（判据外、但票面点名）：🟢 无摩擦迹象。抄进来的 32 个组件源码里 **零 `React.memo` / 零 `useMemo` / 零 `useCallback` / 零 `forwardRef`**（已用 React 19 的 ref-as-prop），与本仓「React Compiler 已开、禁手动 memo」的规则天然一致；`react-doctor` 不会因为它掉分。`@rn-primitives/*` 是**预编译 dist**，不进 React Compiler 的处理范围。

### 2.2 拖尾依赖逐个过六判据

见 §4 的表。汇总：**只有 `tailwindcss-animate` 明确挂在判据 4 上**（latest 1.0.7，发布于 **2023-08-28**，三年未更新）——但它是纯 build-time Tailwind plugin、零运行时、只服务 accordion 的 keyframes，可删可换。其余全过。

---

## 3. 组件能力面对照表

### 3.1 本仓自建原语权威清单（`apps/mobile/src/ui/index.ts`，25 个导出组件 + 2 组纯函数 math）

`Btn` · `Card` · `SectionTitle` · `SettingsGroup` · `SettingsRow` · `Coin` · `MarketListEmpty` · `Segmented` · `LineTabs` · `SideToggle` · `Chip` · `Tag` · `Toggle` · `Stepper` · `Row` · `IconBtn` · `Header` · `Inset` · `PercentSlider` · `SheetHeader` · `SheetHost`/`SheetFlatList`（+`openSheet`/`dismissSheet`/`dismissSheetAndWait`） · `SheetTextInput` · `SheetField` · `AreaCurve` · `Sparkline` · `Blockie`
（ADR-0035 原文说「14 原语」，那是 2026-06 的快照；今天实际 25 个。）

### 3.2 RNR nativewind flavor 的 32 个 UI 组件

`accordion` `alert` `alert-dialog` `aspect-ratio` `avatar` `badge` `button` `card` `checkbox` `collapsible` `context-menu` `dialog` `dropdown-menu` `hover-card` `icon` `input` `label` `menubar` `native-only-animated-view` `popover` `progress` `radio-group` `select` `separator` `skeleton` `switch` `tabs` `text` `textarea` `toggle` `toggle-group` `tooltip`
（另有 14 个 `registry:component` 级 auth blocks：sign-in/sign-up/forgot-password/reset-password/verify-email/user-menu/social-connections × 通用版 + Clerk 版 —— 与本仓 Privy 路线无关。）

### 3.3 三向对照

#### A. 重叠区（双方都有 —— RNR 的版本是通用 shadcn 观感，本仓的是交易稿专属）

| 能力 | 本仓 | RNR | 差异要点 |
|---|---|---|---|
| 按钮 | `Btn`（accent/up/down/surface/ghost × sm/md/lg × full/disabled） | `button`（default/destructive/outline/secondary/ghost/link × default/sm/lg/icon） | 变体轴完全不同：本仓有交易涨跌语义（up/down），RNR 有 web 语义（link/destructive）。**无法直接替换**。 |
| 卡片 | `Card`（圆角 + 可配 padding） | `card`（Header/Title/Description/Content/Footer 子组件族） | RNR 更结构化；本仓刻意极简。 |
| 徽标 | `Tag`（tone neutral/up/down/accent + mono 字体） | `badge`（default/secondary/destructive/outline） | 本仓 Tag 的 mono 数字 + 涨跌 tone 是交易稿刚需，RNR 无。 |
| 开关 | `Toggle`（自建，ADR-0035 明写「自建而非 RN 原生 Switch：设计保真」） | `switch`（`@rn-primitives/switch` + reanimated） | RNR 带 a11y role/state；本仓带像素保真。 |
| 标签页 | `LineTabs`（下划线指示器，reanimated 动画 + `lineTabsMath` 纯函数单测） | `tabs`（`@rn-primitives/tabs`，无下划线指示器动画） | 视觉形态不同。 |
| 分段控件 | `Segmented`（选中填充 + 阴影，可 small） | `toggle-group`（type="single"） | 概念近，观感差远。 |
| 分隔线 | （无独立原语，各处 `border-hair`） | `separator` | RNR 略胜（带 a11y role）。 |
| 骨架屏 | （无独立原语，各屏自绘 `bg-well`） | `skeleton` | RNR 有现成的。 |
| 文本 | （裸 RN `<Text className>`） | `text`（variants h1..muted + `TextClassContext` 级联 workaround + `Slot`） | RNR 的 `TextClassContext` 是解决 RN「无样式级联」的方案；本仓靠 `tailwind.config` 的 `siglaTypography` plugin（字重 → face 映射）解决同一层问题，**两套机制会打架**。 |

#### B. RNR 有、本仓没有（= 本票要查的「真正缺的」）

| 能力 | RNR 组件 | 拖尾 | 本仓现状 |
|---|---|---|---|
| **Dialog（居中模态）** | `dialog` | `@rn-primitives/dialog` | ❌ 无原语。仅有 `app/account-logout-confirm` 一个 `transparentModal` **路由**（ADR-0063 决策 6 保留）。 |
| **AlertDialog** | `alert-dialog` | `@rn-primitives/alert-dialog` | ❌ 无 |
| **Select** | `select` | `@rn-primitives/select` | ❌ 无。现状所有「选一项」走 bottom sheet（ADR-0035 §Considered Options 预言过这条）。 |
| **DropdownMenu** | `dropdown-menu` | `@rn-primitives/dropdown-menu` | ❌ 无 |
| **ContextMenu** | `context-menu` | `@rn-primitives/context-menu` | ❌ 无 |
| **Menubar** | `menubar` | `@rn-primitives/menubar` | ❌ 无 |
| **Popover** | `popover` | `@rn-primitives/popover` | ❌ 无 |
| **Tooltip** | `tooltip` | `@rn-primitives/tooltip` | ❌ 无 |
| **HoverCard** | `hover-card` | `@rn-primitives/hover-card` | ❌ 无（移动端价值存疑） |
| **Accordion** | `accordion` | `@rn-primitives/accordion` + `tailwindcss-animate` | ❌ 无 |
| **Collapsible** | `collapsible` | `@rn-primitives/collapsible` | ❌ 无 |
| Checkbox | `checkbox` | `@rn-primitives/checkbox` | ❌ 无 |
| RadioGroup | `radio-group` | `@rn-primitives/radio-group` | ❌ 无 |
| Label（点击聚焦关联输入） | `label` | `@rn-primitives/label` | ❌ 无 |
| Input / Textarea | `input` / `textarea` | 无 | ⚠️ 部分有：`SheetTextInput` / `SheetField` 是 **sheet 内专用**（gorhom 键盘避让必经）；**sheet 外没有通用输入原语**。 |
| Avatar | `avatar` | `@rn-primitives/avatar` | ⚠️ 部分有：`Coin`（资产图）/ `Blockie`（地址 identicon）都是**专用**的，无通用 Avatar。 |
| Progress | `progress` | `@rn-primitives/progress` | ❌ 无 |
| AspectRatio | `aspect-ratio` | `@rn-primitives/aspect-ratio` | ❌ 无 |
| Alert（内联提示条） | `alert` | 无 | ❌ 无 |
| Icon（className 着色包装） | `icon` | `lucide-react-native` + `cssInterop` | ⚠️ 本仓走 `@expo/vector-icons` Ionicons + `useThemeColors()` imperative 传色，机制不同。 |

#### C. 双方都没有（RNR 也补不上）

`Toast` / `Sonner`（RNR registry **无 toast 组件**，尽管 `@rn-primitives/toast` 这个包存在）· `Slider`（同上，`@rn-primitives/slider` 存在但 RNR 不出组件）· `Table` · `BottomSheet` · `Form`（RNR 无 form 抽象，只有 auth blocks 里的裸组合）· `DatePicker` / `Calendar` · `NavigationMenu`（rn-primitives 有、RNR registry 无）。

#### D. 本仓有、RNR 永远不会有（交易域专属，必须自建）

`SideToggle`（买卖方向草稿切换，涨跌语义色）· `Coin` · `Tag`(mono 涨跌) · `Row`(键值行) · `Stepper` · `PercentSlider`（0/25/50/75/Max notch + 手势，math 已单测）· `Header` · `Inset` · `SectionTitle` · `SettingsGroup`/`SettingsRow` · `MarketListEmpty` · `AreaCurve` / `Sparkline`（ADR-0040 手搓 svg，不引图表库）· `Blockie` · `SheetHost` 族。

---

## 4. 依赖拖尾清单（copy-paste 之后实际进 `package.json` 的东西）

### 4.1 全局必装（安装文档明写）

| 包 | 最新版 / 发布日 | 判据 1 新架构 | 判据 2 纯 JS | 判据 3 双端 | 判据 4 近 12 月维护 | 判据 5 可退 | 判据 6 SDK54 | 备注 |
|---|---|---|---|---|---|---|---|---|
| `@rn-primitives/portal` | **1.5.3 / 2026-08-08** | 🟢 纯 JS，无原生 | 🟢 | 🟢 | 🟢 | 🟢 | 🟢 peer `react:*` `react-native:*` | 依赖 `zustand ^5.0.4`（本仓 5.0.8 ✓）。**dist 里直接 ship 未转译 JSX**，靠消费方 babel 转 —— 本仓 babel 对 node_modules 生效且挂了 `jsxImportSource: nativewind`，可行但属隐性耦合。 |
| `class-variance-authority` | 0.7.1 / **2024-11-26** | 🟢 | 🟢 | 🟢 | 🟠 **22 个月未发版** | 🟢 | 🟢 | 纯字符串拼接工具，无运行时风险；不更新 ≈ 已完成。 |
| `clsx` | 2.1.1 / **2024-04-23** | 🟢 | 🟢 | 🟢 | 🟠 **29 个月未发版** | 🟢 | 🟢 | 同上，200 行工具。 |
| `tailwind-merge` | 3.6.0 / 2026-05-10 | 🟢 | 🟢 | 🟢 | 🟢 | 🟢 | 🟢 | ⚠️ 它内建 **Tailwind 默认类名表**，对本仓 `siglaTypography` 自定义 utility（`font-mono-semibold` 等）与自定义色 token 的冲突消解**未必正确**。 |
| `tailwindcss-animate` | 1.0.7 / **2023-08-28** | n/a build-time | 🟢 | n/a | 🔴 **3 年未更新，判据 4 不过** | 🟢 删即可 | 🟢 peer `tailwindcss >=3` | 只为 accordion 的 `accordion-down/up` keyframes；不抄 accordion 就不需要。 |
| `lucide-react-native` | 1.44.0 / **2026-09-10** | 🟢 | 🟢 | 🟢 | 🟢（昨天发版） | 🟢 | 🟢 peer `react-native-svg ^12–^15`（本仓 15.12.1 ✓） | RNR registry 自己钉在 `^0.577.0`（2026-06-19 有一条 "downgrade lucide-react-native to 0.577.0" 的 commit），官方 template 却用 `^1.21.0` —— **RNR 内部两处版本不自洽**。仅 `icon` 组件需要。 |
| `react-native-screens` | 本仓已装 4.16.0 | — | — | — | — | — | — | 见 §5 的 `FullWindowOverlay` 冲突。 |
| `react-native-reanimated` | 本仓已装 4.1.1 | — | — | — | — | — | — | RNR 用 `FadeIn/FadeOut/FadeInUp/FadeInDown` + `ReduceMotion.System`，4.1 均已有。 |

### 4.2 按组件按需装的 `@rn-primitives/*`（全部 **1.5.2 / 2026-07-02**，`@rn-primitives/portal` 为 1.5.3 / 2026-08-08）

上游仓 `roninoss/rn-primitives`（937 star / 52 fork / 16 open issue / MIT / 27 个 primitive，419 commits），npm 发布方 maintainers = `mrzachnugent` / `sammoore` / `onlydans`（与 RNR 同一批人）。

逐条过判据（**整族同构，一次说完**）：

- **判据 1 新架构**：🟢 全部纯 JS + 预编译 dist（tsup），零原生模块 → 与架构无关。
- **判据 2 config plugin / 纯 JS**：🟢 纯 JS。
- **判据 3 双端对等**：🟢 native dist（`x.js`/`x.mjs`）一份通吃 iOS+Android；web 走 `x.web.js`。**实证**：`@rn-primitives/dialog@1.5.2` 的 `dist/dialog.mjs` 里 `grep radix` = **0 次**，`dist/dialog.web.mjs` = 命中 —— radix 只在 web 分支。
- **判据 4 维护**：🟢 2026-07-02 / 2026-08-08 发版，2 个月内。
- **判据 5 可退**：🟢 每个 primitive 独立包，删哪个退哪个。
- **判据 6 SDK54**：🟢 peer 全是 `react: "*"` / `react-native: "*"`（后者还标了 optional），**无版本闸**。devDeps 钉 RN 0.83.2 / React 19.2.0，但那只影响它们自己的构建。
- 🟠 **共同的安装期污染**：每个 `@rn-primitives/<x>` 都把 `@radix-ui/react-<x>` 列为**硬 `dependencies`**（不是 optional / 不是 peer）。抄 5 个浮层组件 ≈ 往 `node_modules` 里拉进 5 棵 Radix DOM 依赖树（以及它们的 `react-dom` peer）。**不进 native bundle**（上面实证），但吃安装体积、吃 pnpm 解析时间、吃 CI，并且给 `pnpm audit` / Renovate 增加一批与 RN 完全无关的噪声面。
- 具体拖尾（按 registry 声明）：`accordion→@rn-primitives/accordion`、`alert-dialog→alert-dialog`、`aspect-ratio`、`avatar`、`badge→slot`、`checkbox`、`collapsible`、`context-menu`（peer 还要 `portal`）、`dialog`（peer `portal`）、`dropdown-menu`（peer `portal`）、`hover-card`（peer `portal`，且 dep 里又拉 `popover`）、`label`、`menubar`（peer `portal`）、`popover`（peer `portal`）、`progress`、`radio-group`、`select`（peer `portal`）、`separator`、`switch`、`tabs`、`text→slot`、`toggle`、`toggle-group`、`tooltip`（peer `portal`）。内部共享层：`@rn-primitives/hooks` / `slot` / `types` / `utils`。

### 4.3 registry 内部的横向 registry 依赖（抄一个带一串源码文件）

抄 `dialog` 会连带抄进 `text` + `icon` + `native-only-animated-view` 三个文件；抄 `select` / `dropdown-menu` / `context-menu` / `menubar` 同款；`icon` 又强制 `lucide-react-native`；`text` 又强制 `@rn-primitives/slot` + `cva`。**没有「只抄一个 Dialog」这种最小切口**。

---

## 5. 与 @gorhom/bottom-sheet 底座（ADR-0063）的冲突面

读过 `apps/mobile/src/ui/sheetHost.tsx` 与 `apps/mobile/src/boot/RootLayout.tsx` 之后，冲突分四层：

### 5.1 🔴 `FullWindowOverlay` —— 与 ADR-0063 的正面撞车

**RNR 侧事实**（源码逐行实证，main HEAD）：`packages/registry/src/nativewind/components/ui/` 下 `dialog.tsx:19` / `select.tsx:68` / `dropdown-menu.tsx:88` / `popover.tsx:14` / `tooltip.tsx:14` **五个文件各有一行**：

```ts
const FullWindowOverlay = Platform.OS === 'ios' ? RNFullWindowOverlay : React.Fragment;
```

并在 `<XxxPrimitive.Portal hostName={portalHost}>` 内层包 `<FullWindowOverlay>`。changelog 把它写成正式特性：「**Enhanced iOS portal rendering with FullWindowOverlay** — All portal content on iOS is now wrapped with `FullWindowOverlay` from `react-native-screens` to improve rendering and ensure seamless integration with native navigation.」（2025-08 重写）。

**本仓侧事实**：ADR-0063 背景②把 `FullWindowOverlay` 列为「命令式 `BottomSheetModal` 失效」的真因之一，原文：「当年误加的 `FullWindowOverlay` 容器**在新架构（RN0.81+reanimated4）下崩/退后台**，且**根本不需要**（社区那几个 issue 引它是老 arch）」。同句复刻在 `sheetHost.tsx` 文件头注释里。

**冲突性质**：本仓已经在 RN0.81 + reanimated4 + Expo54 这个**确切组合**上实测判 `FullWindowOverlay` 出局；RNR 在 iOS 上把它当默认路径。抄 RNR 浮层进来 = 把一个已经判过死刑的容器重新请回同一 build。上游 RNS 侧也确有未收敛的边界（`use_frameworks!` 下退化成 legacy interop view、4.19 起被 `fullScreenModal` 盖住、新架构 layout/闪烁 issue 未关）。

**可绕**：这行是 copy-paste 源码里的**一行常量**，删掉改 `React.Fragment` 即可去掉该容器（代价 = 失去 RNR 声称的「与 native navigation 无缝」，以及与上游后续更新的 diff 噪声）。**本票不裁决要不要绕。**

### 5.2 🔴 第二套 portal 机制 + 同型的 metro 双实例 footgun

- gorhom 走 `@gorhom/portal`，host = `RootLayout` 里那个 `<BottomSheetModalProvider>`；RNR 走 `@rn-primitives/portal`，host = 需要**新加**的 `<PortalHost/>`。两套 store 互不知情。
- `@rn-primitives/portal` 的实现（dist 实读）= **模块级 zustand store**：`Portal` 往 store 写 children，`PortalHost` 从 store 读并就地渲染。**这与 ADR-0063 决策 3 描述的失效机制逐字同构**：若 metro 把 `@rn-primitives/portal` 解析成两个模块实例（本仓在 `react-native-css-interop`、`valtio`、`@gorhom/bottom-sheet` 三处都踩过，metro.config.js 里至今留着两段 canonicalize 代码），则 Portal 写实例 A、PortalHost 读实例 B → **浮层静默不出现、无 error**。
- **Context 继承同型陷阱**：RNR 浮层 body 在 `<PortalHost/>` 处渲染 ⇒ 只看得到 host 之上的 provider。本仓的 provider 栈（I18n → Query → Privy → theme vars → Toast → 写意图门 → gorhom Provider）已经因为这条规则被排过一次序并写进 ADR-0063 决策 3 + `RootLayout.tsx` 的大段注释。新增 `<PortalHost/>` 意味着**要重新裁一次这个排序**，而且它与 gorhom host 的相对位置直接决定「sheet 里能不能开 Select」「Select 里能不能读到 QueryClient / 主题变量」。
- **主题变量的传递**：本仓主题靠根 `<View style={themeVarStyles[theme]}>` 的 NativeWind `vars()` **沿 React 树继承**（`themeVars.ts` 文件头写死了这条），gorhom 的 teleport 之所以还能吃到主题，正因为 host 在那个 View 之内。`<PortalHost/>` 必须落在同一个 View 之内，否则 RNR 浮层**全部丢主题变量**。

### 5.3 🟠 z-order / 手势层级不确定

- iOS：RNR 浮层进 `FullWindowOverlay` = 独立 `UIWindow` ⇒ **恒在所有 RN 内容之上**，包括 gorhom sheet。从 sheet 里开 Select 看起来「对」，但反向（sheet 在浮层打开后 present）会被浮层盖住。
- Android：RNR 浮层是普通 `Fragment` ⇒ z-order 纯由 `<PortalHost/>` 在树里的位置决定，**与 iOS 语义不同**。
- gorhom sheet 的手势（`enablePanDownToClose` / `keyboardBehavior="interactive"`）与 `FullWindowOverlay` 内的 Pressable/backdrop **不在同一个 gesture-handler 根**（`GestureHandlerRootView` 是最外层，但 `FullWindowOverlay` 另起 UIWindow）——`react-native-gesture-handler` 在独立 window 内的行为需实测。
- `sheetHost.tsx` 已有一套精细的 dismiss 状态机（`isDismissalInFlight` / `SHEET_PRESENTATION_SETTLE_MS` / `queueSheetReplacement` / `shouldOpenSheet`），RNR 浮层的开合**完全在这套状态机之外**，两者叠加时的「谁先关谁后开」没有任何既有约束。

### 5.4 🟢 不冲突的部分

- RNR 的 Dialog **不是** RN `<Modal>`、也不经导航栈（源码实读：Portal + View + `NativeOnlyAnimatedView`），**不会**与 gorhom 抢原生 modal presentation 栈 —— ADR-0063 订正后的病根定性是「用导航路由充当浮层」这个形态本身（原生 formSheet 路由 → `transparentModal` 路由两代皆栽于此），RNR 没踩。
- RNR **没有** BottomSheet 组件，不与 `SheetHost` 抢底座角色；ADR-0063 决策 4「gorhom import 只锁 `sheetHost.tsx`」不受影响。
- `@rn-primitives/dialog` 内置 `BackHandler` 处理 Android 返回键，与 expo-router 的 Stack 不冲突。

---

## 6. 主题对接代价

### 6.1 两套模型的结构性差异

| 维度 | 本仓（ADR-0114 / SIGLA-520 / ADR-0118） | RNR |
|---|---|---|
| 真相源 | **单一** `src/platform/theme/palette.ts`（TS 对象，light/dark 两档对称，`palette.test.ts` 钉死镜像语义 + 对比度闸） | **两处手工同步**：`global.css` 的 CSS 变量 + `lib/theme.ts` 的 TS 镜像（官方 doc 明写「If you update a CSS variable, update `theme.ts` as well.」并附一段 LLM prompt 教你同步） |
| 变量注入 | NativeWind `vars()` 打在根 `<View>`，沿 React 树继承 | `global.css` 的 `:root` / `.dark:root`，靠 NativeWind 的 `colorScheme` observable 选档 |
| 档位切换 | 自有 zustand store（`themeState`）+ `Appearance.setColorScheme()` 只管原生 chrome。**刻意不依赖 NativeWind colorScheme** —— `themeVars.ts` 文件头写明理由：`colorScheme.set()` 只转调 `Appearance.setColorScheme()`，而 RN 的该 API **不发 change 事件**，interop 的 `systemColorScheme` 只能等 UIKit trait 绕回来，「这条链太细，主题正确性不该压在上面」 | `darkMode: 'class'` + `useColorScheme()` from nativewind |
| token 词汇 | 23 个：`bg/surface/surface-2/surface-hi/border/well/hair/fg/muted/muted-2/long/short/long-fill/short-fill/warning/up-dim/down-dim/accent/accent-dim/on-accent/info/on-fill/disabled-fg`（+ palette 里另有 `scrim/shadow/chartGrid/chartAxisText` 只走 imperative） | 21 个 shadcn：`background/foreground/card(+-foreground)/popover(+-foreground)/primary(+-foreground)/secondary(+-foreground)/muted(+-foreground)/accent(+-foreground)/destructive/border/input/ring/radius/chart-1..5` |
| 色值编码 | `rgb(var(--color-x) / <alpha-value>)`（实心，通道串）/ 裸 `var(--x)`（半透明） | `hsl(var(--x))`（全部 HSL 三元组） |
| 字重 | `tailwind.config.js` 的 `siglaTypography` plugin：`font-semibold` → `HankenGrotesk_600SemiBold` family（RN 自定义字体必须逐字重点名） | 裸 `font-medium` 等，假定系统字体合成 |
| 尺寸基准 | `metro.config.js` **未设** `inlineRem`（NativeWind v4 默认值） | 安装文档**强制** `withNativeWind(config, { input: './global.css', inlineRem: 16 })`，changelog 专列一条「Standardize rem to match web」 |

### 6.2 具体代价（不含裁决，只列工作量与风险）

1. **token 词汇不重合**：RNR 组件源码里的 `bg-primary` / `text-muted-foreground` / `bg-input/30` / `border-ring` / `bg-destructive` 在本仓**一个都不存在**。两条路：(a) 在 `tailwind.config.js` 增开 21 个 shadcn 别名指向 `palette.ts` —— 但 `palette.test.ts` 钉死了 `tailwind.config.js` 的 color key 与 `THEME_TOKEN_NAMES` **逐字对齐**，加别名就要同步改这道闸，且「第二套语义词汇」本身就是 SIGLA-520 刚消灭的东西；(b) 抄进来后逐个把 className 改写成本仓 token —— 则**每次上游更新都要重做一遍 diff**，copy-paste 的「跟上游」价值归零。
2. 🔴 **`dark:` variant 在本仓不可靠**：RNR 的 `button` / `select` / `dropdown-menu` 源码里有 `dark:bg-input/30` `dark:border-input` `dark:active:bg-accent/50` 等 11 处 `dark:` variant。本仓**没有 `darkMode: 'class'` 配置**、`global.css` 里**没有 `:root` / `.dark:root`**、且 `themeRuntime.ts` **从不调用 NativeWind 的 `colorScheme.set()`**（文件头注释说明这是刻意的）。这些 `dark:` 类要么静默失效、要么跟着 interop 那条「太细的链」漂移。必须逐条删掉或改写。
3. 🟠 **`inlineRem: 16` 是全局破坏性改动**：本仓 444+ 处 className 是在 NativeWind v4 **默认 rem** 下对着设计稿调出来的（ADR-0037 的设备视觉验收基线）。改 `inlineRem` 会一次性改变所有 rem 派生工具类的绝对尺寸。不改则 RNR 组件的尺寸与其设计意图错位。
4. 🟠 **`tailwind-merge` 不认识本仓的自定义 utility**：`font-mono-semibold` / `font-extrabold` 是 `siglaTypography` plugin 用 `addUtilities` 注册的，`tailwind-merge` 的内建类名表里没有 → 冲突消解可能误判（该合并的不合、该覆盖的不覆盖）。需要配 `extendTailwindMerge`。
5. 🟠 **`text` 组件的 `TextClassContext` 与本仓字重 plugin 双轨**：RNR 用 React Context 做文字样式级联 workaround，本仓用 Tailwind utility 做字重→face 映射。抄 `text` 进来会形成两套「文字样式从哪来」的机制。
6. 🟢 **一条有利事实**：本仓的 `vars()` 注入在根 `<View>`，**portal teleport 的 body 只要 host 在那个 View 之内就自动继承主题变量**（gorhom 已验证）。`<PortalHost/>` 摆对位置即可，不需要为 RNR 再造一套主题传递。
7. ⚠️ **任务书「纯 dark」前提已过期**：ADR-0114（2026-09-05）上了 System/Light/Dark，ADR-0118 重铸了 dark 档（hue 262 冷蓝画布 + 白色强调 accent）。主题对接要按**两档对称**算代价，不是「只填 dark 一档」。

---

## 7. 关键事实与引证

**RNR 本体**
1. 仓库 = `founded-labs/react-native-reusables`，8651★ / 314 fork / 16 open issue / MIT / 未 archive / 1209 commits；main HEAD `2026-07-02T14:21:49Z`「feat: enhance components with reduced motion support and improve accessibility for overlays」。— <https://github.com/founded-labs/react-native-reusables>（GitHub REST `/repos/...` + `/branches/main`，2026-09-11 现查）
2. 定位「This is not a component library. It is how you build your component library.」+ 关键差异（Nativewind **或** Uniwind / RN Primitives / **Portals：RN 无 DOM portal，modal 与 menu 需 `PortalHost`** / 无样式级联 / 无 data attribute / reanimated / lucide icon / 部分组件只能用 ref 命令式控制）。— <https://reactnativereusables.com/docs> · 源 <https://github.com/founded-labs/react-native-reusables/blob/main/apps/docs/content/docs/index.mdx>
3. 32 个 nativewind flavor UI 组件 + 14 个 auth block，每项的 `dependencies` / `registryDependencies` 见 registry manifest。— <https://github.com/founded-labs/react-native-reusables/blob/main/apps/docs/registry/nativewind.json>
4. **无 toast / 无 slider / 无 table / 无 bottom-sheet / 无 form / 无 calendar**（对 main 分支 git tree 全量 grep，零命中）。— <https://api.github.com/repos/founded-labs/react-native-reusables/git/trees/main?recursive=1>
5. registry 的运行时依赖基线：`nativewind ^4.2.2` + `uniwind ^1.6.3` + `react-native-reanimated ~4.3.1` + `react-native-worklets 0.8.3` + `react-native-screens ^4.25.2` + `lucide-react-native ^0.577.0` + `cva/clsx/tailwind-merge`；devDeps `react 19.2.3` / `react-native 0.85.3`；`expo-router ~56.2.11`。— <https://github.com/founded-labs/react-native-reusables/blob/main/packages/registry/package.json>
6. 官方模板 `minimal` / `minimal-uniwind` / `clerk-auth` 全部钉 `expo ~56.0.13` / `react-native 0.85.3` / `react 19.2.3` / `reanimated 4.3.1` / `worklets 0.8.3` / `react-native-screens 4.25.2` / `nativewind ^4.2.6` / `tailwindcss ^3.4.14` / `tailwindcss-animate ^1.0.7` / `lucide-react-native ^1.21.0`。— <https://github.com/founded-labs/react-native-reusables-templates/blob/main/minimal/package.json>
7. 安装要求：NativeWind 官方安装 → `metro.config.js` 设 `inlineRem: 16` → 装 `tailwindcss-animate class-variance-authority clsx tailwind-merge @rn-primitives/portal` → **根布局末尾渲染 `<PortalHost/>`** → path alias → CSS 变量三件套（`global.css` `:root`/`.dark:root` + `tailwind.config.js` `darkMode:'class'` + `lib/theme.ts`）→ `cn` helper → `components.json`。— <https://github.com/founded-labs/react-native-reusables/blob/main/apps/docs/content/docs/installation/manual.mdx>
8. 主题模型「four files involved: `components.json` / `global.css` / `tailwind.config.ts` / `theme.ts`」，且「If you update a CSS variable, update `theme.ts` as well.」— <https://reactnativereusables.com/docs/customization> · 源 <https://github.com/founded-labs/react-native-reusables/blob/main/apps/docs/content/docs/customization.mdx>
9. 🔴 changelog（2025-08 总重写）「**Enhanced iOS portal rendering with FullWindowOverlay** — All portal content on iOS is now wrapped with `FullWindowOverlay` from `react-native-screens`…」；同篇「**Standardize rem to match web** — In the `metro.config.js`, `inlineRem` is now set to `16`」。— <https://github.com/founded-labs/react-native-reusables/blob/main/apps/docs/content/docs/changelog.mdx>
10. 🔴 源码实证 `FullWindowOverlay`：`dialog.tsx:19`、`select.tsx:68`、`dropdown-menu.tsx:88`、`popover.tsx:14`、`tooltip.tsx:14` 各有 `const FullWindowOverlay = Platform.OS === 'ios' ? RNFullWindowOverlay : React.Fragment;`。— <https://github.com/founded-labs/react-native-reusables/tree/main/packages/registry/src/nativewind/components/ui>
11. Expo 54 兼容性：discussion #457「Since Expo 54 is out now and it is using react reanimated v4 and looks like nativewind v5 will be out soonish with Tailwind v4 support how will that impact RNR?」**无 maintainer 回复**；跟帖「It breaks with Tailwind v4」。— <https://github.com/founded-labs/react-native-reusables/discussions/457>
12. RNR 组件源码零 `React.memo` / `useMemo` / `useCallback` / `forwardRef`（对下载的 9 个代表性源文件 grep，零命中）。

**拖尾依赖**
13. `@rn-primitives/*` 全族 1.5.2（2026-07-02），`portal` 1.5.3（2026-08-08）；peer 一律 `react:"*"` / `react-native:"*"`（optional）/ `react-native-web:"*"`（optional）；浮层族额外 peer `@rn-primitives/portal:"*"`。— npm registry API（`https://registry.npmjs.org/@rn-primitives%2F<pkg>`）
14. 每个 `@rn-primitives/<x>` 把 `@radix-ui/react-<x>` 列为硬 `dependencies`；但 **native dist 零 radix 引用**（`dist/dialog.mjs` grep radix = 0；`dist/dialog.web.mjs` = 命中）。— <https://unpkg.com/@rn-primitives/dialog@1.5.2/dist/dialog.mjs> / `.web.mjs` / `package.json`
15. `@rn-primitives/portal` 实现 = 模块级 zustand store（`create(() => ({ map: Map }))`）+ `Portal` 写 / `PortalHost` 读；dist **ship 未转译 JSX**。— <https://unpkg.com/@rn-primitives/portal@1.5.3/dist/index.mjs>
16. 上游仓 `roninoss/rn-primitives`：937★ / 52 fork / 16 open issue / MIT / 27 primitives / 419 commits；「unstyled, accessible primitives with a unified API across iOS, Android, and Web」。— <https://github.com/roninoss/rn-primitives> · <https://rnprimitives.com/>
17. npm latest + 发布日：`nativewind` 4.2.6 / 2026-06-22（peer `tailwindcss >3.3.0`；`preview` tag = 5.0.0-preview.4 / 2026-05-15）· `uniwind` 1.12.0 / 2026-09-04（peer `tailwindcss >=4`、`react-native >=0.81.0`）· `@react-native-reusables/cli` 0.7.1 / 2026-03-14 · `lucide-react-native` 1.44.0 / 2026-09-10 · `tailwind-merge` 3.6.0 / 2026-05-10 · `class-variance-authority` 0.7.1 / 2024-11-26 · `clsx` 2.1.1 / 2024-04-23 · **`tailwindcss-animate` 1.0.7 / 2023-08-28**。— npm registry API，2026-09-11

**平台基线**
18. Expo SDK 54 = 「React Native 0.81 with React 19.1」；「Reanimated v4 introduces `react-native-worklets` and only supports the New Architecture」；「SDK 54 is the final release to include Legacy Architecture support」「In React Native 0.82, it will no longer be possible to opt out of the New Architecture」。— <https://expo.dev/changelog/sdk-54>
19. 「Reanimated 4 works only with the React Native New Architecture.」— <https://docs.swmansion.com/react-native-reanimated/docs/guides/compatibility/>
20. `FullWindowOverlay` 上游已知边界：`use_frameworks!` 下被渲染成 `RCTLegacyViewManagerInteropComponentView` 而非 `RNSFullWindowOverlayContainer`（<https://github.com/software-mansion/react-native-screens/issues/2652>）；4.19 起 `presentation:'fullScreenModal'` 打开时浮层落到 modal 之下（<https://github.com/software-mansion/react-native-screens/issues/3521>）；新架构下 layout / 闪烁 issue 未收敛（<https://github.com/software-mansion/react-native-screens/issues/2802>）。

**本仓侧**
21. ADR-0035 决策 1/2「不引入任何预置视觉组件 kit」「RN Reusables/gluestack **只作读源码参考，不引为依赖**」；§Considered Options 明写反转触发条件「**若未来 mobile 真长出 Select/Dropdown/Tooltip 浮层族，可重启评估**」。— `docs/adr/0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md`
22. ADR-0063 背景②「当年误加的 `FullWindowOverlay` 容器**在新架构（RN0.81+reanimated4）下崩/退后台**，且根本不需要」；决策 3 的 metro 双实例 footgun（re-export → 两个模块实例 → `present()` 静默 no-op）。— `docs/adr/0063-mobile-sheets-imperative-bottomsheetmodal-single-host.md` · `apps/mobile/src/ui/sheetHost.tsx:1-10` · `apps/mobile/src/boot/RootLayout.tsx:13-16`
23. ADR-0114 / SIGLA-520：颜色唯一真相源 = `palette.ts`，`tailwind.config.js` 零字面色值（由 `palette.test.ts` 钉死），变量经 `vars()` 打在根 View。`themeVars.ts` 文件头写明**为什么不用 NativeWind colorScheme**。— `apps/mobile/src/platform/theme/{palette,themeVars,themeVarStyles,themeRuntime}.ts` · `apps/mobile/tailwind.config.js`
24. 本仓 `metro.config.js` **未设** `inlineRem`；已有两段 canonicalize 代码专治 metro 双实例（`react-native-css-interop`、`valtio`）。— `apps/mobile/metro.config.js`
25. 本仓已有 toast：`TradeToastProvider`（单条消息 + 2.2s 自动消失，绝对定位浮层），挂在 `RootLayout` 的 gorhom Provider **之外**（ADR-0063 决策 3 要求）。**不在 `src/ui/`**。— `apps/mobile/src/screens/trade/feedback/TradeToastProvider.tsx`

---

## 8. 未知与风险

**必须 spike 实测才能回答的（文档给不出）**

1. 🔴 **RNR 浮层在本仓 build（Expo 54 / RN 0.81.4 / reanimated 4.1.1 / worklets 0.5.1 / RNS 4.16.0）上能不能跑**。这是判据 6 的唯一出路。最小 spike：抄 `dialog` + `text` + `icon` + `native-only-animated-view`，挂 `<PortalHost/>`，在 iOS simulator + Android 各开一次。红线判据 = 是否复现 ADR-0063 记录的 `FullWindowOverlay` 崩/退后台。
2. 🔴 **`@rn-primitives/portal` 在本仓 pnpm isolated + metro 配置下会不会解析成双实例**（zustand 模块级 store → 双实例 = 浮层静默不出现）。本仓 css-interop / valtio / gorhom 三处前科。
3. 🔴 **`<PortalHost/>` 与 `<BottomSheetModalProvider>` 的相对位置裁决**：要同时满足「浮层继承主题 `vars()` + I18n + Query + Privy + Toast + 写意图门」与「sheet 内能开浮层 / 浮层不遮 sheet」。iOS（独立 UIWindow）与 Android（裸 Fragment）**两端语义不同，要各裁一次**。
4. 🟠 **删掉 `FullWindowOverlay` 那一行之后浮层还正不正常**（本仓最可能的绕法），以及它与 expo-router native-stack push 转场、`account-logout-confirm` 的 `transparentModal` 路由叠放时的表现。
5. 🟠 **`inlineRem: 16` 改不改**：不改 → RNR 组件尺寸与其设计意图错位；改 → 本仓 444+ 处既有 className 的绝对尺寸一次性漂移，ADR-0037 的设备视觉验收基线作废。二者都需要设备验收。
6. 🟠 **`tailwind-merge` 对 `siglaTypography` 自定义 utility 的冲突消解是否正确**（需 `extendTailwindMerge` 配置 + 单测）。
7. 🟠 **gesture-handler 2.28 在 iOS `FullWindowOverlay` 的独立 UIWindow 内的手势行为**（若保留该容器）。

**上游风险**

8. 🟠 **RNR 的版本基线跑在本仓前面两个 SDK**（56 vs 54）。今天抄下来的源码是对着 RN 0.85 / reanimated 4.3 写的；本仓升 SDK 之前，上游后续更新只会越拉越远，diff 成本单调上升。
9. 🟠 **RNR 正在往 Uniwind（Tailwind v4）迁移**（2025-12 changelog + 镜像的 `src/uniwind/` 全量组件 + `minimal-uniwind` 模板 + 仓库 description 已改成 "Nativewind/Uniwind"）。nativewind flavor 目前仍在同步维护，但**长期是否降级为二等公民、跟随 NativeWind v5 / Tailwind v4 一起迁走，官方未表态**。本仓 ADR-0037 明确停在 NativeWind v4 + Tailwind v3（v5 三墙实测不可编译）。
10. 🟠 **maintainer 响应度**：discussion #457（Expo 54 兼容性）至今无官方回复；open issue 16 条。项目由 `@founded-labs` 组织持有（2025-08 从个人账号迁入），有 Vercel OSS Program + CodeRabbit 赞助。
11. 🟢 **`tailwindcss-animate` 判据 4 不过**（2023-08-28 至今未更新）——但纯 build-time、零运行时、只服务 accordion，删了或换 `tw-animate-css` 均可。
12. 🟠 **安装期 Radix 污染**：抄 N 个浮层 = 拉进 N 棵 `@radix-ui/react-*` DOM 依赖树（含 `react-dom` peer）。不进 native bundle，但吃 `pnpm install` / CI / audit / Renovate 噪声面。

**本文档未覆盖**

13. 未评估 **gluestack-ui v2 / Tamagui / NativeBase** 等替代方案（ADR-0035 已否决，SIGLA-606 下若有对应子票另算）。
14. 未评估 **无障碍质量本身**（RNR 声称的 a11y 优势有多少实际价值），需要 iOS VoiceOver / Android TalkBack 实测才能给结论。
15. 未做任何「引 / 不引」的成本收益裁决 —— **归 SIGLA-614**。
