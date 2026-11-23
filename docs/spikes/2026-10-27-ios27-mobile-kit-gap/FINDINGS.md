# Mobile kit 全面对齐 iOS 27：差异清单与 apps/mobile 影响评估

> 2026-10-27 · 只读调研，未动 canvas / 代码。目标口径：**全面向 iOS 27 靠，含 Liquid Glass 材质与系统色**（大佬定）。
> 判官：Apple HIG（JSON 端点读取）+ SwiftUI/UIKit 文档 + WWDC25/26 session。HIG 不公布的组件尺寸标 **[待实测]**，凭记忆的数标 **[记忆]**，不得直接落稿。

## 0. 结论速览

1. **这不是改 kit，是改 mobile 的视觉基座。** kit 与 `apps/mobile/src/ui` 同名对照（ADR-0193），全面 iOS 化会同时推翻 **7 份已裁决 ADR**（§2），需先写新 ADR 再动手。
2. **有两个硬阻塞要先解**：
   - 本机 Xcode **26.6**，模拟器只有 iOS 18.4 / 26.5，**没有 iOS 27 SDK / 运行时**。iOS 27 的玻璃新观感要用 Xcode 27 重编才生效（WWDC26-269），现在连对照都做不了。
   - HIG **不公布组件尺寸**（导航栏、tab bar、开关、分段、行高、sheet 圆角、按钮各档高度都没有），只在 Apple 的 Figma/Sketch kit 里。要么有人导出 Figma kit 的标注，要么在 iOS 27 模拟器上量原生控件。
3. **canvas 画不出真 Liquid Glass。** kit 是 HTML，玻璃只能用 `backdrop-filter` 近似（现在的 TabBar 就是这么近似的）；折射、自适应明暗翻转、用户透明度滑杆都没法表达。全面 iOS 化后，**材质的判官只能是真机/模拟器，不能是 artboard**。
4. **真正拿到 iOS 外观的路是换原生控件**，不是在 JS 里画得更像。`@expo/ui` 57 已带 SwiftUI `Toggle` / `Picker` / `Slider` / `Button` / `TextField` / `BottomSheet` / `glassEffect` / `GlassEffectContainer`，现在只用了 `Menu` / `ContextMenu`。
5. **Android 要另给方案**：原生 SwiftUI 控件在 Android 不存在（现在 `Menu` 已是 iOS 原生 / Android ChoiceSheet 双轨）。全面 iOS 化 = 两端外观分叉，组件都要有 Android 回退。

## 1. 前置事实

| 项 | 现状 | 对 iOS 27 对齐的含义 |
|---|---|---|
| Xcode / SDK | 26.6（17F113） | 升 Xcode 27；Expo 57 / RN 0.86 对 Xcode 27 的兼容性**未验证** |
| 模拟器运行时 | iOS 18.4、26.5 | 装 iOS 27 runtime 才能对照、量尺寸 |
| 部署目标 | 16.4（CNG 默认，无 expo-build-properties 覆盖） | 玻璃 API 只在 iOS 26+。要么抬到 26，要么 <26 走模糊/实色回退 |
| 原生 iOS 控件 | 仅 Menu、ContextMenu（`@expo/ui`）、NativeTabs、TimePicker（compact）、ActionSheetIOS、RefreshControl、ActivityIndicator | 其余 Toggle / Segmented / Header / Sheet / Button 全是 JS 自绘 |
| 玻璃/模糊依赖 | 无 `expo-glass-effect`、`expo-blur`、`expo-symbols` | `@expo/ui` 自带 `glassEffect` 修饰符；SF Symbols 需新依赖（过 ADR-0126 准入） |
| 字体 | Hanken Grotesk + JetBrains Mono（expo-font） | iOS 系统字是 SF Pro，SF 只出现在原生 tab bar 标签 |
| 字阶 | 固定 px（`MOBILE_TYPE_RAMP`），无 Dynamic Type | iOS 默认正文 17pt，且应随系统字号缩放 |

## 2. 与已裁决 ADR 的冲突（推翻前须新 ADR）

| ADR | 现行裁决 | iOS 27 全面对齐要求 | 冲突程度 |
|---|---|---|---|
| 0118 | 无品牌主色，`primary` 中性（暗 `#f2f2f2` / 亮 `#1f1f1f`）；暗色冷蓝阶梯 n0 `#0c0f16` | 系统 accent（默认 systemBlue `#0088FF` / `#0091FF`）；暗色背景 `#000` / `#1C1C1E` / `#2C2C2E` [记忆，pre-26] | 高 |
| 0139 | 涨跌色三套调色板 × 冷暖，单 hex 源在 trade-settings；classic `#2ebd85` / `#f6465d` | systemGreen `#34C759`/`#30D158`、systemRed `#FF383C`/`#FF4245`（HIG/color） | 中：可新增一套「iOS 系统色」调色板，不动用户偏好机制 |
| 0186 | 字阶入 design-tokens，固定 px，正文 14 | SF Pro + Dynamic Type，正文 17 | 高：交易页密度全变 |
| 0176 | sheet = gorhom JS 绘制（TrueSheet 因关闭吞点击被退役） | 部分高度 sheet 内缩 + 玻璃背景，满高变不透明（WWDC25-323），只有原生 `UISheetPresentationController` 给得出 | 高：回到原生 sheet 就要重新面对 0176 记的 ~335ms 吞点击 |
| 0035 / 0121 | 自研原语 + NativeWind，行为源 `@rn-primitives` | 控件换 SwiftUI 原生（`@expo/ui`） | 中：Menu 已开先例 |
| 0157 | 底部导航 = NativeTabs（系统玻璃），`minimizeBehavior="never"` | iOS 27 有 prominent tab、滚动收起、搜索 tab | 低：已原生，只是配置项 |
| 0195 | 面分 plain / grouped / chat，Apple 式半透明 fill，elevated sheet 作用域 | 基本同向；需补玻璃层（控件/导航层）与内容层的分界 | 低 |

## 3. 基础层差异

### 3.1 颜色

| 槽位 | 现行（mobile） | iOS 27 | 备注 |
|---|---|---|---|
| 暗色底 | n0 `#0c0f16`、n1 `#13171f`、n2 `#1b1f27`、n4 `#2c3039`（冷蓝） | systemBackground `#000`、secondary `#1C1C1E`、tertiary `#2C2C2E` [记忆] | 冷蓝调整体消失 |
| 亮色底 | `#fff` / grouped `#f2f2f7` / panel `#f2f2f7` / chat `#f9f9fb` | 同 Apple 值 | 已对齐（ADR-0195） |
| fill 系 | rgba(120,120,128,·)（Apple systemFill 式） | systemFill 系 | 已基本对齐，透明度逐档核 |
| 主色 / tint | 中性黑白 | systemBlue（或自定 accent） | 见 §2 0118 |
| 涨 / 跌 | 用户可选三套 | systemGreen / systemRed | 见 §2 0139 |
| 警示 / 信息 | oklch 自定义 STATUS | systemOrange `#FF8D28`/`#FF9230`、systemBlue | |
| 文字层级 | foreground / muted-foreground / text-3 / disabled-text | label / secondaryLabel(60%) / tertiaryLabel(30%) / quaternaryLabel | 改为透明度阶梯 [记忆值] |
| 分隔线 | hair | separator（`#3C3C43`@29% / `#545458`@60%）[记忆] | |
| 开关开色 | foreground（黑/白） | 默认 systemGreen，可用 accent | |
| 高对比 | 无 | 每个系统色有 Increased Contrast 值（HIG 已公布） | 新增第五/六种模式 |

