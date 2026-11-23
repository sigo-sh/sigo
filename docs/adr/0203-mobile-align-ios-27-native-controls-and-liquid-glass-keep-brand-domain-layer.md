---
status: accepted
date: 2026-10-27
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0203. mobile 对齐 iOS 27：控件 / 导航 / 材质层走原生与 Liquid Glass，品牌与交易领域层保留 Sigla

Date: 2026-10-27

## Status

Accepted（2026-10-27，大佬拍板）。

修订（不整份推翻）：

- [ADR-0118](0118-dark-theme-recast-cool-blue-no-brand-primary-split-mobile-web-ladders.md) 决策 2：`--primary` 维持中性；**补充**：mobile iOS 端把品牌海港青（`--info` 槽）登记为系统强调色（tint），见决策 4。「`--info` 只做文字、不做大面积填充」不变。
- [ADR-0121](0121-mobile-component-layer-rn-primitives-as-behavior-source-no-rnr-registry.md) / [ADR-0035](0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md)：iOS 端「先问 sheet → `@rn-primitives` → 手搓」之前加一问：**有没有 iOS 系统原生控件**（决策 2）。Android 端顺序不变。
- [ADR-0176](0176-mobile-sheets-back-to-gorhom-with-public-config-fixes.md)：底座仍是 gorhom，**只改外观**对齐 iOS 27（决策 6）。
- [ADR-0157](0157-mobile-bottom-nav-system-native-tabs-liquid-glass.md)：NativeTabs 不变，配置项按 iOS 27 复核（决策 3）。
- [ADR-0193](0193-mobile-design-full-migration-editable-artboards-per-screen.md) 决策 2：Mobile kit 的尺寸来源从「`apps/mobile` 现值」改为「本 ADR 决策 5 的 iOS 27 实测值」，命名对齐不变。

- 本 ADR 决策 4（2026-10-29）：「选中态」从强调色 `--info` 移到中性 `--primary`；链接、文字按钮、焦点、原生 tint 仍用 `--info`。设计稿已改（canvas 1793256143-fded），`apps/mobile` 待跟进。

明确**不动**：[ADR-0139](0139-trade-color-preference-three-palettes-cool-warm-up-tone-single-hex-source.md)（涨跌色）· [ADR-0186](0186-mobile-type-ramp-in-design-tokens-zero-arbitrary-font-size.md)（字阶）· 字体（Hanken Grotesk + JetBrains Mono）· [ADR-0184](0184-design-tokens-single-source-generated-per-shell.md)（token 单源）。

## 背景

大佬要求 Mobile kit「设计规范尽量贴近 iOS」，口径定为向 iOS 27 靠，含 Liquid Glass。调研与实测见 [`docs/spikes/2026-10-27-ios27-mobile-kit-gap/FINDINGS.md`](../spikes/2026-10-27-ios27-mobile-kit-gap/FINDINGS.md)：

- kit 31 件逐件对照 HIG；iOS 26.5 / 27.0 模拟器实测原生控件尺寸、圆角、系统色（HIG 不公布组件尺寸，只能实测）。
- 现行 `src/ui` 除 Menu / ContextMenu / TimePicker / ActionSheet / NativeTabs 外全是 JS 自绘，iOS 外观只能「画得像」，拿不到 Liquid Glass 的折射、自适应明暗、无障碍回退与 iOS 27 用户透明度滑杆。
- `@expo/ui` 57 已带 SwiftUI `Toggle` / `Picker` / `Slider` / `Button` / `ContentUnavailableView` / `glassEffect`，只用了两件。
- 前置阻塞已清：Xcode 27 编译后 iOS 27 启动即崩（未采用 UIScene），SIGLA-1686 已修。

逐条讨论后，大佬否掉了「连品牌色、涨跌色、字阶一起换成 iOS 默认值」的方向：iOS 规范管的是控件与材质，不规定 App 内容的颜色和字号；这些是 Sigla 的品牌与交易领域语义。

