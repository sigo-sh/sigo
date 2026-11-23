Berth 是 Hyperliquid 的第三方交易客户端：web（`@berth/uikit`，shadcn + Radix + Tailwind v4）与原生 mobile（RN + NativeWind）两壳共用同一份 token 源 `packages/design-tokens`、同一色相族与涨跌色。界面是交易员的工具：数字密集、低装饰、暗色为默认。

本系统的 token 由 `tooling/design-system` 从 `packages/design-tokens` 生成（ADR-0184），不在这里手改。文中 token 写作 `--<name>`：web 即 CSS 变量，mobile className 去掉 `--` 加前缀（`--card` → `bg-card`），mobile imperative 键是它的 camelCase（`--muted-foreground` → `colors.mutedForeground`）。

## 原则

- **无主色。** 主操作和选中填充用 `--primary`（dark 近白 / light 近黑）——最高对比中性：按钮、Tab 下划线、Checkbox / Radio 选中、Slider 已选段、Web Switch 开态。品牌海港青留在 `--info`，只做焦点环、链接、tx hash 和状态。
- **颜色只为数据服务。** 彩色只出现在三处：涨跌（`--long` / `--short`）、状态（`--success` / `--warning` / `--destructive` / `--info`）、分类序列（`--chart-1` … `--chart-5`）。其余一律中性梯子。
- **层级靠四级面 + 半透明填充，不靠描边与阴影堆叠**（ADR-0223 决策 2）。Web 不透明面只有四级：`--background` 底 < `--card` 面板 < `--modal` 抬升 < `--popover` 浮层（dark oklch L .13 / .18 / .22 / .25，色相 262 冷蓝，越高越亮；light 是 .97 灰底托三级白面，靠阴影分层）。控件填充与交互态一律是半透明的 `--fill` > `--fill-2` > `--fill-3`，叠在任何面上都成立。
- **一切取值来自 token。** 不写死 hex；恒定色（分享卡）也是 token。

## 内容口吻

- UI 文案英文为主，另有 zh-CN / zh-TW 等 locale。标签用 Title Case 短语：`Order Value`、`Margin Required`、`Entry Price`、`Mark Price`。
- 方向词固定：`Buy` / `Sell`（下单）、`Long` / `Short`（持仓）；徽章缩写 `B` / `S`。预测市场用 `Yes` / `No`。
- 不用 emoji，不用感叹号。错误与提示一句话说清下一步。

## 主题

四个主题 = `packages/design-tokens` 的四个 mode：`web-dark`（默认）/ `web-light` / `mobile-dark` / `mobile-light`。同名 token 在不同 mode 取不同值——「mobile 亮一档」「light 档镜像」写在数据里，不靠口口相传。

- 某个 mode 下没有这个槽的 token（web 专属的 `--popover`、`--modal`、`--sidebar` 一族、浮层三槽、`--chart-1` … `--chart-5`、分享卡等之于 mobile），页面上显示的是 `web-dark` 的值，仅为占位；token 的说明里会注明。
- 组件卡是 web 组件（`@berth/uikit`），在 mobile 主题下只用来看 mobile 取值落在同一组件上的效果，不代表 mobile 组件长相。

## 颜色

