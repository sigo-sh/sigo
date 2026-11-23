---
status: accepted
date: 2026-10-26
supersedes: []
amends:
  - 0118-dark-theme-recast-cool-blue-no-brand-primary-split-mobile-web-ladders
superseded_by: []
amended_by: []
codified_in: []
---

# 0195. mobile 面分层：屏型作用域（plain / grouped）、半透明填充命名空间、elevated 作用域、阴影进 token

Date: 2026-10-26

## Status

Accepted（2026-10-26，大佬拍板「按修订版开工」）。

Supersede（部分）：

- [ADR-0118](0118-dark-theme-recast-cool-blue-no-brand-primary-split-mobile-web-ladders.md) 的 mobile light 档「白画布 + 下沉灰井」（`MOBILE_LIGHT_SURFACES` 与 `ladder.test.ts`「light 面梯子全部暗于底色」一条）→ 决策 1 / 2。mobile dark 梯子取值（Addendum 2）不变。
- [ADR-0184](0184-design-tokens-single-source-generated-per-shell.md) 决策 1 的「token 值只按 mode 分」→ 决策 3 / 4 给 mobile 面类 token 加作用域覆写；mobile `ELEVATION` 由 `absent` 改为实值 → 决策 5。

延续：两壳同名（0184 决策 2）· 对比度闸为全仓唯一对比度断言（0184 决策 4）· 无品牌主色（0118 决策 2）· canvas 是唯一活稿（0190 / 0194）。

## 背景

mobile light 原来是白底 `#ffffff` + 灰卡 `#f4f4f4` + 不透明灰填充 `#e7e7e7` / `#d5d5d5`，有三处问题：

1. **层级方向反了**。dark 是卡片亮于底色（上浮），light 是卡片暗于底色（下沉）。设置、账户这类分组屏上，白底灰卡读起来像凹槽，不像浮起的卡片。
2. **面和填充混在一条梯子上**。`surface-2` / `surface-hi` / `well` 名为 surface，用途却是控件填充（segmented 轨、输入框、选中 chip、骨架）。它们是不透明色，换了承载面就要重调；Skeleton / DegradedNotice / Callout 因此长出了「放在页面底还是卡片里」的分档。
3. **层级只能靠手调**。sheet 没有自己的面档；mobile `ELEVATION` 是 `absent`，阴影由 3 处组件各自手拼 `shadowColor`。

业界做法（Apple HIG semantic colors；Material 3 surface roles）：

- 底色按屏型分 plain 和 grouped（UIKit `systemBackground` / `systemGroupedBackground`，对应 table 的 `.plain` / `.insetGrouped`）。plain 底上的内容面板用 `secondarySystemBackground`（灰），grouped 底上的分组卡片用 `secondarySystemGroupedBackground`（白）。
- 面不透明、表达层级；控件填充半透明、单独成类（`systemFill` … `quaternarySystemFill`），叠在任何面上都成立。
- dark 下层级靠面变亮表达（`userInterfaceLevel = .elevated`；M2 dark elevation overlay），组件不需要知道自己在不在 sheet 里。

Apple 官方值（与 iOS SDK 逐字对照，<https://noahgilmore.com/blog/dark-mode-uicolor-compatibility>）：`systemBackground` `#FFFFFF`；`systemGroupedBackground` / `secondarySystemBackground` `#F2F2F7`；`secondarySystemGroupedBackground` `#FFFFFF`；`systemFill` / `secondarySystemFill` / `tertiarySystemFill` light 为 `rgba(120,120,128,.20)` / `rgba(120,120,128,.16)` / `rgba(118,118,128,.12)`。

## 决策

### 1. 面：越高越亮，light / dark 同一条规则

| token | plain（base） | grouped | elevated（sheet 子树） |
|---|---|---|---|
| `background` light | `#ffffff` | `#f2f2f7` | 同所在屏型 |
| `card` light | `#f2f2f7`（内容面板） | `#ffffff`（白卡） | 同所在屏型 |
| `background` dark | `#0c0f16` | 同 base | `#13171f` |
| `card` dark | `#13171f` | 同 base | `#1b1f27` |