> HIG 的 iOS 26 系统色值有公布；**语义色（label/background/separator/fill）HIG 不公布具体值**，最稳的做法是运行时用 `PlatformColor`，而不是把 hex 抄进 token。这会把颜色权威从 design-tokens 部分移到系统，影响 ADR-0184「单一来源」。

### 3.2 材质（Liquid Glass）

- 只用于**控件与导航层**（tab bar、导航栏、浮动按钮、sheet、菜单），**不进内容层**（卡片、行、列表）。HIG/materials 明令。
- 现在 kit / 代码里应换玻璃的：TabBar（已原生）、ChatHeader 浮动控件、ChatComposer 胶囊、Header 返回/右侧按钮、SheetHeader 按钮、sheet 底板、IconButton 浮在内容上的用法。
- 现在 kit 里不该上玻璃的：Card、Row、Callout、ChatBubble、ChatAssetCard——保持实色或标准材质。
- 现行 `--float` + `--elevation-overlay` 阴影是在模仿悬浮；iOS 26 起要求**去掉自定义栏背景与阴影**，交给玻璃 + scroll edge effect。
- 无障碍回退（降低透明度、增强对比、减弱动态）原生控件自动处理；JS 近似实现要自己做。
- iOS 27 用户透明度滑杆**没有 API 可读**，JS 近似玻璃永远跟不上它。

### 3.3 字体与字阶

| 现行 token | 现行 | iOS 对应（Large 默认） |
|---|---|---|
| caption | 11/14 | Caption 2 11/13 |
| label | 12/16 | Caption 1 12/16 |
| body | 14/18 | **Body 17/22**（或 Subheadline 15/20） |
| title | 16/21 | Callout 16/21 |
| title-lg | 18/23 | 无对应（Headline 17/22 或 Title 3 20/25） |
| headline | 20/26 | Title 3 20/25 |
| display-sm | 24/30 | Title 2 22/28 |
| display | 30/36 | Title 1 28/34 |
| display-lg | 36/44 | Large Title 34/41 |

- 字体换 SF Pro（RN 不设 fontFamily 即系统字）；数字列用 SF Pro + `fontVariant: ['tabular-nums']` 或 SF Mono 替代 JetBrains Mono。
- SF Pro 有按字号的字距表（17pt −0.43 等），系统字会自动带，不需要再写 `-0.01em`。
- Dynamic Type：要么全量支持（交易页、盘口要按字号重排），要么明确只支持到某档。

### 3.4 形状与尺寸

| 项 | 现行 | iOS 27 |
|---|---|---|
| 圆角规则 | `rFor(h)` 阶梯：≤26→4 / ≤36→6 / ≤42→8 / ≤50→12 / 否则 14 | 三类：fixed、**capsule（h/2）**、**concentric（父圆角 − 内边距）**；iOS 26 起 bordered 按钮默认胶囊 |
| sheet 圆角 | 20 | 系统值、与屏幕圆角同心 [记忆 ≈38，待实测] |
| 卡片圆角 | 14 | 内容层 fixed，grouped 列表圆角同心化 [待实测] |
| 最小命中区 | 未统一；IconButton hitSlop 到 48 | 44×44（最小 28×28） |
| 控件高度 | 24 / 32 / 40 / 48 / 56 | `controlSize` mini / small / regular / large / extraLarge，iOS 各档高度未公布 [待实测] |
| 阴影 | control `0 1 2`、overlay `0 4 16`、modal | 导航/控件层交给玻璃；内容层基本无阴影 |
| 图标 | Ionicons（约 60 个）+ 5 个自定义 tab 图标 | SF Symbols（需 `expo-symbols`；Android 回退） |

## 4. 逐组件差异清单（kit 31 件）

改动类型：**T** = 只改 token 值 · **R** = JS 重画 · **N** = 换原生控件 · **K** = 保留（iOS 无对应，按新 token 调） · **D** = 删除/合并