- 页面底 `--background`，面板 `--card`，弹窗 `--modal`，浮层（含 tooltip、menu、select）`--popover`。正文 `--foreground`；次要文字 `--muted-foreground`（标签、表头、时间，在四级面与三档填充叠面上都 ≥ 4.5:1）；三级弱化 `--text-3` 只用于非关键信息。
- 填充三档：`--fill` 选中行、侧栏选中项、激活图标钮；`--fill-2` 控件底（输入框、segmented 轨、secondary 按钮、交易数字井）；`--fill-3` 悬停、骨架（整张卡悬停同样用 `--fill-3`）。
- 浮层根把 `--border` 局部换成 `--overlay-border`，外缘发丝用 `--overlay-ring`（二者语义不同，不可互换）；浮层里的行态直接用 `--fill`。
- 交易数字井边框 `--input-well-edge`，聚焦 `--input-well-edge-focus`，校验失败 `--destructive`。
- 分隔线：`--border` 不透明描边，`--hair` 半透明发丝线。
- 涨跌：`--long` / `--short` 是文字口径，实心填充用 `--long-fill` / `--short-fill`，填充上的字一律 `--on-fill`。六个涨跌槽都是兜底值——实际值由 `@berth/trade-settings` 按用户配色档（含冷暖互换）运行期写入；消费方只引用 token，永不写 hex。深度条与渐变底用 `--long-wash` / `--short-wash`。
- 预测市场的 `--outcome-yes` / `--outcome-no` **不随**涨跌偏好翻转。
- 分享卡（`--share-card` 一族）两个主题恒定深色，不得补暗 / 亮版本。
- logo 的三色阶只属于 logo，不进 UI，见 Logos 组。

## 字体

- 全站 `sans` = Inter Variable（100–900 可变字重，按 unicode-range 子集加载）。
- 数字：`mono` 不是等宽字体，而是 Inter + `font-feature-settings: "tnum"`。所有价格、数量、PnL 列用 `font-mono` 保证列对齐。
- 代码：终端命令与输出、文件路径、diff 用 `code`（`font-code` / `var(--font-code)`），系统等宽字体栈，零下载。只给「逐字符对齐的机器文本」用，价格数字仍走 `mono`。
- Web 字号是按角色命名的梯子（ADR-0223 决策 1），正文基准 13。字号只区分信息密度层，层内层级靠字重与颜色：

| class | size / line-height | 用途 |
| --- | --- | --- |
| `text-caption` | 11 / 16 | 表头、盘口、表格密集行、脚注、杠杆 tag |
| `text-label` | 12 / 16 | 字段标签、chip、meta 行、交易面板标签 |
| `text-body` | 13 / 18 | **默认 UI 文字**：列表行、表格行、导航、tab、按钮 |
| `text-body-lg` | 14 / 20 | 表单与弹窗正文、段落 |
| `text-title` | 16 / 22 | 卡片 / 弹窗 / 小节标题 |
| `text-title-lg` | 18 / 24 | 页头标题（字重 600） |
| `text-headline` | 20 / 28 | 行情头价格、次级大数 |
| `text-display-sm` | 24 / 32 | 金额输入、Dashboard 统计大数 |
| `text-display` | 30 / 36 | 概览主数 |
| `text-display-lg` | 36 / 44 | 单屏唯一主数（账户价值） |

- Typography 页的样式名 `type-*` 与之一一对应。设计稿与旧代码的字号按值机械落档：≤ 11 → caption；11.5–12.5 → label；13–13.5 → body；14–14.5 → body-lg；15–16 → title；17–18 → title-lg；19–22 → headline；24–26 → display-sm；28–30 → display；34–36 → display-lg。Tailwind 默认字号类（`text-xs` …）与 `text-2xs` 已删，ESLint 与 design:lint 全仓 error。页面标题不用 `text-3xl` 级大字。
- Mobile 另一条 px 梯子（ADR-0186），同名角色语义一致、不共值，web 多一档 `body-lg`；取值见 Typography 页 Mobile scale 组（`type-mobile-*`）。
- `berth-sans`（品牌标题）与 `playfair`（营销衬线）只用于营销面，交易界面不用。

## 尺寸、间距与圆角