## 决策

### 1. 分层：哪些跟 iOS，哪些留 Sigla

| 层 | 跟谁 | 内容 |
|---|---|---|
| 控件 / 导航 / 材质 | **iOS 27** | 系统原生控件、导航栏、tab bar、sheet 外观、Liquid Glass、控件尺寸与形状、命中区、图标 |
| 品牌 / 交易领域 | **Sigla** | 主色、涨跌色、字体、字阶、信息密度、内容层的卡片与行 |

判据：**iOS 规范写成「应当」的控件行为与材质照做；规范只给推荐值、而 Sigla 已有裁决的领域值不动。**

### 2. iOS 端原生控件优先

- 新增一条前置问题：「iOS 有没有系统原生控件」。有 ⇒ 经 `@expo/ui`（SwiftUI）在 `src/ui` 原语内部用，Android 退化到现行 JS 实现（同 SIGLA-1677 的 `Menu` 模式）。
- 首批替换：`Toggle` → SwiftUI `Toggle` · `Segmented` → `Picker(.segmented)` · `PercentSlider` → `Slider`（档位用 ticks）· `DropButton` → 原生 pull-down `Menu` · `EmptyState` → `ContentUnavailableView`。
- 原语的公开 API（名称、`variant` / `size` / `tone`、`testID`、a11y）不变，替换在原语内部完成，调用点不感知（ADR-0185 决策 3）。
- iOS 无对应物的交易专用件保留 JS 实现，按新尺寸与形状调整：`LineTabs` / `PillTabs` / `SideToggle` / `Tag` / `Chip` / `ChangeBadge`。
- `Checkbox`：iOS 没有复选框，列表内多选改为行尾对勾；独立勾选位逐个评估，在实现票里定。

### 3. 导航

- 页面头部从自绘 `Header` 改为原生导航栏（native-stack header）：iOS 27 栏按钮为 36×36 玻璃圆、导航栏为满宽玻璃底板、inline 高 54 / 大标题 106（实测）。返回 / 关闭用系统标准字形，不用文字。
- 自定义标题区（币对选择、Bot 头像）放进原生 header 的 title / 左右槽；放不进的屏在实现票里逐个列出并说明。
- NativeTabs 按 iOS 27 复核配置：`minimizeBehavior`、prominent tab、搜索 tab 是否采用，在导航实现票里定。

### 4. 颜色

- **强调色（tint）= 品牌海港青**，即现有 `--info` 槽（暗 `#1fd6d6` / 亮 `#007ca3`）：用于链接、文字按钮、焦点、原生控件的 tint。**选中态不用它**（2026-10-29 修订，见下条）。
- **选中态用中性 `--primary`**（2026-10-29 修订，大佬拍板）：线型标签的选中字与下划线、勾选框填充（勾用 `--primary-foreground`）、选择型菜单的勾、图标按钮激活态。理由同主操作——选中是「当前在这」的结构信号，不该和链接 / 提示共用品牌青。不用 systemBlue——systemBlue 只是 App 未指定强调色时的系统默认。
- **主操作填充维持中性**（ADR-0118 `--primary`）：下单、确认、Done 等 prominent 按钮用中性黑白。品牌青不做大面积填充，避免与 brand 调色板的青色涨色（`#32D3D6`）混淆，也避开青底白字的对比度问题。
- **开关打开色用中性**，不用 iOS 默认 systemGreen——绿色在交易 App 里表示涨 / 多。
- 涨跌色、文字层级、背景阶梯维持现行 token。

### 5. 尺寸与形状对齐 iOS 27 实测

以 FINDINGS §7 / §7.1 的 iOS 27.0 实测值为准：