| # | 组件 | 现行要点 | iOS 27 对应与差异 | 类型 | 代码用量（处/文件） |
|---|---|---|---|---|---|
| 1 | Icon | Ionicons 线性 | SF Symbols；tab 用实心符号 | N | 全局 |
| 2 | Button | 7 变体 × 5 档，阶梯圆角，700 字重 | SwiftUI 样式 glass / glassProminent / bordered / borderedProminent / plain；默认胶囊；roles primary/cancel/destructive；每屏 ≤2 个 prominent | N 或 R | 229 / 125 |
| 3 | IconButton | 40，阶梯圆角，badge 点 | 栏内按钮 = 玻璃圆形 44；返回/关闭用标准字形 | N/R | 12 / 10 |
| 4 | CardButton | 40/32 实色 fill | bordered 按钮 | D→Button | 9 / 6 |
| 5 | Field | 浮动标签，52/46/48/56 | iOS 无浮动标签；表单用左标签或 placeholder + 尾部清除按钮 | R（推翻 ADR-0136） | 36 / 25 |
| 6 | TextareaField | 圆角 14，计数 | 系统 TextField 多行 | R | 3 / 3 |
| 7 | ChatComposer | 胶囊 48，`--float` + 阴影 | 玻璃胶囊，发送按钮 glassProminent | R + 玻璃 | 1 / 1 |
| 8 | ChatBubble | r22，用户泡 primary 色 | 内容层，保留；用户泡色随 accent | K | 2 / 1 |
| 9 | BotAvatar | 固定 12 色 | 内容层，保留 | K | 8 / 7 |
| 10 | ChatHeader | 浮动 40 胶囊控件 + 渐变 | 原生导航栏 + 玻璃按钮 + scroll edge effect | N | 1 / 1 |
| 11 | ChatAssetCard | 圆角 16 | 内容层，圆角同心化 | T | 1 / 1 |
| 12 | SearchField | 44，r12，fill-2 | 系统搜索框（胶囊）；位置：搜索 tab / 底部工具栏 / 列表上方 | N | 10 / 9 |
| 13 | DropButton | 32，fill-2 | 原生下拉菜单按钮（Menu） | N | 8 / 5 |
| 14 | Segmented | 自绘，滑块带阴影 | 原生 `Picker(.segmented)`（玻璃滑块） | N | 18 / 14 |
| 15 | LineTabs | 下划线指示器 | iOS 无对应；保留或改 segmented | K | 16 / 16 |
| 16 | PillTabs | 小药丸 | iOS 无对应；保留，形状改胶囊 | K | 4 / 4 |
| 17 | Toggle | 自绘 40×24，开=前景色 | 原生 Toggle（开=绿，拖动时玻璃）；尺寸 [记忆 ≈64×28，待实测]；HIG：开关样式只放列表行 | N | 17 / 12 |
| 18 | Checkbox | 18/14 方框 | iOS 无复选框；列表行尾对勾 | D/R | 10 / 10 |
| 19 | Tag | 圆角 4，涨跌浅底 | 无系统对应；保留，用系统色 | K+T | 53 / 28 |
| 20 | Chip | 27 高，r6 | 无系统对应；改胶囊 | K+R | 18 / 13 |
| 21 | Row | 内边距 0/5/9/12.25 | 列表行最小 44 [记忆]，左内边距 16 | T/R | 244 / 56 |
| 22 | SettingsRow | padding 15，14/600 | inset grouped 行：17pt 正文、常规字重、系统 chevron、原生开关 | R | 54 / 24 |
| 23 | Header | 自绘，20/700，hair 底线 | 原生导航栏（inline / large title 滚动收起，玻璃按钮，scroll edge effect，iOS 27 滚动收起） | N | 55 / 50 |
| 24 | SheetHeader | 文字 Cancel/Done，44 高 | 标准字形（xmark / checkmark）玻璃按钮，Done = prominent 着色 | R/N | 53 / 48 |
| 25 | SideToggle | 40，涨跌填色 | 交易专用，保留；或改 segmented 着色 | K | 3 / 3 |
| 26 | PercentSlider | 自绘轨道 + 节点 | 原生 Slider + ticks（iOS 26 起），拖动时玻璃 | N | 8 / 8 |
| 27 | ChangeBadge | mono 12/700 | 保留，系统色 | K+T | 0 消费方 |
| 28 | Callout | 10% 色调，r14 | 内容层，保留，系统色 | K+T | 38 / 25 |
| 29 | EmptyState | 图标块 + 标题 | `ContentUnavailableView`（`@expo/ui` 已有） | N | 7 / 6 |
| 30 | TabBar | HTML 近似 iOS 26 玻璃 | 已原生 NativeTabs；kit 需更新到 iOS 27（prominent tab、滚动收起、搜索 tab） | T（只改稿） | 原生 |
| 31 | ThemeSwitch | 仅 canvas | 不变 | — | — |

**示例板与容器样板**也要跟着改：Sheet 样板（`--rad-sheet` 20、40×4 抓手、自定义 scrim）→ 系统 sheet；SettingsGroup 样板 → inset grouped；Card 样板圆角同心化。

**kit 与代码现存的不一致**（与本次无关，顺带报告）：kit 有 Row `info` 色调而代码没有；代码有 Chip `suggestion` 变体、Header `large` 模式而 kit 没有；ADR-0193 列的 BackButton / BottomActionBar / Input 未进 kit；gen_kit.py 里 5 处「代码尚未实现」注释已过期。

## 5. 对 apps/mobile 的影响评估

### 5.1 按改动层分级

| 层 | 改什么 | 传播方式 | 工作量 | 风险 |
|---|---|---|---|---|
| A. token 值 | `packages/design-tokens` 的 mobile-dark / mobile-light 色值、字阶、圆角、阴影 | `pnpm tokens:generate` 自动传到全部消费点；web 模式独立，不受影响 | 小 | 中：全 App 视觉一次性变化，截图回归全红 |
| B. 字体与字阶 | Hanken/JetBrains → SF；正文 14→17；可选 Dynamic Type | 改 fonts.ts + typeRamp；所有文本 | 中 | **高**：交易页、盘口、持仓密度下降约 20%，要逐屏重排 |
| C. 原语换原生 | Toggle、Segmented、Slider、SearchField、DropButton、EmptyState、Button（可选） | 改 `src/ui` 内部，API 尽量不变 | 中 | 中：`@expo/ui` Host 尺寸测量、主题注入、Android 回退各要一套 |
| D. 导航栏原生化 | 55 处 Header 换 native-stack header（现全局 `headerShown:false`） | 改路由配置 + 50 个屏 | 大 | 高：自定义标题区（币对选择、bot 头像）要塞进原生 header |
| E. sheet 原生化 | 187 处 `openSheet` 底座从 gorhom 换原生 sheet | 宿主内部替换，`openSheet` 契约可保留 | 大 | **高**：ADR-0176 已证实原生 sheet 关闭后约 335ms 吞点击，没有新解法前等于重踩 |
| F. 图标 | Ionicons → SF Symbols | 约 60 个图标逐个映射 | 中 | 低；Android 需保留 Ionicons |

### 5.2 重点风险

1. **金融配色**：涨跌色是用户偏好（ADR-0139），不能被系统色直接覆盖。建议新增「iOS 系统」调色板作为选项之一，而不是改掉 classic。
2. **信息密度**：iOS 默认字阶面向通用 App，交易界面照搬会明显变稀。可以只在设置/表单/对话类屏用系统字阶，交易面保留紧凑字阶——但这已经不是「全面」对齐，需要大佬定。
3. **sheet 吞点击**：是放弃原生 sheet 的直接原因，没有新证据前不建议回原生。替代：gorhom 底板上叠 `glassEffect` 近似部分高度的玻璃外观。
4. **Android**：全部原生替换都要 Android 回退，两端外观会分叉；Android 是否也跟 iOS 风格要定。
5. **iOS < 26 用户**：部署目标 16.4，玻璃在旧系统上没有。要么抬目标到 26（砍用户），要么做回退。
6. **验证成本**：截图基线、Maestro 用例、Gallery 79 个 story、canvas 56 屏 artboard 都要重做。

### 5.3 建议分期

| 期 | 内容 | 前置 |
|---|---|---|
| 0 | 升 Xcode 27 + iOS 27 runtime，验证 Expo 57 能编；在模拟器量原生控件尺寸，补上本文所有 [待实测] | — |
| 1 | 写新 ADR：iOS 27 对齐范围、主色、涨跌色、字体字阶、Android 策略、部署目标；明确 supersede 哪几份 | 期 0 的实测数据 |
| 2 | token 层（A）+ 图标（F）+ 低风险原生替换（Toggle / Segmented / Slider / EmptyState / DropButton） | ADR |
| 3 | 字体字阶（B），逐功能区重排 | 期 2 |
| 4 | 导航栏原生化（D）；sheet 外观（E，先做 gorhom + 玻璃近似） | 期 3 |
| 每期同步 | 改 `gen_kit.py` → 发布 canvas → `design-pull`，kit 与代码同票 | — |