`background` 是「当前屏的底色」，`card` 是「当前屏的内容面」，都按作用域取值，没有 `background-grouped` 这类并列 token。吸顶 Header、吸底 BottomActionBar 写 `bg-background` 就自动跟随所在屏。

web 不受影响：web light 本来就是灰底托白卡，没有屏型作用域。

### 2. 控件填充改为半透明 `fill` 命名空间；旧名删除

| 新 token | 替代 | mobile-light | mobile-dark | 用途 |
|---|---|---|---|---|
| `fill` | `surface-hi` | `rgba(120,120,128,0.20)` | `rgba(120,120,128,0.16)` | 最强：激活 icon button、选中 chip |
| `fill-2` | `surface-2` | `rgba(120,120,128,0.16)` | `rgba(120,120,128,0.08)` | 常规：segmented 轨、icon button、输入框 |
| `fill-3` | `well` | `rgba(118,118,128,0.12)` | `rgba(118,118,128,0.06)` | 最弱：图标底座这类只靠形状存在的物件 |

- light 取 Apple 原值。dark 按「叠在 `card` n1 上 ≈ n2 / n3」反求（Apple 的 dark 值以纯黑为底，搬到冷蓝梯子会亮出一档），暗色视觉基本不变。
- 旧名**删除，不留别名**；两壳一次 codemod 改完。web 值沿用原 ref（`secondary` / `accent` / `input-well`）。
- 填充不是浮层底色：toast、sheet 内浮层面板压在内容上，必须用不透明的 `card`（在 elevated 层里）。
- 半透明填充放在哪个面上都看得见，所以「按所在底面分档」的写法一并删除：Skeleton 的 `tone`、DegradedNotice 的 `variant` 收成单一 `fill-2`，Callout `neutral` 用 `fill-2`。
- `chip` = 填充轨上的实心键（segmented 选中块、TP/SL 单位键）：light 白键配 `elevation-control`，dark 取梯子 n4 `#2c3039`，亮过它所在的填充轨。Segmented 选中块由 `card` 改用 `chip`。
- 分隔线语义钉死：`hair` = 半透明发丝线（Apple `separator`），`border` = 不透明描边（`opaqueSeparator`）。
- `long-fill` / `short-fill` / `on-fill` 是涨跌实色填充，与中性 `fill` 同属「填充」一词，不改名。

### 3. 屏型是作用域，由 `Screen` 原语声明

- App：`Screen`（`apps/mobile/src/ui/infra/screen`）收必填 `surface: "plain" | "grouped"`，经 `ThemeScope` 在子树根打该作用域的 `vars()` 并下发 context，`bg-background` / `bg-card` / `useThemeColors()` 在子树里自动取值。组件不感知屏型，`Card` 放在哪种屏里都对。
- 屏型归类：grouped = 设置、账户、Bot 设置 / 用量 / routine、通知、费率、邀请、收款、钱包删除与备份恢复；其余（交易、行情、K 线、组合、历史、探索、聊天、入金 / 提现、钱包创建 / 导入流程）为 plain。
- sheet 同理：`openSheet` / `replaceSheet` 的选项带 `surface`（缺省 `plain`）；内容是分组卡片的设置类 sheet 传 `grouped`。当前所有 sheet 都是 plain。
- 闸：ESLint `mobile-screen/no-hand-rolled-screen-root`（error 级）禁止 `src/screens/**` 与 `app/**` 里手写 `flex-1 bg-background` 屏根，红绿环在 `scripts/arch-rule-fixtures.mjs`。
- canvas：屏根声明 `data-surface="grouped"`（plain 缺省不写），ds `tokens.css` 产出对应作用域块。

### 4. elevated 作用域：sheet / 浮层整体抬一档