- Web 控件高度：`--control-web-sm` 26 / `--control-web-default` 34 / `--control-web-lg` 40 / `--control-web-xl` 48；字段壳另有 h-9（交易面板）与 h-11（弹窗内大号）。
- Mobile 按钮高度对齐 iOS `controlSize`（ADR-0203 决策 5）：`--control-mobile-small` 28 / `--control-mobile-regular` 34.33 / `--control-mobile-large` 50.33，形状一律胶囊。
- Web 圆角四档（ADR-0223 决策 4）：`--radius-control` 6（按钮、输入框、chip、segmented 轨、tag）/ `--radius-container` 10（卡片、面板内分组卡、菜单 / select 浮层）/ `--radius-surface` 12（弹窗、面板型浮层、AppShell 内嵌内容面板）/ `--radius-full`（胶囊：头像、状态点、pill tab）。嵌套块走同心：内 = 外 − 内边距，菜单行 `--radius-overlay-item` 7 = 10 − 3。没有第五档：shadcn 基准圆角派生的 `rounded-sm/md/lg/xl/2xl` 与旧浮层圆角档已删，ESLint 与 design:lint 全仓 error。
- Web 布局 token（ADR-0223 决策 5，Tailwind spacing 同名：`p-panel-p`、`px-page-x`、`min-h-row`…）：`--shell-gap` 8（AppShell 内嵌面板四周、Workspace pane 间距）· `--page-x` 24（页面左右边距）· `--page-header-h` 48（页头高）· `--section-gap` 24（小节间距）· `--panel-p` 16（面板 / 分组卡内边距）· 行最小高 `--row-dense` 28（表格、盘口）/ `--row` 36（列表、菜单）/ `--row-comfy` 44（带说明的设置行）。
- 间距走 Tailwind 4px 网格（`--space-2` = `p-2` = 8px）；标准弹窗宽 `w-dialog` 360px。图标统一 lucide，默认 16、密集 14，stroke 1.5。

### Mobile 圆角

mobile 圆角分三类（ADR-0203 决策 5，对齐 iOS 27），不用 web 的 radius 档：

- **capsule**：固定高度的控件（按钮、pill、分段控件、搜索框、下拉按钮）圆角 = 高 / 2，用 `capsule(h)`；高度未知的圆点 / 头像用 `--rad-full`。
- **fixed**：容器与文本输入外壳取 `RAD` 具名档（`--rad-xs` … `--rad-sheet`）。iOS 的文本框不是胶囊，输入外壳也不是。
- **concentric**：嵌在外框里的块与外框同心，内圆角 = 外圆角 − 内边距（下限 0），用 `concentric(outer, inset)`。

| token         | 值  | 用途                         |
| ------------- | --- | ---------------------------- |
| `--rad-xs`    | 4   | 小标记、紧嵌套内块           |
| `--rad-sm`    | 6   | 小型行内容器                 |
| `--rad-md`    | 8   | 紧凑容器、紧凑输入外壳       |
| `--rad-lg`    | 10  | 容器                         |
| `--rad-xl`    | 12  | 文本输入外壳（Field、金额框） |
| `--rad-card`  | 14  | 卡片、高输入外壳             |
| `--rad-sheet` | 20  | 底部 sheet 上沿              |
| `--rad-full`  | 999 | 高度未知的胶囊               |

## 阴影与层级

- 浮层 `--elevation-overlay`，弹窗 `--elevation-modal`（更大更沉），卡片悬停 `--elevation-card-hover`（dark 为 none，靠 `--fill-3` 悬停填充抬升）。Mobile 阴影是 RN `boxShadow` 串，分四档：填充轨上的实心键（segmented 选中块、Android JS 开关滑块）`--elevation-control`、裸轨上的系统滑杆滑块 `--elevation-slider-thumb`（iOS 实测值；iOS 系统开关滑块无阴影）、toast 与浮层 `--elevation-overlay`、sheet `--elevation-modal`。
- 层级刻度：`--z-modal` 60 < `--z-overlay` 70 < `--z-tooltip` 80——浮层恒高于弹窗。Toast 不在刻度内。

## 状态与交互