## 6. 需要大佬拍板

> **已裁决（2026-10-27）→ [ADR-0203](../../adr/0203-mobile-align-ios-27-native-controls-and-liquid-glass-keep-brand-domain-layer.md)**：控件 / 导航 / 材质跟 iOS 27，品牌与交易领域层保留 Sigla。强调色 = 品牌海港青（不用 systemBlue），主操作填充维持中性；涨跌色、字体、字阶不动；sheet 留 gorhom 只改外观；Android 不跟；最低系统维持 16.4。下列问题与 §2 的冲突表以 ADR-0203 为准。

1. 主色：用 systemBlue，还是自定一个 accent，还是保持中性（ADR-0118）？
2. 涨跌色：新增「iOS 系统」调色板作为选项，还是直接替换默认？
3. 字体：全量换 SF Pro？数字列用 SF Mono 还是 SF Pro 等宽数字？
4. 字阶：交易面是否豁免 17pt 正文？是否支持 Dynamic Type？
5. sheet：接受 gorhom + 玻璃近似，还是重开原生 sheet（需新解法应对吞点击）？
6. Android：跟随 iOS 风格还是保留现行风格？
7. 部署目标：抬到 iOS 26，还是给 <26 做回退？

## 7. 实测基线：iOS 26.5（iOS 27 复测待 Xcode 27.1）

2026-10-27，Xcode 26.6 + iPhone 17 Pro 模拟器（402×874），默认字号 Large。探针是一个单文件 UIKit + SwiftUI app，在专用模拟器上跑完即删。原始 JSON 与截图在会话 scratchpad，iOS 27 用同一脚本复测后两版并列。下表覆盖 §3、§4 中对应的 [记忆] / [待实测] 值。

| 项 | iOS 26.5 实测（pt） | 原记忆值 |
|---|---|---|
| 屏幕 | 安全区 上 62 / 下 34；系统边距 16；屏幕圆角 62 | 边距 16/20 |
| 按钮高度（bordered / prominent / glass / glassProminent） | mini 28 · small 28 · regular 34.33 · large 50.33 · extraLarge 50.33（26.5 上与 large 相同） | regular ≈34–36，large ≈50 |
| 按钮圆角 | 全部 h/2（胶囊） | — |
| 仅图标玻璃按钮 regular | 42×30 | — |
| 开关 | 61×28，r14，开色 systemGreen（SwiftUI 布局框；视觉 63×28，见 §8.1） | ≈64×28 |
| 分段控件 | 高 31，r15.5（胶囊）（SwiftUI 布局框；视觉 32、r16，见 §8.1） | — |
| 滑杆 | 高 34（SwiftUI 31）；轨道 6，r3；滑块 37×24 | — |
| 文本框 roundedRect | 高 34，r5 | — |
| 搜索框 | 44（UISearchBar 整体 64） | — |
| 导航栏 | inline 54；大标题 106 | inline 44 |
| 栏按钮 | 44×44 玻璃圆，r22，左右距边 16 | — |
| tab bar | 悬浮底板 360×62，左右各缩进 21；底部占位 83 | — |
| inset grouped 列表 | 行高 53（默认 cell + 箭头）；外缩进 20；文字缩进 16；分区圆角 **26** | 行 44，圆角 ≈10 |
| 列表字号 | cell 17 常规；分区头 17 半粗；脚注 13 | — |
| sheet medium | 宽 386（左右缩进 8）；圆角 上 38 / 下 56.2（与屏幕同心） | ≈38 |
| sheet large | 满宽；圆角 上 38 / 下 62 | — |
| sheet 抓手 | 36×5，r2.5 | 现行 40×4 |
| alert / action sheet | 320 宽，r34；action sheet 也居中 | — |
| 字体 | SF；各档字号与 §3.3 HIG 表一致 | — |

颜色实测：
- 系统色与 HIG 表逐个吻合。
- 默认 tint = systemBlue `#0088FF` / `#0091FF`；但 `link` 仍是旧值 `#007AFF` / `#0984FF`。
- separator：亮 `#3C3C43` @12%、暗 `#545458` @50%（原记忆值 29% / 60% 是旧版，作废）。
- label 阶梯：secondary 60%、tertiary 29.8%、quaternary 亮 17.6% / 暗 15.7%。
- systemFill：亮 20%、暗 36%。

与现行 kit 的直接对照（结论层面）：
- 按钮高度 iOS 只有 28 / 34 / 50 三档，现行 24 / 32 / 40 / 48 / 56 五档对不上；40 这档（现行最常用的 md）在 iOS 里没有。
- 开关 61×28 比现行 40×24 宽一半多。
- 导航栏 54 比现行 Header 行高 46 高，栏按钮 44 比现行 36 / 40 大。
- 列表行 53、分区圆角 26，比现行 SettingsRow（约 48–64）和卡片圆角 14 都更大更圆。
- sheet 圆角 38 + 底部同心，现行是 20 直角落底。

未测到：`.searchable` 高度、搜索框圆角、玻璃的模糊/色调参数（无 API）；UIFont `lineHeight` 不等于 HIG 行距，行距以 HIG 表为准。

### 7.1 iOS 27.0 复测（Xcode 27.1 / iOS 27.1 SDK）

同一探针、同机型（iPhone 17 Pro）。共 1122 个数值，217 个与 26.5 不同，其中大部分是私有视图类名变化；**真正影响设计的只有下面几项，其余（按钮各档高度、开关、滑杆、文本框、列表、alert、字体、系统色、语义色）与 26.5 完全一致**，§7 表格对 iOS 27 同样成立。

| 项 | iOS 26.5 | iOS 27.0 |
|---|---|---|
| 导航栏按钮（玻璃圆） | 44×44，r22，距边 16 | **36×36**，距边 20（宿主视图框；视觉玻璃圆仍是 44×44、距边 16，见 §8.1）；导航栏改成一整条 54 高的满宽玻璃底板 |
| 导航栏高度 | inline 54 / 大标题 106 | 不变 |
| sheet medium 底部圆角 | 56.2 | **54** |
| sheet large 底部 | 圆角 62（与屏幕同心） | 底部不再单独设圆角，贴边 |
| sheet 抓手 | 36×5，r2.5 | **60×4，胶囊** |
| 分段控件选中块 | 未测到 | 高 27，r13.5（胶囊），外框 31（布局框；视觉选中块 28 r14、外框 32，见 §8.1） |
| tab bar 选中项 | 未测到 | 底板内胶囊 98×54，r27 |
| 仅图标玻璃按钮 regular | 42×30 | 42×31 |
| `controlSize(.extraLarge)` | 同 large（50.33） | 仍同 large |
| opaqueSeparator | 亮 `#C6C6C8` / 暗 `#38383A` | **亮 `#E7E7E8` / 暗 `#2A2A2C`**（变淡） |