- `ColorToken` 加可选 `grouped` / `elevated` 覆写（只给 mobile 两档、只给面类 token 与依附面取值的 K 线网格），优先级 elevated > grouped；`ladder.test.ts` 断言同一档不会两边都写。
- App：`SheetHost` 把 body 渲染在 `ThemeScope surface={…} level="elevated"` 里，sheet 外壳本身按同一作用域取色；toast 也渲染在 elevated 层。
- canvas：sheet artboard 根声明 `data-level="elevated"`。

### 5. mobile 阴影进 token

`ELEVATION` 的 mobile 两档改为 RN `boxShadow` 串（New Architecture，RN ≥ 0.76；本仓 0.86），App 经 `useThemeElevation()` 取用：

| 档 | 用在 | mobile-light | mobile-dark |
|---|---|---|---|
| `control` | segmented / toggle 的滑块 | `0px 1px 2px rgba(0,0,0,0.2)` | `0px 1px 2px rgba(0,0,0,0.5)` |
| `overlay` | toast、浮层 | `0px 4px 16px rgba(0,0,0,0.1)` | `0px 4px 16px rgba(0,0,0,0.4)` |
| `modal` | sheet | `0px -2px 24px rgba(0,0,0,0.12)` | `none`（靠 elevated 面色） |

web 的 `control` 档 `absent`（web 控件不用阴影），不桥 `shadow-control`；`card-hover` 的 mobile 档 `absent`（mobile 无 hover）。只为拼阴影存在的 `shadow` 颜色槽删除。

### 6. 闸

- `ladder.test.ts`：light plain 灰面板暗于白底、grouped 白卡亮于灰底；dark 各屏型卡片亮于底色；elevated 面亮于 base；`fill*` 带 alpha 且强弱有序；`chip` 亮过 `fill` 叠 `card`；K 线网格沉在 `fill-2` 叠 `card` 之下。
- `design:lint`（canvas 与镜像共用）：mobile 屏与 kit 的 `var(--x)` 必须在 ds `tokens.css` 里有定义（旧名、拼错名都拦）；`data-surface` 只取 `grouped`；sheet 的 `role="dialog"` 面板必须 `data-level="elevated"`。
- `contrast.test.ts`：承载面落在有作用域覆写的面上时，mobile 把四个作用域（plain / grouped × base / elevated）都量一遍；半透明承载面叠在所在作用域的 `background` 上量。文字放在 `fill-2` 叠 `background` / `card` 上也要达标。light `warning` / `info` 为此压 L（`#b54f00` / `#00779d`），对 plain 灰面板过 4.5:1。

## 后果

- light 视觉改动明显：grouped 屏从「白底灰卡」变成「灰底白卡」；plain 屏的内容面板从 `#f4f4f4` 变为 `#f2f2f7`，控件填充改为半透明。
- dark 基本不变；sheet 和 toast 比原来亮一档（elevated），Segmented 选中块更亮。
- 新屏只需声明 plain 或 grouped，颜色不再逐屏调。
- 半透明填充叠在 K 线、盘口等数据面上的观感，需要设备截图验证。

## 否决的方案

- **全局翻成灰底白卡**：交易数据屏多出一层灰，数据对比变低；币安、OKX、Robinhood 的 light 交易页均为白底。
- **plain 屏不放卡片、放了就运行时报错**：plain 屏的内容面板是正当需求（Apple 用 `secondarySystemBackground`），64 个文件在用；运行时报错只会逼出绕过写法。改为屏型作用域，`card` 自动取对的面。
- **并列 `background` / `background-grouped` 两个 token**：吸顶 / 吸底条必须逐个判断自己在哪种屏里，必然用错。
- **保留 `surface-2` 等旧名、只改值**：名字说 surface、语义是 fill，与本 ADR 的核心区分相矛盾。

## Addendum（2026-10-26）：chat 屏型与浮起控件面 `float`