- 焦点：`--ring`（= `--info`）3px，50% 不透明度。
- 选中填充：Checkbox / Radio / Slider 已选段 / Web Switch 开（`--switch-track-on` = `--primary`）走 `--primary`，勾用 `--primary-foreground`。侧栏选中底仍是 `--fill`，选中条同样走 `--primary`。链接与 tx hash 走 `--info`。Mobile iOS 系统开关开态仍是中性灰（系统滑块恒白，暗色下 `--primary` 近白会吞掉滑块）。
- Tab 下划线指示条：用 `--primary`（与 Mobile 一致），不用 `--info`——Tab 是导航层级，不是开关态。
- 按下：按钮下沉 1px（`translate-y-px`）。
- 禁用：通用按钮整体 50% 不透明；Buy / Sell 只降填充（75%），文字仍是 `--on-fill`，避免文字对比被一起压掉。Mobile 禁用态只降底不降字：底面 `--fill-2`，文字 `--disabled-text`，不要用整体透明度。
- 悬停：实心按钮降到 90%（`--primary`、`--destructive`）或 80%（secondary 按钮的 `--fill-2`）。

## 动效

- 每个动画都要表达一件事：状态变了、两个元素有关系，或者操作有了反馈。不做纯装饰。
- 不回弹。交易界面的缓动和弹簧都没有可见的过冲。
- 时长七档（ms）：instant 100 · fast 150 · base 200 · moderate 250 · slow 300 · surface 400 · pulse 2000。小元素用 150–250，整块面板最多 400；pulse 只给骨架呼吸这类循环。
- 缓动五条：standard（元素留在屏上换状态）· enter（出现、展开）· exit（离开、收起）· emphasized（跟手的位移：浮动 label、开关滑块、买卖 pill）· pulse（只给循环）。
- 只动位置、缩放、旋转和透明度，不动宽高和边距。
- 系统开了「减少动态效果」时，关掉位移、缩放和平滑滚动，保留淡入淡出和颜色变化。
- 取值源在 `packages/design-tokens` 的 `motion.ts`（ADR-0246）。web 是 CSS 变量 duration-* / ease-* 和 Tailwind `ease-*`；mobile 从 `motionTokens` 取。

## 图标与标识

- Logo 在 Logos 组：`berth-mark.svg`（Depth Bars：三条斜切 14° 的胶囊，海港青三色阶）与 `berth-lockup-white.svg`（白字锁版，仅暗底）。
- 加载动画 `berth-wave`：三条胶囊依次变亮并从左展开。
- 界面图标为线性单色图标，跟随 `currentColor`；不用 emoji。
- **服务商 logo 是单色规则的例外**（ADR-0241）：只用于身份标识（服务商列表行、已连接行、模型分组标题、表单与管理头部），恒放中性底块（`--fill-2`，web 圆角 `--radius-control`、mobile `--rad-sm`），不用于状态、操作、按钮或大面积装饰；状态仍走 `--success` / `--warning` 文字。取官方来源的原色 SVG，单色标跟 `--foreground` 以适配亮暗（官方同样提供亮暗两版），不改形、不描边、不另配底色。Berth 自己的 UI 不取这些品牌色。自定义端点没有 logo，用线性图标。

## Mobile

### 两壳主题的关系

- 两壳**同色相**（hue 285，偏紫的中性近黑；整条面梯子饱和度统一 .012），涨跌色同源（`@berth/trade-settings`）。
- **两壳 dark 同明度**：mobile-dark `--background` `#07070c` / `--card` `#111117` / sheet 里的 `--card` `#1a1a20` 与 web dark 的 `--background` / `--card` / `--modal`（oklch .13 / .18 / .22）同值；`--chip` `#2a2b31`（.29），`--border` = 所在层 + .02。
- mobile 起源的扩展槽（`--chip`、`--hair`、`--text-3`、`--disabled-text` 等）在 web 两档也有值，取 web 梯子上的对应位置；`--fill` 一族两壳都是半透明填充，web 取前景洗、mobile 取 Apple 填充灰。
- 涨跌取 classic + 冷色涨的默认快照。`--long` / `--short` 是**文字口径**（light 档经 `deriveReadableTone` 压 L 到 AA）；mobile 实心填充用 `--long-fill` / `--short-fill`（原值，两档相同）。两种口径不能混用：混用会让 light 药丸比设计稿深一大截。