模拟器说明：Xcode 27.1 自带的 iOS 27.1 模拟器系统**只支持 iPhone Duo（折叠屏）**，普通 iPhone 要用 iOS 27.0 运行时（`xcodebuild -downloadPlatform iOS` 下载的就是 27.0，24A434）。用 27.1 SDK 编、最低系统设 27.0 即可装到 27.0 模拟器。

### 7.2 Expo 57 用 Xcode 27.1 编译

- 独立 worktree（HEAD `c62d7f888`）里 `expo prebuild -p ios --clean` → `pod install` → `xcodebuild`（模拟器、Debug、不签名）：**BUILD SUCCEEDED**。
- 约 4400 条警告全部来自 RN / 第三方 Pod（nullability、`@deprecated` 文档同步、legacy architecture 弃用），无新增错误。
- 坑：shell 没有 UTF-8 locale 时 CocoaPods 1.17 在 Ruby 4 下直接崩（`Encoding::CompatibilityError`），与 Xcode 无关；要 `LANG=en_US.UTF-8`。
- 坑：Xcode 27 首次启动会把系统级 CoreSimulator 升到 1174.9.2；旧版 CoreSimulatorService 还在跑时，27 的 `simctl` 会把它重启，**正在运行的其他模拟器会被断开**。之后 26.6 与 27.1 的 `simctl` 都能正常用。
- 官方口径：Expo 只说 SDK 58（beta，随 RN 0.88 转正）面向 iOS 27；SDK 57 没有承诺支持 Xcode 27，以上是实测结论。EAS 云构建镜像目前仍是 Xcode 26.6。

### 7.3 🔴 能编过 ≠ 能跑：iOS 27 启动即崩

- 现行仓库（expo 57.0.21）用 Xcode 27.1 编出的包，在 iOS 27.0 模拟器上**一启动就崩**，JS 还没加载。
- 崩溃日志：`EXC_BREAKPOINT / SIGTRAP`，栈顶 `___UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption_block_invoke`（UIKitCore）。即 iOS 27 拦下了**没采用 UIScene 生命周期**的 App（Info.plist 无 `UIApplicationSceneManifest`）。
- **影响生产**：已确认的是：只要用 Xcode 27 出包，现行 App 在 iOS 27 上无法启动。未确认的是：现在用 Xcode 26 出的线上包装到 iOS 27 真机上会不会也被拦（Apple 一般按链接的 SDK 版本决定是否强制）；没有 iOS 27 真机，本次没测。

修法（已在临时 worktree 验证通过，主仓未改）：

1. `expo` 升到 SDK 57 最新补丁（≥ 57.0.23，实测用 57.0.31），并 `npx expo install --fix` 对齐（约 20 个 expo-* 包同步升补丁，含 `@expo/ui` 57.0.17→57.0.26、`expo-router` 57.0.20→57.0.29、`expo-notifications` 57.0.22→57.0.24）。
2. 新增 `expo-build-properties@57.0.22`，`app.json` 插件加 `["expo-build-properties", { "ios": { "enableSceneSupport": true } }]`。旧补丁会直接报错：`ios.enableSceneSupport requires Expo SDK 57.0.23 or a newer SDK 57 patch`。
3. prebuild 后 Info.plist 出现 `UIApplicationSceneManifest`（delegate `EXExpoAppSceneDelegate`），Xcode 27.1 编译通过。

结果：iOS 27.0 模拟器正常启动，JS bundle 加载（6776 模块），Bot / Markets / Trade / Explore / Account 五个 tab 均正常渲染，无红屏 / LogBox；原生 tab bar 呈 iOS 27 玻璃悬浮胶囊，列表从下方穿过；交易页币对选择 sheet（gorhom）打开、下滑关闭正常。唯一报错是 `expo-notifications` 读推送注册信息失败（模拟器无推送，预期内）。

说明：
- 这只验证了未登录态的浏览路径；登录、签名、下单、深链（scene 生命周期改了 URL 事件的分发路径）、推送、Face ID 都没测。
- 升级 SDK 58 时要删掉 `enableSceneSupport`（58 起模板自带 scene 支持，该项变为 no-op）。
- 这条应作为独立票处理：它与 kit 对齐无关，是 App 能否在 iOS 27 上运行的前提。

## 8. Mobile kit 逐件几何校准审计（SIGLA-1718，2026-10-29）

对象：`tooling/design-canvas/src/gen_kit.py` 全部 52 件（含 ⑤ 新补件）。来源顺序按 ADR-0203 决策 11 补充：① 本文 §7 / §7.1 实测 → ② Figma iOS 27 Kit（`figma-ios27-kit/specs.json`）→ ③ 冲突项在 iOS 27.0 模拟器补测，实测胜。

补测环境：Xcode 27.1 编、iOS 27.0（24A434）专用模拟器 iPhone 17 Pro（402×874，浅色，默认字号），测完即删。探针 [`ios27-probe/probe.swift`](ios27-probe/probe.swift)（UIKit + SwiftUI 单文件，按启动参数摆一屏后导出视图树），圆角用 [`ios27-probe/radius.py`](ios27-probe/radius.py) 在 3x 截图上按边缘拟合。截图都在 [`ios27-probe/`](ios27-probe/)。

复跑（`$UDID` 换成自建的 iOS 27.0 iPhone 17 Pro，别用共享模拟器）：

```bash
cd docs/spikes/2026-10-27-ios27-mobile-kit-gap/ios27-probe && mkdir -p Probe.app
# Probe.app/Info.plist 至少要有 CFBundleIdentifier=com.sigla.geomprobe、CFBundleExecutable=Probe、MinimumOSVersion=27.0、UIApplicationSceneManifest
DEVELOPER_DIR=/Applications/Xcode-27.1.0.app/Contents/Developer xcrun --sdk iphonesimulator swiftc \
  -target arm64-apple-ios27.0-simulator -O probe.swift -o Probe.app/Probe && codesign -s - --force Probe.app
xcrun simctl install $UDID Probe.app
xcrun simctl launch $UDID com.sigla.geomprobe <mode>   # 等 4s 再截图
xcrun simctl io $UDID screenshot <mode>.png
# 视图树 JSON：$(xcrun simctl get_app_container $UDID com.sigla.geomprobe data)/Documents/<mode>.json
python3 radius.py <mode>.png <面板中线 x> <起扫 y> <左边扫描行 y> <亮度阈值> [gt|lt] [bottom]
```