| 项 | iOS 27 |
|---|---|
| 按钮高度 | 28（small）/ 34.33（regular）/ 50.33（large）；形状一律胶囊（radius = h/2） |
| 分段控件 | 高 31，胶囊；选中块 27 高、胶囊 |
| 开关 | 61×28（原生控件自带） |
| 导航栏按钮 | 36×36 玻璃圆 |
| inset grouped 列表 | 行高 ≥ 44（默认 53）、外缩进 20、文字缩进 16、分区圆角 26 |
| 最小命中区 | 44×44 |
| 圆角规则 | fixed / capsule / concentric 三类，取代现行 `radiusForHeight` 阶梯 |

- 现行五档按钮（24 / 32 / 40 / 48 / 56）收敛到 iOS 三档的映射，在 token 实现票里逐屏核对后定稿；字阶不变，按钮内文字仍用现行档位。
- 圆角规则改动走 `packages/design-tokens` 的 `rules.ts`，生成到 mobile 与 canvas（ADR-0184），不手改生成物。

### 6. sheet：gorhom 底座不变，外观对齐 iOS 27

- 顶部圆角 38；部分高度（medium 档）左右各缩进 8、底部圆角与屏幕同心（实测 54）；满高贴边、底部无单独圆角。
- 抓手 60×4、胶囊。
- 部分高度 sheet 背景用 Liquid Glass，满高不透明（WWDC25-323 的系统行为）。
- 不回原生 `UISheetPresentationController`：ADR-0176 实测关闭后约 335ms 吞背后点击，未解决前不换。复核条件：React Native / Expo 或 UIKit 侧修掉该窗口。

### 7. Liquid Glass 的使用边界

- 只用于控件与导航层（导航栏、tab bar、浮动按钮、sheet 部分高度档、聊天输入胶囊与对话头）。内容层（卡片、列表行、提示条、聊天气泡）不上玻璃，用实色或现行 fill。HIG 原文：Don't use Liquid Glass in the content layer.
- 系统控件的玻璃由系统给；自定义部位用 `@expo/ui` 的 `glassEffect`。不叠玻璃（glass on glass）。
- 去掉自绘的悬浮阴影与栏背景，由玻璃与 scroll edge effect 承担分层。
- iOS < 26 无玻璃：系统控件自动显示旧样式；自定义玻璃部位降级为现行 `--float` 实色。

### 8. 图标

- iOS 端换 SF Symbols（`expo-symbols`，引入时按 ADR-0126 六判据举证登记）；tab 用实心符号。
- Android 端保留 Ionicons。现行约 60 个图标的映射表在图标实现票里给出。

### 9. Android 不跟 iOS 风格

Android 继续用现行 JS 组件与 token，不模仿 Liquid Glass。两端共用 token（颜色、字阶），iOS 原生替换的部分在 Android 走 JS 回退。

### 10. 最低系统版本维持 iOS 16.4

不抬到 26。原生控件在旧系统自动回到旧样式；只有决策 7 的自定义玻璃部位需要降级分支。

### 11. 设计稿与判官

- Mobile kit 的尺寸、形状、材质按本 ADR 改：改 `tooling/design-canvas/src/gen_kit.py` → 发布 canvas → `design-pull`（ADR-0194）。kit 与 `apps/mobile/src/ui` 同票改，命名对齐不变（ADR-0193 决策 2）。
- canvas 是 HTML，玻璃只能用 `backdrop-filter` 近似。**材质与原生控件外观的判官是 iOS 27 模拟器 / 真机，不是 artboard**；artboard 管布局、尺寸、颜色与内容。
- 补充（2026-10-28，大佬拍板）：几何（尺寸 / 圆角 / 间距 / 字号 / 变体结构）的来源按序取——① FINDINGS 模拟器实测（决策 5）；② 实测未覆盖的件（Menu / Context Menu / Alert / 底部 Toolbar 等）取 Apple「iOS and iPadOS 27」Figma UI Kit 的值；③ 两者冲突时在模拟器补测裁决，实测胜。Figma 的玻璃叠层参数不照搬（材质判官仍是模拟器），颜色一律走 Sigla token，不抄 Figma 色值（其值多为 light 档 iOS 系统色）。
- 补充（2026-10-28）：kit 示例板深浅双主题并排——每张 `mobile-kit-*` 示例板出一张 `data-theme="mobile-light"` 孪生板，两张各自可钉 sha（ADR-0191）。kit 只收 `src/ui` 已有且跨屏复用的件（ADR-0193 决策 2）；Figma 有而 App 未用的 iOS 件（Alert / Stepper / Progress 等）不预置，屏用到时与代码同票加。