### 面分层（ADR-0195）

light / dark 同一条规则：**越高的面越亮**。取值来自 Apple semantic background。

- **屏型是作用域**：屏根声明 `data-surface`，`--background` 与 `--card` 在作用域里取值，组件不感知。
  - **plain**（缺省）：交易、行情、K 线、列表、聊天、钱包流程。light 白底 `#ffffff` + 灰内容面板 `--card` `#f2f2f7`。
  - **grouped**（`data-surface="grouped"`）：设置、账户、Bot 设置、表单。light 灰底 `#f2f2f7` + 白卡 `--card` `#ffffff`。
  - dark 两种屏型同值：`--background` `#07070c`，`--card` `#111117`。
- **elevated 层**（sheet 根声明 `data-level="elevated"`）：dark 的 `--background` 抬到 `#111117`、`--card` 抬到 `#1a1a20`；light 面色不变，靠 `--elevation-modal` 阴影与遮罩分层。
- **控件填充是半透明的 `--fill` > `--fill-2` > `--fill-3`**，叠在任何面上都成立：`--fill` 选中 chip / 激活图标钮，`--fill-2` segmented 轨 / 输入框 / 图标钮，`--fill-3` 骨架与图标底座。不要拿填充当浮层底色，浮层用不透明的 `--card`。
- `--chip` 是填充轨上的实心键（segmented 选中块、TP/SL 单位键）：light 白键配 `--elevation-control`，dark `#2a2b31` 亮过它所在的填充轨。
- 分隔线：`--hair` 半透明发丝线，`--border` 不透明描边。
- web 没有屏型作用域：四级面见「原则」，light 是灰底托白面。

### on-fill 口径

- 实心填充面上的文字一律用 `--on-fill`：Buy / Sell 主按钮、SideToggle 选中的那一侧、涨跌药丸。不要用 `--primary-foreground` 或 `--foreground` 拼凑，否则会出现「同一行 Buy 白字、Sell 黑字」。
- 取值：四档一律白字 `#ffffff`。web light 填充复用压暗后的 `--long` / `--short`；web dark 复用原色、mobile 两档用原色（对比度不足，见文末豁免表）。

## 在 Design canvas 上使用

- 拷到 canvas 的文件：`tokens.json`、`tokens.css`、`components/bundle.css`、`components/bundle.js`、`fonts/` 整个目录。
- artboard 在 `support.js` 那行之后依次加载：`tokens.css` → `components/bundle.css` → `components/bundle.js`。`bundle.css` 本身不含取值，少了 `tokens.css` 组件会失色。
- 组件挂在 `window.Berth` 下：`<x-import component-from-global-scope="Berth.Button">`。无需 provider。
- **artboard 根元素必须写 `data-theme`**（`web-dark` / `web-light` / `mobile-dark` / `mobile-light`）：组件的 `dark:` 变体认的是 `data-theme`，不是 web 壳的 `.dark` class；不写时取值回落 `web-dark`，但 `dark:` 变体不生效。
- 根元素的字体写 `font-family: var(--font-sans)`；数字列加 `font-feature-settings: "tnum"`（同 `font-mono`）。
- 浮层类组件（Dialog / Sheet / Drawer / Select / DropdownMenu / Popover / Tooltip …）默认 portal 到 `document.body`，取不到 artboard 的 `data-theme`，模态的 `fixed inset-0` 还会盖满整张画布。要在 artboard 内摆打开态：用 `<x-import component-from-global-scope="Berth.OverlayScope" theme="web-dark">` 包住（它持有 `data-theme` 并充当 portal 挂载点），浮层用 `defaultOpen`。各浮层打开态的写法看 Overlays 组的卡。
- **Web kit 页**：canvas 的 Web kit 页（`web-kit-*` 板，每组 dark / light 各一张）把全部卡摆在一起，是浏览 web 组件库的入口；板是生成物，不手改，改组件 = 改 uikit 的 `*.card.tsx` 后重建发布。