mode：`controls`（开关 / 分段各档 / 滑杆 / 文本框 / 按钮 / 玻璃圆按钮）、`alert`、`actionsheet`、`sheet-medium`、`sheet-large`、`menu`、`menu-actions`、`nav`（push 页，返回键 + 双按钮合组）、`nav-root`、`nav-large`、`nav-sheet-push`、`cuv`（ContentUnavailableView + 参考字号）、`cuv-fit`（固有高度，含空串标题，§8.4）；`uikit`、`alert-plain` 是对照用，§8 未引。`menu` / `menu-actions` 靠私有 API `_presentMenuAtLocation:` 代替点按弹出，以后的 SDK 若去掉它，菜单不会弹出，dump 里也就没有菜单。

### 8.1 方法更正：布局框 ≠ 视觉边界

§7 / §7.1 的部分数取的是 SwiftUI 布局框或宿主视图框，系统实际画出来的更大：

| 件 | 布局框（§7 / §7.1 记录值） | 视觉（像素量） |
|---|---|---|
| 导航栏按钮 | 36×36、距边 20 | **44×44、距边 16**（玻璃向外扩 4；系统返回键宿主框本身就是 44） |
| 开关 | 61×28 | **63×28**（UISwitch 本体 63，溢出 SwiftUI 框） |
| 分段 regular 轨 / 选中块 | 31 / 27 | **32 / 28** |

kit 画的是视觉，按右列取。其余 §7 / §7.1 值（按钮各档高、滑杆、sheet、alert）复核一致。

圆角拟合的误差：系统用连续曲线，按圆弧拟合会有偏差，且偏差不是常数。对照已知值：alert（layer r34）拟合 35.6、sheet 顶（§7.1 r38）拟合 39.6，都偏大约 1.6；medium 底（§7.1 r54）拟合 54.2，几乎不偏；菜单没有实心面板可拟，拟的是 1px 描边线，得 34.3。所以拟合值只用来判断「和已知值是不是同一档」，不当精确值用；下表各项的裁决都落在 0–1.6 的误差内。

### 8.2 冲突项裁决

| 冲突 | Figma | 模拟器实测 | 裁决 | 截图 |
|---|---|---|---|---|
| Toggle 尺寸 | 64×28，滑块 38×24 | 视觉 63×28，滑块 37×24、内缩 2 | 取实测 63×28 → SIGLA-1725 | `controls-toggle-segmented-slider-buttons.png` |
| Segmented 高度 | Large 50，选中块 46 | regular（含 mini / small）32 / 28；large 与 extraLarge 49 / 45（布局框 48）。Figma 画的是 Large 档 | 不是同档，没有冲突。kit 只收 App 用的 regular，按视觉改 32 / 28 → SIGLA-1725 | 同上 |
| Text Field 圆角 26 | Alert 里的文本框 272×52、r26 | Alert 文本框 290×48、r24（胶囊）；独立 `.roundedBorder` / `UITextField.roundedRect` 34 高、r5 | Figma 这个件只属于 Alert，kit 没收 Alert。MobileField 是 Sigla 浮动标签输入框（内容层），保留具名圆角（rad-card 14 / rad-xl 12），不改 | `alert-textfield.png` |
| 外圆角 34 vs sheet 顶部 38 | Sheet 混合圆角，Menu / Alert / Action Sheet r34 | sheet 顶 38（拟合 39.6）、medium 底 54（拟合 54.2）；UIMenu 34（拟合 34.3）；alert / action sheet layer r34 | 两类件各有各的值，不冲突：sheet 38 / 54，菜单与 alert 34。kit 现值都对 | `sheet-medium.png` `sheet-large-top.png` `menu-selection.png` `alert-textfield.png` `action-sheet.png` |
| sheet medium 宽 | 390（左右缩进 6） | 386（缩进 8） | 取实测，kit 现值 8 对 | `sheet-medium.png` |
| 导航栏按钮 | Toolbar Button Group 44×44 | 视觉 44×44、距边 16（见 8.1） | Figma 对、§7.1 记错；kit 36 要改 → SIGLA-1724 | `nav-bar-buttons.png` `nav-back-and-group.png` |
| 菜单宽 / 行高 | 宽 238，行高未给（kit 取 HIG 44） | 宽 250（短标签），行 42，面板上下内边距 10、左右 0 | 取实测 → SIGLA-1726 | `menu-selection.png` `menu-actions.png` |
| 滑杆滑块 | 38×24 | 37×24；轨道 6、r3 | 取实测，kit 现值对 | `controls-…png` |
| Alert 宽 | 300，按钮 272×48 | 320，按钮 288×48、r24；文本框 290×48 | kit 不收 Alert（ADR-0203 决策 11 补充），只记录，屏用到时取实测 | `alert-textfield.png` |
| 大号玻璃图标按钮 | Symbol 50×50 | SwiftUI `glass` + `circle`：regular 31、large 47、extraLarge 同 large | 代码 GlassIconButton 用 large 档，画出来约 47，比系统栏按钮 44 大 → SIGLA-1724 | `controls-…png` |

### 8.3 偏差表（kit 全部 52 件）

「来源」列：§7 = 模拟器实测；F = Figma；补 = 本次补测；B = Sigla 自有（ADR-0203 决策 1：品牌与交易领域层，iOS 无对应）。✔ = 一致不改。