## 被否的替代

| 方案 | 否决理由 |
|---|---|
| 强调色用 systemBlue | Sigla 有品牌色；HIG 支持 App 自定强调色，systemBlue 只是默认值 |
| 涨跌色换 systemGreen / systemRed 并设为默认 | 涨跌色是交易领域语义，ADR-0139 已有三套调色板与亮色对比度处理；systemGreen 白底文字对比度约 2.2:1，不如现行；换默认会让用户感知「涨跌颜色变了」 |
| 字阶换成 iOS 系统文字档位（正文 17） | HIG 只规定最小 11pt 与支持 Dynamic Type；交易界面要密度，全量重排无用户可感收益。RN 文字默认已跟随系统字号（仅盘口关闭） |
| 字体换 SF Pro | 字阶不换后，剩余理由只有观感与包体；Hanken / JetBrains Mono 是两壳共用的品牌字形，保留 |
| sheet 回原生 `UISheetPresentationController` | 关闭期吞点击（ADR-0176），交互缺陷重于外观差异 |
| Android 也做成 iOS 风格 | 在 Android 仿 Liquid Glass 两端都不讨好 |
| 最低系统抬到 iOS 26 | 直接砍用户，收益只是少写几处降级分支 |

## 后果

- iOS 端视觉层级将来自系统控件与玻璃，Android 端与 iOS 外观分叉；Gallery 与截图基线要按平台分别维护。
- `src/ui` 里会出现更多「iOS 原生 / Android JS」双实现的原语，单测里原生件走替身，外观回归只能上设备。
- 圆角规则从高度阶梯改为 capsule / concentric，`radiusForHeight` 的 19 处、`controlShape` 的 28 处、`RAD` 的 31 处调用要迁移。
- Header 原生化涉及约 50 个屏，是本 ADR 改动最大的一块。
- 未做：Dynamic Type 放大上限（`maxFontSizeMultiplier`）、涨跌色的增强对比度变体——均为辅助功能增量，另开票。

## 迁移

按风险从低到高，每期 kit 与代码同票：

1. **token 与形状**：圆角规则、按钮档位映射、强调色 tint、开关打开色（`packages/design-tokens` → 生成）。
2. **原生控件首批**：Toggle / Segmented / PercentSlider / DropButton / EmptyState（决策 2）+ 图标换 SF Symbols（决策 8）。
3. **sheet 外观**（决策 6）与 Liquid Glass 边界（决策 7）。
4. **导航栏原生化**（决策 3）。
5. **kit 收口**（2026-10-28 补充）：浅色孪生示例板、补齐 `src/ui` 已有的跨屏件、按决策 11 的几何来源顺序逐件校准审计。

每期在 iOS 26.5 与 iOS 27.0 模拟器各验一遍，Android 验回退路径。

## 相关

- 调研与实测：[`docs/spikes/2026-10-27-ios27-mobile-kit-gap/FINDINGS.md`](../spikes/2026-10-27-ios27-mobile-kit-gap/FINDINGS.md)
- 前置修复：[SIGLA-1686](https://linear.app/forsigner/issue/SIGLA-1686)（iOS 27 UIScene）
- HIG：materials、color、buttons、toggles、toolbars、tab-bars、sheets（<https://developer.apple.com/design/human-interface-guidelines/>）
- ADR-0035、0118、0121、0126、0139、0157、0176、0184、0185、0186、0193、0194