## Not synced

- 未入 token：`dot-before` 工具类的 `#ff8f34`、autofill 的 `#465a7e66` 与 `global.css` 中少量写死灰（`#cacaca`、`#929292`、`#242424`）——属存量，不是系统值；web 的 `w-dialog` 与 shadcn `rounded-sm` / `rounded-md` / `rounded-2xl` 派生档在 `apps/web` 的 `global.css`，未进 `packages/design-tokens`（派生档迁完即删）。
- 字体：只带了 Inter latin 子集（其它 6 个子集与 Berth Sans / Playfair / IBM Plex / Bebas Neue 未带；Berth Sans 目前是占位字形）。
- 组件：由 esbuild 从 `packages/uikit/src` 直接打成 IIFE（`window.Berth`），React 18 走全局；`bundle.css` 是只扫打进 bundle 的源文件的 Tailwind v4 产物，取值全部来自 tokens。导出面从 uikit 自动推导（`ui/*.tsx` 全部 + 包根 patterns），除显式排除名单外都在 `window.Berth` 上：重依赖或 canvas 无意义的 `chart` / `resizable` / `carousel` / `sonner` / `submit-toast` / `sidebar` 未打包。每个打包模块在 `components/<Name>/preview.html` 有一张卡（由 uikit 里的 `<name>.card.tsx` 生成：变体矩阵 + children 组合；浮层件摆的是打开态），按 Actions / Inputs / Navigation / Overlays / Display / Patterns / Templates 分组；Templates 组是 AppShell 与五个页面模板的静态骨架。各族子件同名前缀（如 `Berth.SelectTrigger`）；props 以 `packages/uikit/src/ui/<kebab>.tsx` 为准。mobile `src/ui` 未打包（原生控件走 Mobile kit 手画）。
- 打包未走 React Compiler（产物与 web 运行时略有差异，仅影响性能不影响样式）。
- 涨跌六槽只收了 classic + 冷色涨这一档默认快照，其余（3 配色档 × 冷暖 × 明暗）由 `@berth/trade-settings` 运行期解析，未入 token。

## 对比度豁免

本段由 `tooling/design-system` 从 `packages/design-tokens` 的 `contrastWaiver` 生成（ADR-0184 决策 4）。以下 pair 低于 WCAG 阈值、有意保留；其余文字类 token 在四个主题下均由 `packages/design-tokens` 的对比度闸断言达标。

| token | 承载面 | 主题 | 仍守下限 | 理由 |
| --- | --- | --- | --- | --- |
| `--control-edge` | `--background`、`--card` | 全部适用 mode | ≥ 1.9:1 | 稿定值 checkBorder（light 30% / dark 32%，BERTH-709）；未达 1.4.11 的 3:1，待设计裁决（BERTH-1579） |
| `--on-fill` | `--long`、`--short` | web-dark | ≥ 1.8:1 | 设计定值：涨跌实心填充保留配色档原色、字一律白（大佬 2026-10-29 裁决）；最差 brand 冷色 #32D3D6 上 1.84:1 |
| `--on-fill` | `--long-fill`、`--short-fill` | 全部适用 mode | ≥ 1.8:1 | 设计定值：涨跌实心填充保留配色档原色、字一律白（大佬 2026-10-29 裁决）；最差 brand 冷色 #32D3D6 上 1.84:1 |
| `--text-3` | `--background`、`--card` | 全部适用 mode | ≥ 2.5:1 | 三级弱化文字（稿无此槽，依附 muted-foreground 自推），口径 ≥2.5（ADR-0118 Addendum） |
| `--chart-grid` | `--background` | 全部适用 mode | ≥ 1.1:1 | K 线网格是装饰分隔线（1.4.11 不适用），只要求与 pane 底色（= background）拉得开 |