| 件 | 属性 | kit 值 | 实测 / Figma 值 | 来源 | 裁决 |
|---|---|---|---|---|---|
| Icon | 字形 | SF 近似 path，24 网格 | SF Symbols | §3.4 | ✔ 材质 / 字形判官是模拟器 |
| Button | 高 / 圆角 | 28 / 34.33 / 50.33，胶囊 | 28 / 34.33 / 50.33，胶囊（F Large 50） | §7、补 | ✔ |
| IconButton | 尺寸 | 40 圆，图标 20 | 内容层图标键，无系统件；命中 44 归代码 hitSlop | B | ✔ |
| GlassIconButton | 尺寸 | 36×36 | 视觉 44×44 | 补 | **改 → SIGLA-1724** |
| BackButton | 尺寸 | 36×36 | 视觉 44×44、距边 16 | 补 | **改 → SIGLA-1724** |
| CardButton | 高 / 圆角 | 34.33 胶囊 | regular 34.33 | §7 | ✔ |
| Field | 高 / 圆角 | 52 / 46 / 48 / 56，r14 / 12 | 无同类系统件（独立文本框 34 r5；Alert 文本框 48 胶囊） | 补 | ✔ 保留（见 8.2） |
| TextareaField | 圆角 | 14 | 无系统件 | B | ✔ |
| ChatComposer | 胶囊 / 发送键 | 48 胶囊，发送 36 圆 | 无系统件（玻璃胶囊近似） | B | ✔ |
| ChatBubble | 圆角 | 22 | 内容层 | B | ✔ |
| BotAvatar | — | — | 内容层 | B | ✔ |
| ChatAssetCard | 圆角 | 16 | 内容层 | B | ✔ |
| SearchField | 高 / 圆角 | 44 胶囊 | 44 胶囊（F 44 r100） | §7、F | ✔ |
| DropButton | 高 | 32 胶囊 | 原生 pull-down 用 bordered regular 时 34.33 | §7 | 不另开票：原生化归 SIGLA-1689（进行中），偏差已记在该票评论里，按它的落地值同步 |
| Segmented | 轨 / 选中块 | 31 / 27 | 视觉 32 / 28 | 补 | **改 → SIGLA-1725** |
| LineTabs | — | 下划线 2 | iOS 无对应 | B | ✔ |
| PillTabs | — | 胶囊 | iOS 无对应 | B | ✔ |
| Toggle | 轨 / 滑块 | 61×28 / 37×24 | 视觉 63×28 / 37×24（F 64 / 38） | 补 | **改 → SIGLA-1725** |
| Checkbox | — | 18 / 14 方框 | iOS 无复选框（ADR-0203 决策 2 留给实现票） | B | ✔ |
| Tag | — | r4 | 无系统件 | B | ✔ |
| Chip | — | 胶囊 | 无系统件 | B | ✔ |
| Row | — | 键值行 | 内容层 | B | ✔ |
| SettingsRow | 内边距 | 竖 15 / 横 12.25（代码是横 15 / 竖 12.25，两边写反） | inset grouped 文字缩进 16、行 ≥ 44 | §7、ADR-0203 决策 5 | **改 → SIGLA-1728** |
| Header | 栏高 | 54 / 大标题 106 | 54 / 106 | §7.1、补 | ✔ |
| Header | 栏按钮 / 合组 | 36×36、距边 20；合组 72×36 | 视觉 44×44、距边 16；双按钮合组约 102×44 | 补、F | **改 → SIGLA-1724** |
| SheetHeader | 槽 / 圆 / 上缘 | 槽 44，圆 36；槽上缘距 sheet 顶 18（圆上缘约 22） | 圆 44，圆上缘距 sheet 顶 16 | 补 | **改 → SIGLA-1724** |
| SideToggle | — | 40 胶囊 | 交易件 | B | ✔ |
| PercentSlider | 轨 / 滑块 | 6 r3 / 37×24 | 6 r3 / 37×24（F 38×24） | §7、补 | ✔ |
| ChangeBadge | — | r6 | 交易件 | B | ✔ |
| Callout | — | r14 | 内容层 | B | ✔ |
| EmptyState | 排版 | 标题 22/28、说明 15/20、间距 8 | 标题约 20 bold、说明约 20 次级色、符号→标题约 20、标题→说明约 0–2 | 补 | **改 → SIGLA-1727** |
| TabBar | 底板 / 选中块 | 360×62 / 98×54 r27，占位 83 | 同（F 2 tab 时选中块 96） | §7.1 | ✔（F 宽度随 tab 数变） |
| ThemeSwitch | — | 画布专用的主题开关 | App 里没有这个件 | — | 不审：不对应 `src/ui` 任何组件，也不出现在屏里 |
| Card | 圆角 | rad-card 14；grouped 26 | inset grouped 分区 26（F Grouped Table View r26） | §7、F | ✔ |
| SettingsGroup | 圆角 / 缩进 | 26；caption / footer 左右 16 | 26；文字缩进 16 | §7 | ✔（屏级外缩进 20 归屏） |
| BottomActionBar | — | 实色栏 | 内容层（ADR-0203 决策 7） | B | ✔ |
| Menu | 宽 / 行 / 内边距 | 238 / 44 / 8 | 250 / 42 / 上下 10、左右 0 | 补 | **改 → SIGLA-1726** |
| Menu | 标签左缘（距面板） | 47（8 + 12 + 勾 17 + 10） | 43（勾在前的选择型） | 补 | **改 → SIGLA-1726** |
| Menu | 外圆角 | 34 | 34 | 补、F | ✔ |
| ContextMenu | 菜单面板 | 同 Menu | 同 Menu；带图标时标签缩进 64 | 补 | **改 → SIGLA-1726** |
| Sheet | medium | 缩进 8，圆角 38 / 54 | 缩进 8，38 / 54（F 宽 390 不取） | §7.1、补 | ✔ |
| Sheet | large | 顶 62，上圆角 38，底贴边 | 同 | §7.1、补 | ✔ |
| Sheet | 抓手 | 60×4 胶囊 | 60×4 | §7.1、补、F | ✔ |
| ChoiceSheet | — | 套 Sheet | 同 Sheet | — | ✔ |
| InfoSheet | — | 套 Sheet | 同 Sheet | — | ✔ |
| Spinner | 尺寸 | 20 | 系统 ActivityIndicator | §3.4 | ✔ 判官模拟器 |
| Skeleton | 底 / 圆角 | fill-2，rad-xs 默认 | 内容层，无系统件 | B | ✔ |
| LoadingPanel | 间距 / 内边距 | gap 7，区块 35 / 14 | 内容层；转圈归系统 ActivityIndicator | B | ✔ |
| StatePanel | 间距 / 内边距 | md 10.5 · 35/14；sm 7 · 21/14 | 内容层 | B | ✔ |
| ErrorCard | 内边距 / 圆角 | card 23/16，rad-card 14 | 内容层 | B | ✔ |
| Divider | 粗细 | 1px hair | 内容层（系统 separator 色值不抄，ADR-0203 决策 4） | B | ✔ |
| SectionTitle | 字号 / 外边距 | 14/18 600，上 22 下 7 左右 3.5 | Sigla 字阶（决策 1） | B | ✔ |
| SortHeader | 字号 / 命中区 | 11/14 或 12/16，gap 3，hitSlop 补到 44 | 内容层；命中 44 合决策 5 | B | ✔ |
| Coin | 直径 | 34 圆 | 交易件 | B | ✔ |
| Stat | card 内边距 / 圆角 | 12/14，rad-card 14 | 交易件 | B | ✔ |
| SignedText | 字号档 | label / body / title-lg / display-sm | 交易件 | B | ✔ |
| HoldButton | 高 / 圆角 | 同 Button | 同 Button | §7 | ✔ |

需改 5 处，子票 SIGLA-1724 ~ SIGLA-1728，均挂 SIGLA-1713，kit 与代码同票（决策 11）。

### 8.4 EmptyState 精测（SIGLA-1727，2026-10-29）

§8.3 表里 EmptyState 一行是字宽估值。探针 `cuv` 加候选参照行（说明：`.title3`、`.title2`；标题：见下表排除项），新增 `cuv-fit`（按 `@expo/ui` 写法 `Label(title, systemImage:)` + `fixedSize` 量固有高度，含空串标题版），专用 iOS 27.0 iPhone 17 Pro 模拟器，3x 截图逐行量 ink 框。ink 宽与参照行逐像素重合即判同字体：