- 状态：Accepted（2026-10-26，大佬拍板「按你建议」）
- 触发：Bot 聊天改版借鉴 Grok（canvas `mobile-bot-chat` / `mobile-kit-chat`，2026-10-26）
- 影响：扩展**决策 1 的屏型表**（加 chat 列）、**决策 3 的屏型归类**（聊天由 plain 改为 chat）；新增语义 token `float`。决策 2 / 4 / 5 不变。

### 背景

Grok 的聊天页是三层：很浅的灰底、比底色深一档的灰气泡、白色带阴影的浮起控件（返回 / 更多圆键、名字胶囊、输入框）。Sigla 现在两种屏型都给不出这三层：

- plain：白底 + 灰内容面板。浮起控件只能用 `card`，与气泡同色；气泡滚到顶栏下面时，灰键压在灰气泡上，层次丢失。
- grouped：灰底 + 白卡。气泡与浮起控件同为白色，只剩阴影区分，读起来像 Telegram，不像 Grok。

### 决策

#### 1. 加第三种屏型 `chat`

| token | plain | grouped | **chat** |
|---|---|---|---|
| `background` light | `#ffffff` | `#f2f2f7` | **`#f9f9fb`**（很浅的灰） |
| `card` light | `#f2f2f7` | `#ffffff` | `#f2f2f7`（同 plain：气泡 / 工具结果卡，深于底色） |
| `background` / `card` dark | n0 / n1 | 同 base | 同 base |

- chat 是 light 下「内容下沉」的一档：气泡暗于底色，与 plain 同方向，只是底色从白换成灰白，给白色浮起控件留出反差。dark 不变：卡片亮于底色。
- 气泡不再加深：起草时试过 `#ebebf0`，对比度闸量出 `muted-foreground` / `warning` / `info` 在上面不过 4.5:1；Grok 的气泡（#F2F2F2）本就与 `#f2f2f7` 同档，所以 chat 只覆写 `background`。
- 归类：Bot 聊天线程（`mobile-bot-chat` 与以后的 routine 运行记录线程）为 chat；Bot 列表、设置等不变。
- App：`Screen` 的 `surface` 加 `"chat"`；canvas：屏根写 `data-surface="chat"`。优先级 elevated > grouped / chat > base；同一作用域不会同时是 grouped 和 chat。

#### 2. 新语义 token `float`：浮起控件面

| | mobile-light | mobile-dark |
|---|---|---|
| `float` | `#ffffff` | n2 `#1b1f27` |

- 用在浮在内容上方的不透明控件：聊天头部圆键与名字胶囊、聊天输入框。配 `elevation-overlay` 阴影。
- 不随屏型变：任何屏型里浮起控件都是最亮的一层。web 没有这类浮起控件，两档指向 `popover`（同为浮起面；mode 完备性要求 mobile 有值的 token web 也有值）。
- TabBar 目前是半透明毛玻璃（`card` 80% + blur），不在本次改动内；以后要统一再议。

#### 3. 闸

- `ladder.test.ts`：chat light 的 `card` 暗于 `background`，`float` 亮于 chat 的 `background` 与 `card`；dark 下 `float` 亮于 `card`。
- `contrast.test.ts`：mobile 作用域从 4 个扩到 6 个（plain / grouped / chat × base / elevated）；`foreground` 对 chat 的 `card` 与 `float` 守 7:1。
- `design:lint`：`data-surface` 允许 `grouped` / `chat`。

### 否决的方案

- **复用 elevated、给 light 补 `card → #ffffff`**：elevated 是 sheet 子树的作用域，sheet 里的内容面板（平仓 sheet 的 Row 卡等）会变成白底白卡；浮起控件不是「整棵子树抬一档」，而是单个元素的面。
- **直接用 grouped**：气泡与浮起控件同白，只靠阴影分层；视觉上偏离 Grok。
- **只给聊天屏写死颜色**：违反 token 单一来源（ADR-0184），两壳会各自漂移。
