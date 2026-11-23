---
status: accepted
date: 2026-10-31
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0223. Web / 桌面设计整体化：角色字号梯、四级面阶梯、单一选中强调色、模式组件与页面模板

Date: 2026-10-31

## Status

Accepted（2026-10-31，大佬拍板「按推荐项走」）。落地父票 [SIGLA-1848](https://linear.app/forsigner/issue/SIGLA-1848)。

延续：[ADR-0184](0184-design-tokens-single-source-generated-per-shell.md)（token 单源、按壳生成）· [ADR-0118](0118-dark-theme-recast-cool-blue-no-brand-primary-split-mobile-web-ladders.md)（冷蓝色相、无品牌主色、两壳两条梯子）· [ADR-0186](0186-mobile-type-ramp-in-design-tokens-zero-arbitrary-font-size.md)（mobile 角色字号梯，本 ADR 给 web 做同构的一条）· [ADR-0195](0195-mobile-surface-layering-plain-grouped-translucent-fills-elevated-scope.md)（mobile 面分层与半透明 fill，本 ADR 把 fill 体系引到 web）· [ADR-0128](0128-overlay-contract-surface-demotion-root-slot-lift-two-tier-geometry-explicit-stacking.md)（浮层几何与层级刻度）· [ADR-0214](0214-web-design-restoration-nav-single-source-route-consolidation.md)（导航单一来源，本 ADR 的 AppShell 承接它的 Sidebar）· [ADR-0190](0190-design-arbiter-is-ticket-pinned-design-canvas-legacy-mockups-archived.md) / [ADR-0191](0191-single-design-canvas-by-feature-area-and-artboard-sha-pinning.md)（canvas 钉稿判官）。

只动 web 两档（`web-dark` / `web-light`）与 `@sigla/uikit`、`apps/web`、web artboard。mobile 两档取值与 `apps/mobile` 不在本 ADR 范围。

## 背景

目标是 Linear 那种整体性。拆 Linear 的界面，整体性来自五处：一个外壳（侧栏 + 内嵌圆角内容面板，所有页面都住在里面）；统一页头；少数几个反复出现的模式（设置类页面全是「小节标题 + 分组卡 + 行」，列表行与 chip 同形）；颜色极克制（灰阶 + 一个强调色，只用于选中 / 开关 / 状态点）；一套密度。token 只保证「同一个东西每次长得一样」，模板与模式才决定「每一屏是同一种东西」。

2026-10-31 实测 Sigla web：

- **设计稿不走系统**：22 张 `web-*.dc.html` 里 15 张零 `Sigla.*` 组件；写死 hex：`web-markets` 27 处、`web-sidebar` 12、`web-login` 11、`web-command` 9。
- **字号规则与实际脱节**：README 规定「只用 Tailwind 默认档 + `text-2xs`」，`apps/web` / `packages/widgets` / `packages/uikit` 里任意值字号 `text-[12.5px]` ×84、`[13px]` ×44、`[11px]` ×35、`[11.5px]` ×30、`[10.5px]` ×24、`[13.5px]` ×19 等共十余种。根因：默认档 12 → 14 跨度对交易密度太大，13 无档可落。
- **圆角十余种**：`rounded-lg` / `full` / `xl` / `md` / `2xl` / `sm` / `xs` 加 `[10px]` `[9px]` `[5px]` `[8px]`。
- **面阶梯 8 级**（dark：.13 / .19 / .21 / .245 / .25 / .285 / .32 / .33），且 `--modal` .19 比 `--card` .21 还暗。Linear 只用约 3 级。
- **无模式层**：uikit 80 个原子组件，没有 PageHeader / SettingsRow / ListRow / StatTile 这一级；每屏手拼，于是每屏都略有不同。

## 决策

### 1. web 字号改为角色梯，正文基准 13

与 ADR-0186 同构：按角色命名、px 档、每档带行高，字号只区分信息密度层，层内层级靠字重与颜色。web 与 mobile 两条梯子不共值，同名角色语义一致；web 多一档 `body-lg`。

| 档名 | size / lineHeight | 用途 |
|---|---|---|
| `caption` | 11 / 16 | 表头、盘口、表格密集行、脚注、杠杆 tag |
| `label` | 12 / 16 | 字段标签、chip、meta 行、交易面板标签 |
| `body` | 13 / 18 | **默认 UI 文字**：列表行、表格行、导航、tab、按钮 |
| `body-lg` | 14 / 20 | 表单与弹窗正文、段落 |
| `title` | 16 / 22 | 卡片 / 弹窗 / 小节标题 |
| `title-lg` | 18 / 24 | 页头标题 |
| `headline` | 20 / 28 | 行情头价格、次级大数 |
| `display-sm` | 24 / 32 | 金额输入、Dashboard 统计大数 |
| `display` | 30 / 36 | 概览主数 |
| `display-lg` | 36 / 44 | 单屏唯一主数（账户价值） |

- 映射（只看字号，机械执行）：≤ 11 → `caption`；11.5–12.5 → `label`；13–13.5 → `body`；14–14.5 → `body-lg`；15–16 → `title`；17–18 → `title-lg`；19–22 → `headline`；24–26 → `display-sm`；28–30 → `display`；34–36 → `display-lg`。Tailwind 默认字号类（`text-xs` … `text-4xl`）与 `text-2xs` 同样按 px 落档。
- **`12.5px` 落 `label` 12**：这是存量最多的值（84 处），多数在交易面板。迁移逐屏截图对稿；若某个角色明显应是正文，按角色改 `body`，不按值。
- 页面标题不再用 `text-3xl` 级大字：Linear 式页头是 `title-lg` + 字重 600。营销面（`sigla-sans` / `playfair`）不受本梯约束。
- 旧 `FONT_SCALE` / `FONT_EXTENSIONS` 删除，由 `WEB_TYPE_RAMP` 取代，生成器产出 web tailwind 的 `fontSize` 扩展（`text-caption` … `text-display-lg`）。

### 2. 面阶梯压到 4 级不透明面，状态与控件填充改为半透明 fill

不透明面只有四级，越高越亮（dark）/ 靠阴影分层（light）：

| 级 | token | web-dark 初值（oklch L，H262） | web-light |
|---|---|---|---|
| 底 | `--background` | .13 | .97 |
| 面板 | `--card` | .18 | 白 |
| 抬升 | `--modal` | .22 | 白 + `--elevation-modal` |
| 浮层 | `--popover`（含 tooltip、menu、select） | .26 | 白 + `--elevation-overlay` |

- 抬升 < 浮层，与 z 刻度一致（浮层恒高于弹窗，ADR-0128），修掉今天 modal 比 card 暗的倒挂。
- **控件填充与交互态一律半透明 fill**（`foregroundWash`，叠在任何面上都成立）：`--fill`（选中行、导航选中、激活图标钮）> `--fill-2`（控件底：输入框、segmented 轨、secondary 按钮、交易数字井）> `--fill-3`（悬停、骨架）。web 两档取值按「叠在 `--card` 上的视觉明度」与今天对应面对齐。
- shadcn 契约名保留为别名，指向 fill，uikit 不必逐处改名：`--secondary` / `--muted` / `--input-well` → `--fill-2`；`--accent` / `--overlay-row` / `--nav-active` → `--fill`；`--card-hover` → `--fill-3` 叠 card。新代码直接写 fill 名，别名在模式与模板迁完后删除。
- 分隔线：`--border` 不透明描边、`--hair` 半透明发丝线，浮层内仍用 `--overlay-border` / `--overlay-ring`（语义不变，取值按新浮层面重算）。
- 上表是初值。最终值在 token 票里由对比度闸（`contrast.test.ts`）+ 总览板对稿定稿；`--muted-foreground` 必须在四级面与 fill 叠面上都过 4.5:1。
- web-light 同一结构同步定值；验收先验 dark。

### 3. 无主色不变，`--info` 是唯一的「选中 / 焦点」强调色

- 主操作仍是 `--primary`（dark 近白 / light 近黑）。品牌色不做大面积填充。
- `--info`（海港青）扩为**唯一的选中 / 开关 / 焦点指示色**，只用于小面积指示：Switch 开、Checkbox / Radio 选中、Slider 已选段、焦点环（已是）、侧栏选中项的左侧指示条（选中底仍是 `--fill`）、链接与 tx hash（已是）。
- 不用于：按钮填充、卡片底、整行底、徽章底。
- Tab 下划线指示条例外，用 `--primary`（与 Mobile 一致）：Tab 是导航层级而非开关态，染 `--info` 会和 Switch / Checkbox 争「选中」语义（大佬 2026-10-31 裁决）。
- 涨跌、状态、分类序列三类数据色规则不变。

### 4. 圆角四档 + 同心规则

| 档 | 值 | 用途 |
|---|---|---|
| `rounded-control` | 6 | 按钮、输入框、chip、segmented 轨、tag |
| `rounded-container` | 10 | 卡片、面板内分组卡、菜单 / select 浮层 |
| `rounded-surface` | 12 | 弹窗、面板型浮层、AppShell 内嵌内容面板 |
| `rounded-full` | 999 | 胶囊：头像、状态点、pill tab |

- 嵌套块走同心：内 = 外 − 内边距（复用 `concentricRadius`）。菜单行 7 = 10 − 3，即今天的 `--radius-overlay-item`，改为派生值。
- `--radius-overlay` / `--radius-overlay-panel` 并入 `container` / `surface`；shadcn `--radius` 派生的 `rounded-sm/md/lg/xl/2xl` 在 `apps/web` / `packages/widgets` / `packages/uikit` 禁用（uikit 内部改写为四档）。

### 5. 布局 token

| token | 值 | 用途 |
|---|---|---|
| `--shell-gap` | 8 | AppShell 内嵌面板与窗口 / 侧栏的间距 |
| `--page-x` | 24 | 页面内容左右边距（Workspace 模板除外） |
| `--page-header-h` | 48 | 页头高度 |
| `--section-gap` | 24 | 小节之间 |
| `--panel-p` | 16 | 面板 / 分组卡内边距 |
| `--row-dense` / `--row` / `--row-comfy` | 28 / 36 / 44 | 表格与盘口行 / 列表与菜单行 / 带说明的设置行最小高 |

控件高度（26 / 34 / 40 / 48）不变。图标统一 `lucide-react`，默认 16、密集 14，stroke 1.5。

### 6. 模式组件层：`@sigla/uikit` 的 `patterns/`

不含领域逻辑、跨页面复用的组合件，放 uikit 不放 widgets。首批：

- `PageHeader`：标题 + 右侧动作 + 可选副行（tab / filter）
- `FilterBar`：pill 形筛选与视图切换
- `SettingsSection` / `SettingsGroup` / `SettingsRow`：小节标题 + 分组卡 + 行（左侧标签与说明，右侧控件）
- `ListRow`：图标 / 头像 + 主次文字 + 右侧 meta / chip，统一行高
- `DataTable` 统一外观：表头 `caption`、行 `--row-dense` / `--row`、数字列右对齐 `font-mono`
- `StatTile`：标签 + 大数 + 涨跌副值
- `EmptyState`：图标 + 一句说明 + 可选动作
- `Panel`：带可选标题栏的面板

### 7. 页面模板：AppShell + 五个模板，每页必须选一个

- **AppShell**：承接 ADR-0214 的 Sidebar；右侧是 `--card` 底、`rounded-surface` 的内嵌内容面板，四周 `--shell-gap`，所有路由都渲染在面板里。窄屏（< 1024）面板贴边、去圆角。
- **Workspace**：交易页。多 pane dock，pane 之间 `--shell-gap`；pane 内部另有密度规则（盘口 / 成交 / 表格用 `caption` + `--row-dense`，交易面板用 `label` / `body`）。
- **Index**：Markets、Leaderboard。`PageHeader` + `FilterBar` + `DataTable`。
- **Dashboard**：Portfolio、Earn（含 Vaults / Staking 详情）。`PageHeader` + `StatTile` 行 + tab + 表。
- **Settings**：Bot 设置、Devices、Settings、Referrals、Fees。`PageHeader` + `SettingsSection`，内容列最大宽 720 居中。
- **Conversation**：Bot 线程。消息流 + 底部固定输入栏（SIGLA-1846 的形态）。

登录、配对、Command 面板、手机待签请求等全屏流程 / 浮层不进模板，但只准用模式组件与 token。

### 8. 设计稿与代码两侧上闸，逐区收紧

- **design:lint**：web artboard 禁写死 hex；字号与圆角只准走 token（CSS 变量或 `Sigla.*` 组件）。
- **ESLint（`apps/web` / `packages/widgets` / `packages/uikit`）**：禁 `text-[Npx]` 任意值字号、Tailwind 默认字号类、`rounded-[…]` 任意值圆角与派生档 `rounded-sm/md/lg/xl/2xl`。
- 与 ADR-0186「零白名单一次清」不同：web 存量大且与模板迁移绑在一起，故**先 warn，按功能区迁完一区即把该区目录升 error**，最后一区迁完全仓 error 并删白名单。白名单只登记目录，不登记单行。
- 设计系统 README（`tooling/design-system/artifact/README.md` 生成源）同步改写：字号、面阶梯、强调色、圆角、布局、模式与模板章节。

### 9. 执行顺序

1. token（决策 1–5）进 `packages/design-tokens`，生成器同步到 canvas；闸以 warn 级接入。
2. canvas 上把 `web-kit-theme` 升级为「token + 模式 + 模板」总览板，大佬看稿定稿；token 初值按板回调。**token 与总览板同批验收，不单独上线**。
3. uikit 实现 `patterns/` 与 AppShell + 模板。
4. 按功能区一区一票迁移，每票先改 canvas 再改代码，迁完该区闸升 error：Settings 类 → Index → Dashboard → Bot → Trade → 全屏流程。
5. 全仓闸升 error，删别名与白名单。

## Considered Options

- **只改 token / uikit，不做模式与模板** — 否。今天的不一致主要在页面组合层，token 对齐后每屏仍各拼各的。
- **web 沿用 Tailwind 默认字号档，只补一个 13** — 否。`text-sm` 等名字不表达角色，设计稿与代码会继续各取各的值；与 mobile 角色梯也对不上。
- **保留 8 级不透明面阶梯，只修 modal 倒挂** — 否。级数多是「每屏略有不同」的来源之一；半透明 fill 已在 mobile 验证（ADR-0195），叠在任何面上都成立。
- **恢复品牌主色做主按钮（Linear 用 indigo）** — 否。ADR-0118 的「无主色、颜色只为数据服务」在交易界面更重要：涨跌色不能和主操作色抢。强调色只做小面积选中指示，取 Linear 的克制而不取它的配色。
- **交易页豁免模板** — 否。交易页是用户停留最久的页面，豁免等于整体性最弱的一块最显眼；用 Workspace 模板承接，pane 内密度单列规则。
- **先只做 dark** — 否。token 结构两档一起定，light 只是值；分两次做等于结构改两遍。验收先验 dark。

## 落地

父票 [SIGLA-1848](https://linear.app/forsigner/issue/SIGLA-1848)，子票 SIGLA-1849（token）→ SIGLA-1850（canvas 总览板）→ SIGLA-1851（闸）/ SIGLA-1852（patterns）/ SIGLA-1853（AppShell + 模板）→ SIGLA-1854 ~ SIGLA-1859（逐区迁移）→ SIGLA-1860（收尾），阻塞边以 Linear 原生关系为准。

## Addendum（2026-10-31）：Workspace 回到 AppShell 面板内，pane 之间 1px 发丝线

- 状态：Accepted（2026-10-31，大佬拍板「B」）
- 影响：改写**决策 7 的 Workspace 一条**；AppShell 不再为 Workspace 破例。其余模板与决策 1 ~ 6、8 不变。

### 背景

决策 7 原文让 Workspace 的 pane 之间留 `--shell-gap`，落地时 AppShell 面板遇到 Workspace 退为透明，各 pane 各自画 `--card` 圆角面、露出 `--background`。结果交易页成了唯一一个不在「侧栏 + 一整张面板」轮廓里的页面——与决策 7「所有路由都渲染在面板里」和 Considered Options 否决「交易页豁免模板」的理由（整体性最弱的一块最显眼）自相矛盾；8px 缝在交易页横竖各吃掉二三十像素。

### 决策

- **Workspace 与其它模板一样渲染在 AppShell 面板里**：`--card` 底、`rounded-surface`、四周 `--shell-gap`、`--card-edge` 外缘；AppShell 删掉对 Workspace 的透明 / 去外缘特判。
- **pane 内部平铺、1px 发丝线分隔**：pane 容器底色 `--border`、pane 间距 1px，pane 本身 `--card` 底、无圆角，贴满面板（面板的圆角与裁切兜住四角）。
- **拖拽调宽手柄压在发丝线上**：命中区约 `--shell-gap` 宽、居中跨在 1px 线两侧，悬停 / 拖拽时高亮；不再占用 pane 之间的空隙。
- pane 内密度规则不变（盘口 / 成交 / 表格 `caption` + `--row-dense`，交易面板 `label` / `body`）。

### Considered Options

- **维持 pane 各自成卡、间隔 `--shell-gap`** — 否。理由见背景。
- **面板内 pane 之间仍留 `--shell-gap` 缝、露出 `--card`** — 否。缝里没有分隔信号，pane 边界只能靠内容对齐猜；仍白吃间距。