| 件 | ink 宽 | 判定 |
|---|---|---|
| 说明 | 322.00 = `.title3` 322.00（`.body` 281 / `.title2` 349） | **title3 regular 20/24**，secondaryLabel |
| 标题 | 167.00；`.title3.bold()` 163.00，加 `.tracking(0.25)` 后 167.00 且左右缘重合（排除：`.title2.bold()` 182.33、title3 heavy 173、bold 20.5pt 171、bold 21pt 174.67、title3 bold expanded 208） | **title3 bold 20/24**，系统另加约 +0.25 字距 |
| 符号 | 46.00 × 33.33（tray），描边约 3.1，色同说明 | — |

纵向（pt，自 CUV 视图顶）：符号 ink 顶 19.67 · 符号 ink 33.33 · 符号 ink 底 → 标题行框 23.33 · 标题行框 24 · 标题框 → 说明框 3.33 · 说明行框 24 · 说明框底 → 视图底 45.67（有标题时固有高 173.33）。空串标题仍占位：符号 ink 底 → 说明框 40.33、说明框底 → 视图底 46.00（固有高 163.33）。行框位置由参照行的 ink-在-框内偏移（title3 bold 3.67、title3 4.33）反推。

kit 落法（`gen_kit.py` EmptyState）：图标 52、描边 1.4（`file-tray-outline` 路径 y 5–19，加半描边 0.7 → ink 15.4/24 × 52 = 33.37，框内上下留白 9.32；描边 1.4 × 52/24 = 3.03），颜色与说明同为 `--muted-foreground`；标题 / 说明 20/24；间距 14（= 23.33 − 9.32）/ 3.33，无标题 31（= 40.33 − 9.32）；上下内边距 = App 外包 `py-8` 32 + CUV 自身 10.33（= 19.67 − 9.32，图标框顶）/ 45.67（无标题实测 46.00，差 1 物理像素，kit 统一取 45.67）。字距 +0.25 不画：浏览器不套 SF 的 tracking 表，kit 的绝对字距本就对不上 SwiftUI，判官仍是模拟器（ADR-0203 决策 11）。kit 字形与 SF tray 宽高比不同（宽 37.7 vs 46），只对齐高度（kit ink 宽 17.4/24 × 52 = 37.7）。

## 9. 系统滑杆 / 开关 thumb 阴影实测（SIGLA-1723，2026-10-29）

环境：Xcode 27.1 编，iOS 26.5（23F77）与 iOS 27.0（24A434）各一台专用 iPhone 17 Pro 模拟器，测完即删。探针加 `thumbs`（plain 屏 `systemBackground` 白底）/ `thumbs-sheet`（large detent 满高 sheet）两个 mode，控件互隔 ≥ 60pt 免阴影叠加；dump 新增 `shadows`：全窗口 layer 树里 `shadowOpacity > 0` 或带 filter 的 layer，记原始 `shadowOffset` / `shadowRadius` / `shadowOpacity` / `shadowColor`。截图 [`ios27-probe/thumb-shadow-light-dark.png`](ios27-probe/thumb-shadow-light-dark.png)。

| 件 | layer 实测（两版 × 浅深 × plain/sheet 全同） | 像素 |
|---|---|---|
| Slider thumb（37×24） | 宿主 `UIView` layer：`shadowOpacity 0.14`、`shadowRadius 5`、`shadowOffset (0, 1)`、黑 | 白底最深 238/255（边外 ≈ 1pt），下沿约 4.7pt、上沿约 3.7pt 消失 |
| Toggle thumb（37×24） | `_UILiquidLensView` 的 layer `shadowOpacity 0`（offset (0,−3)、radius 3 是 CALayer 默认值，不画） | 轨外一圈白底恒 255：**无阴影**；白滑块靠 2pt 关态轨圈辨认 |
| Toggle 关态轨 | — | 白底 `#c5c5c7`；暗色纯黑底 `#464649`、sheet `#1c1c1e` 底上 `#5a5a5e`（暗色非线性叠加，不能反推单一 rgba） |

**换算**：CSS `box-shadow` 的 blur B 对应 Gaussian σ = B/2；CALayer `shadowRadius` r 实测对应 σ ≈ r。把胶囊 mask 按 σ 做 2D 高斯卷积、拟合 31 个白底采样点（下 / 上 / 右三向）：

| 模型 | RMS 残差（/255） |
|---|---|
| `0 1px 10px rgba(0,0,0,.14)`（σ=5，layer 原值） | 1.43 |
| 自由拟合最优（σ=6、oy=1、α=.123） | 1.08 |
| 现行 `--elevation-control` `0 1px 2px rgba(0,0,0,.2)` | 7.88 |

layer 原值与像素一致（差在量化噪声内），取 layer 原值，不取拟合值。

**落地**：`ELEVATION["slider-thumb"]`（mobile 两档同为 `0px 1px 10px rgba(0,0,0,0.14)`，web absent）→ kit `MobilePercentSlider` 滑块，滑块色同系统改恒白 `--switch-thumb-off`（原 `--chip` 暗色 `#2c3039`，配上更淡的系统阴影在暗底会更难辨）；kit `MobileToggle` 滑块去阴影；`switch-track-off` mobile-light 改 `rgba(120,120,128,0.43)`（白底合成 `#c5c5c7`，与系统一致）——去阴影后 12% 前景（白底 ≈ `#e3e3e3`）的轨圈太淡。副作用：Android JS 开关同吃该槽，浅色关态轨随之变深，滑块仍带 `--elevation-control`。mobile-dark 关态轨（系统 `#464649` / sheet `#5a5a5e`，kit 18% 白）的偏差不在本票。

## 来源

- HIG：materials、color、typography、buttons、toggles、toolbars、tab-bars、sheets、menus、search-fields、scroll-views、layout、accessibility（`https://developer.apple.com/design/human-interface-guidelines/<page>`）
- What's new：https://developer.apple.com/design/whats-new/
- iOS 27 设计 kit 发布：https://developer.apple.com/news/?id=e2lxw9l1
- SwiftUI `Glass`：https://developer.apple.com/documentation/swiftui/glass · `UIGlassEffect`：https://developer.apple.com/documentation/uikit/uiglasseffect · `ConcentricRectangle`：https://developer.apple.com/documentation/swiftui/concentricrectangle · `TabRole.prominent`：https://developer.apple.com/documentation/swiftui/tabrole/prominent
- WWDC25：219 Meet Liquid Glass、323 Build a SwiftUI app with the new design、356 Get to know the new design system
- WWDC26：269 What's new in SwiftUI、278 Modernize your UIKit app、102 Platforms State of the Union
- 代码与 ADR 清单：`tooling/design-canvas/src/gen_kit.py`、`apps/mobile/src/ui`、`packages/design-tokens`、`docs/adr/0035 0118 0121 0126 0136 0139 0157 0175 0176 0184 0186 0193 0195`
