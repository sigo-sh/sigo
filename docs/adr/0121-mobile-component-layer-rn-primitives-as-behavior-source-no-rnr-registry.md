---
status: accepted
date: 2026-09-11
supersedes: []
amends:
  - 0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit
superseded_by: []
amended_by: []
codified_in: []
---

# 移动端组件层：`@rn-primitives/*` 升格为批准的行为原语来源，不抄 react-native-reusables registry

## Status

accepted（2026-09-11，wayfinder map [SIGLA-606](https://linear.app/forsigner/issue/SIGLA-606) 的决策票 [SIGLA-614](https://linear.app/forsigner/issue/SIGLA-614) grilling 产出）。

事实底座 = [SIGLA-613](https://linear.app/forsigner/issue/SIGLA-613) 的 spike FINDINGS（`docs/spikes/mobile-rn-libs/react-native-reusables-FINDINGS.md`，对 RNR main HEAD 与全部拖尾依赖逐条实证）。

**部分supersedes [ADR-0035](./0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md) 决策 3 的判据表述**——原判据只覆盖「运行时纯行为库」，射不到 copy-paste registry 这个形态。ADR-0035 的**决策本体（自建视觉原语 / 不引组件 kit）在 Expo SDK 57 基线上重新举证后维持，并被本 ADR 强化**。

## 背景

[SIGLA-625](https://linear.app/forsigner/issue/SIGLA-625) 把基线升到 Expo SDK 57 / RN 0.86.3 之后，SIGLA-613 判 `react-native-reusables`（RNR）出局的那条判据⑥ 硬红（「registry 钉 SDK 56 / RN 0.85.3，且无任何官方来源声明 SDK 54 支持范围」）**消失了**。所以组件层必须在新基线上重新裁一次，不能继承。

重裁时要先把一件事分清楚，因为 ADR-0035 的规则**射不到它**：

**RNR 不是运行时依赖，是 shadcn 式 copy-paste registry。** `npx @react-native-reusables/cli add dialog` 把 `.tsx` 源码抄进你自己的目录，源码所有权不丢。ADR-0035 决策 3 的判据写的是「纯行为原语才值得引，预置视觉 kit 一律不引」，判的是**运行时包**（现有两个落地件：`@gorhom/bottom-sheet`、`react-native-pager-view`）。一个抄源码的 registry 按字面不在射程内——**这本身就是 ADR-0035 要修的地方**。

而 RNR 抄进来的源码**有运行时依赖**，它们才是真正要过判据的东西：`@rn-primitives/*`（按组件）+ `@rn-primitives/portal`（全局必装）+ `class-variance-authority` + `clsx` + `tailwind-merge` + `lucide-react-native`（`icon` 组件）+ `tailwindcss-animate`（`accordion` 的 keyframes）。

## 决策

### 决策 1：把 RNR 拆成两层，只收行为层

RNR 是两样东西叠在一起：

| 层 | 是什么 | 裁决 |
| -- | -- | -- |
| **行为层** | `@rn-primitives/*` —— 无样式、带 a11y 的 headless primitive（RN 生态里的 Radix 对位物） | ✅ **升格为批准的行为原语来源**，与 `@gorhom/bottom-sheet` / `react-native-pager-view` 同级 |
| **样式层** | RNR registry 里那些 `.tsx` —— shadcn new-york 观感 + 21 个 shadcn token + `dark:` variant + `inlineRem: 16` + `tailwind-merge` + `TextClassContext` | 🔴 **不抄** |

**收行为层的理由**：`@rn-primitives/*` 六判据全过——纯 JS + 预编译 dist、零原生模块；native dist 一份通吃 iOS/Android（实证：`@rn-primitives/dialog@1.5.2` 的 `dist/dialog.mjs` 里 `grep radix` 命中 **0 次**，Radix 只在 `.web.mjs` 分支）；2026-07 / 2026-08 发版；每个 primitive 独立包、删哪个退哪个；peer 一律 `react:"*"` / `react-native:"*"` 无版本闸。它给的是**手搓最贵的那部分**：focus trap、live region、`BackHandler`、reduce-motion。

🔴 **扔样式层的理由不是「本仓习惯了」，是 RNR 的那套工程更差**：

1. **它的主题模型是双源手工同步。** RNR 要求 `global.css` 的 CSS 变量 + `lib/theme.ts` 的 TS 镜像两处维护，官方 customization 文档明写「If you update a CSS variable, update `theme.ts` as well.」**并附一段 LLM prompt 教你做这个同步**——给缺陷配创可贴，不是解决它。本仓是 `src/platform/theme/palette.ts` **单一真相源**，`palette.test.ts` 钉死 light/dark 镜像语义与对比度闸（ADR-0114 / SIGLA-520）。抄 RNR = **从单源降级回双源**。
2. 🔴 **`inlineRem: 16` 是全局破坏性改动。** 实测 `nativewind/dist/metro/index.js:14` 的默认值是 **`inlineRem = 14`**，本仓 `apps/mobile/metro.config.js:30` 未设 ⇒ 现在跑在 14。RNR 安装文档**强制 16**（changelog 专列一条 "Standardize rem to match web"）。改 ⇒ 全仓 **444+ className** 里所有 rem 派生工具类**一次性 +14.3%**，而那些数值是在 14 下对着设计稿调出来的（ADR-0037 的设备视觉验收基线）；不改 ⇒ RNR 组件尺寸与其设计意图错位。**两头都不好，且这条对任何 copy-paste 都适用，不限浮层。**
3. **token 词汇不重合，且方向是退步。** RNR 源码里的 `bg-primary` / `text-muted-foreground` / `bg-input/30` / `border-ring` / `bg-destructive` 在本仓一个都不存在。要么增开 21 个 shadcn 别名（但 `palette.test.ts` 钉死了 `tailwind.config.js` 的 color key 与 `THEME_TOKEN_NAMES` 逐字对齐，且「第二套语义词汇」正是 SIGLA-520 刚消灭的东西），要么逐个改写 className（则 copy-paste「跟上游」的价值归零）。
4. **`dark:` variant 在本仓不可靠。** RNR 的 `button` / `select` / `dropdown-menu` 源码里有 11 处 `dark:*`，而本仓没有 `darkMode:'class'`、`global.css` 没有 `:root`/`.dark:root`、`themeRuntime.ts` 从不调 NativeWind 的 `colorScheme.set()`——`themeVars.ts` 文件头写明这是**刻意**的（`colorScheme.set()` 只转调 `Appearance.setColorScheme()`，而 RN 该 API **不发 change 事件**，「这条链太细，主题正确性不该压在上面」）。
5. **机制撞车两处**：`tailwind-merge` 内建 Tailwind 默认类名表，不认识 `siglaTypography` plugin 用 `addUtilities` 注册的 `font-mono-semibold` / `font-extrabold`，冲突消解可能误判；RNR 的 `text` 用 `TextClassContext` 做文字样式级联 workaround，本仓用 Tailwind utility 做字重→face 映射，两套「文字样式从哪来」会打架。

shadcn 的哲学原话是 "This is not a component library. It is how you build your component library."——**registry 是「你怎么建」的范例，不是「把我的设计系统一起吃下去」**。连样式层一起收才是误读。

### 决策 2：`@rn-primitives/<x>` 的准入判据（三条全过才准入）

**1. 该浮层用 bottom sheet 表达不了。** 需要锚定定位（popover / tooltip）、非模态、长按上下文菜单、或不能占满屏宽——才算数。

这条是硬门槛，因为本仓**不是「缺浮层所以凑合用 sheet」，是裁过之后选了 sheet**：`openSheet(` 实测 **72 处**消费点 + ADR-0063 的精细 dismiss 状态机（`isDismissalInFlight` / `SHEET_PRESENTATION_SETTLE_MS` / `queueSheetReplacement`），覆盖「选一项 / 确认 / 详情释义」三类需求；手搓浮层 **0 处**，`Alert.alert` 仅 **1 处**（K 线清空绘图的二次确认）。书面证据：`screens/portfolio/AccountSummaryInfoSheet.tsx:1` 明写「原生端的 tooltip 等价物：web 那些 `Tooltip content=` 在触屏……」——这是主动裁决，不是凑合。ADR-0035 §Considered Options 当年预言过这条路。

**2. a11y 成本高到值得引。** focus trap / live region / `BackHandler` / reduce-motion 这类。纯视觉的东西（separator / skeleton / badge）自己写更便宜——SIGLA-618 已裁定 skeleton 走 NativeWind 内置 `animate-pulse`，零新代码零新依赖。

**3. 不污染样式层。** className 全部用本仓 23 个 token；🔒 **不得引入第二套 token 词汇、不得改 `inlineRem`、不得加 `darkMode:'class'`、不得引入 `tailwind-merge`**。

**已认的成本**：🟠 每个 `@rn-primitives/<x>` 都把 `@radix-ui/react-<x>` 列为**硬 `dependencies`**（不是 optional、不是 peer）。引 N 个浮层 ≈ 往 `node_modules` 拉进 N 棵 Radix DOM 依赖树及其 `react-dom` peer。**不进 native bundle**（上方实证），但吃安装体积、pnpm 解析时间、CI，并给 `pnpm audit` / Renovate 增加一批与 RN 无关的噪声面。**这是引入时要逐个认的账，不是可以假装没有的东西。**

### 决策 3：自建 25 原语一个不动，零迁移

本仓 `src/ui/index.ts` 的 25 个导出原语与 RNR 32 组件的**概念重叠只有 7 个**（`button` / `card` / `badge` / `switch` / `tabs` / `separator` / `skeleton`），且**视觉语义全部对不上**——本仓 `Btn` 的变体轴是交易涨跌语义（accent/up/down/surface/ghost），RNR 是 web 语义（default/destructive/outline/secondary/ghost/link）；本仓 `Tag` 的 mono 数字 + 涨跌 tone 是交易稿刚需，RNR `badge` 无；`LineTabs` 的下划线指示器带 `lineTabsMath` 纯函数单测，RNR `tabs` 无。**无法直接替换，替换也是净负。**

另有一整族 RNR 永远不会有的交易域专属原语：`SideToggle` / `Coin` / `Row` / `Stepper` / `PercentSlider` / `Header` / `Inset` / `SectionTitle` / `SettingsGroup` / `SettingsRow` / `MarketListEmpty` / `AreaCurve` / `Sparkline` / `Blockie` / `SheetHost` 族。

⇒ **本决策的 blast radius 是零**：不抄任何源码、不改任何 className、不改 `metro.config.js` / `tailwind.config.js` / `global.css`。

### 决策 4：主题模型不可让步

`palette.ts` 单一真相源 + NativeWind `vars()` 打在根 `<View>` 沿 React 树继承 + `palette.test.ts` 钉死镜像语义与对比度闸（ADR-0114 / ADR-0118）。

🔒 **任何第三方 UI 组件接入都不得**：引入第二套 token 词汇 · 改 `inlineRem` · 加 `darkMode:'class'` · 引入依赖 NativeWind `colorScheme` 解析的 `dark:` variant。

🟢 **一条有利事实（将来真要接 portal 时直接用）**：本仓 `vars()` 注入在根 `<View>`，**teleport 的 body 只要 host 在那个 View 之内就自动继承主题变量**（gorhom 已验证）。未来的 `<PortalHost/>` 摆对位置即可，不需要为它另造一套主题传递。

### 决策 5：真要引第一个 `@rn-primitives` 浮层时的前置清单

本 ADR 不引任何东西，但把门槛写死，避免下次有人绕过去：

1. 🔴 **先在当前基线实测 `FullWindowOverlay`**。ADR-0063 判它出局的实测是在 RN 0.81.4 + reanimated 4.1 + screens 4.16 上做的，当前基线是 RN 0.86.3 + reanimated 4.5.1 + worklets 0.10.1 + screens ~4.26，**本 ADR 未重测**。**并且**：ADR-0063 的失效面是「`FullWindowOverlay` 包住 `BottomSheetModal` 本身」，RNR 是用它包**自己的**浮层——两者是不同实例，**旧结论不外推到新用法**。这条必须实测，不许两边互相引用。
2. **`<PortalHost/>` 的落点要重裁一次 provider 排序**。`@rn-primitives/portal` 是模块级 zustand store，与 gorhom 的 `@gorhom/portal` 是两套互不知情的 teleport；host 位置直接决定「sheet 里能不能开 Select」「Select 里能不能读到 QueryClient / 主题变量」。ADR-0063 决策 3 + `RootLayout.tsx` 的大段注释已经为 gorhom 排过一次，新增 host 要重排。
3. 🔴 **metro 双实例 footgun 必须先验。** `@rn-primitives/portal` 的失效机制与 ADR-0063 决策 3 描述的**逐字同构**：若 metro 解析成两个模块实例，则 Portal 写实例 A、PortalHost 读实例 B ⇒ **浮层静默不出现、零 error**。本仓已在 `react-native-css-interop` / `valtio` / `@gorhom/bottom-sheet` 三处踩过，`metro.config.js` 至今留着两段 canonicalize 代码。
4. **z-order 双端不对等要各自 QA**：iOS 走独立 `UIWindow`（恒在所有 RN 内容之上，含 gorhom sheet），Android 走裸 `Fragment`（z-order 由 host 在树里的位置决定）。且 `FullWindowOverlay` 另起 UIWindow，`react-native-gesture-handler` 在其中的行为需实测。

## Considered Options

- **全量引 RNR 替换自建 25 原语** — 否。概念重叠只有 7 个且视觉语义全不对，替换 = 把交易稿专属观感换成 shadcn 通用观感，是产品倒退；另外 18 个原语 RNR 根本没有。
- **只抄 RNR 的 11 个浮层族填缺口，自建原语保留** — 否。需求侧实测为零（72 处 `openSheet`、0 处手搓浮层、书面裁决「触屏 tooltip = sheet」），而代价侧是全部三条摩擦（双源主题 / `inlineRem` 全局位移 / 第二套 portal + 静默 no-op）。**为零需求付全额代价**。且「只抄一个 Dialog」这种最小切口**不存在**——抄 `dialog` 连带 `text` + `icon` + `native-only-animated-view` 三个源码文件，`icon` 强制 `lucide-react-native`，`text` 强制 `@rn-primitives/slot` + `cva`。
- **抄 RNR 浮层但逐个改写 className 到本仓 token** — 否。改写之后 copy-paste 的「跟上游」价值归零，每次上游更新都要重做一遍 diff，等于用 registry 的成本买了一份一次性源码。要这个效果，直接用 `@rn-primitives/*` 自己贴 className 更干净（正是决策 1）。
- **抄 RNR 但保持 `inlineRem: 14` 不改** — 否。RNR 组件的尺寸是在 16 下设计的，不改 = 所有抄进来的组件尺寸系统性偏小 ~12.5%，要逐个调；调完同样丧失跟上游能力。
- **维持 ADR-0035 原样不动** — 否。0035 的判据射不到 copy-paste registry 这个形态，留着它等于给下一个人留一道可以合法绕过去的门。**本 ADR 必须改这条规则，哪怕结论方向没变。**
- **先切一张 `FullWindowOverlay` 重测票并 block 本票** — 否。若决策 1 成立（不抄浮层），这个实测**没有消费方**，是纯沉没成本。代价已认：本 ADR 明写它**未重测**，并把它放进决策 5 的前置清单，由第一个真要引浮层的票去做。

## Consequences

- **零新增依赖、零迁移、零 blast radius。** `package.json` / `metro.config.js` / `tailwind.config.js` / `global.css` / 444+ className 全部不动。
- **规则扩容了，结论方向没变——这两件事要分开读。** 本 ADR 不是「维持现状」：它把 ADR-0035 决策 3 的判据从「是不是运行时包」改写成「**它把什么带进这个仓**」（拖尾运行时依赖 + token 词汇 + 构建配置），从而**首次覆盖 copy-paste registry 这个形态**，并把 `@rn-primitives/*` 明确升格为批准来源——这是新增的、可执行的授权，不是对旧决定的复述。
- **`apps/mobile/AGENTS.md` 加一行硬规则**：新建 UI 原语的顺序是「**先问能不能用 bottom sheet；不能 ⇒ `@rn-primitives/<x>` 自己贴本仓 className；两者都不行才手搓**。🔴 禁止抄 `react-native-reusables` registry 源码（它连带 shadcn token 词汇 / `dark:` variant / `inlineRem: 16`）」。
- 🔴 **`FullWindowOverlay` 在当前基线上的行为是已知的未知。** ADR-0063 的结论**只对「包住 gorhom sheet」这一用法成立，不外推**。任何引用它来论证别的用法都是越界。
- **本 ADR 暴露出的唯一真缺口是 sheet 外的通用输入原语**：`SheetTextInput` / `SheetField` 是 gorhom sheet 专用（键盘避让必经），**sheet 外没有通用输入原语**——与 SIGLA-618 裁定引 `react-native-keyboard-controller` 治「非-sheet 全屏表单」是同一个面（下单票据 5 个裸 `TextInput`、Transfer / Withdraw 的父 ScrollView 零避让）。**自建，不抄 RNR 的 `input`**（那个组件本身只是薄样式，不带 a11y，过不了决策 2 的判据 2）。已切实现票。
- **判据⑥ 在本 ADR 上按 SIGLA-620 的三态措辞落③态**（矩阵无收录 ⇒ 由判据①②④ 独立举证 + 登记复核触发条件）：`@rn-primitives/*` 不在 Expo `bundledNativeModules.json` 里，因为它是纯 JS——那份清单只覆盖 Expo 自己 vendored 的**原生**模块。
- **复核触发条件**：① 出现用 bottom sheet 表达不了的浮层需求（决策 2 判据 1 转真）；② RNR 或其上游把主题模型从双源手工同步改成单源（那时样式层的主要反对理由消失，可重评）；③ NativeWind v5 / Tailwind v4 落地本仓（ADR-0037 的前向迁移路线），届时 RNR 的 uniwind flavor 与本仓的档位关系要重算。
