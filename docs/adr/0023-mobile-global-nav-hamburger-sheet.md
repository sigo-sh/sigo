---
status: accepted
date: 2026-06-17
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 移动端全局导航 = 汉堡 Sheet，未路由 context 铺 Coming soon 占位

> ⚠️ 路径注记：本文中的旧壳路径（`apps/web/src/app/*` / `apps/mobile/src/{auth,components,…}` 等）已按 [ADR-0053](./0053-shell-directory-structure-role-buckets.md) 目录重排——换算见其「路径追溯」表；正文保持历史原貌不改写。

{NOTE_TEXT}

## Status

accepted（2026-06-16，移动端 Header 借鉴 Lighter 优化 grilling 产出）。

**2026-08-27 Addendum（SIGLA-393）**：perps trade 的 Header compact chrome 随交易 surface
扩到 `<=1000px`，`1001px+` 恢复 desktop；spot / outcome 与非 trade 页仍使用 `md` 边界。
继续遵守本文的「纯 CSS、无首帧 JS viewport 分叉」决策：Header 只按 URL 中可同步解析的
market kind 选择一组静态 class（`min-[1001px]` 或 `md`），class 策略与 trade surface 的
layout-mode resolver 由同一 seam 发布。Deposit、desktop nav、主题/语言/交易设置与汉堡必须
成组切换，不能靠根 `overflow-x-hidden` 裁掉控件。

**2026-10-28 Addendum（SIGLA-1343，收窄 SIGLA-393 的顶栏断点）**：全局顶栏 chrome
在**所有路由**（含 spot 与非 trade）于 `<=1000px` 收进汉堡，`1001px+` 恢复桌面 tab 与
主题/语言。SIGLA-393 把非 perp 留在 `md` 之后，顶栏又加上 Earn / Staking / Outcomes /
Leaderboard / Referrals / More，768–1000px 的桌面 tab + 右侧 `div.ml-auto` 把
`document.documentElement.scrollWidth` 撑过视口。交易页 **body** 的 layout mode 不改：
spot 仍只在 `<768px` 进 compact body（ADR-0021）。顶栏 class 不再按 market kind 二选一，
固定字面量 `min-[1001px]`（`GLOBAL_NAV_CHROME_CLASSES`）；仍是纯 CSS，禁止用根
`overflow-x-hidden` 裁控件。

**2026-10-07 Addendum（SIGLA-1088）**：spot 市场按 [ADR-0024](./0024-trade-single-coin-namespace-splat-url.md)
住在 Trade 命名空间（`/$locale/trade/<BASE>/<QUOTE>`，经 market selector 的 Spot tab 进入），
不会有独立 `/spot` 路由，故抽屉移除 Spot / Coming soon 占位；抽屉一级项与桌面顶栏同集合同序。
本文「未路由 context 铺 Coming soon 占位（link=null）」机制当前无使用点、已删除——新 context
上线时直接加可点项，不再预铺占位。汉堡 Sheet / 只放 nav 等其余决策不变。

## 背景

全局 `Header`（`apps/web/src/app/layout/components/Header.tsx`）此前只有桌面单一形态：
`logo + Perpetuals tab + Deposit 按钮 + 主题 + 语言 + AccountPopover` 平铺一行，窄屏
溢出（ADR-0021 §4 已记为已知问题）。借鉴 Lighter 移动端（紧凑顶栏图标行 + 汉堡菜单
抽屉）优化移动端 Header 的 UI 与交互。

关键现实约束：

- **Sigla 当前只有 3 个路由**：`trade/$pair`、`settings`、`index`（重定向）。Portfolio /
  Spot / Vaults / Staking 等 context 是 feature 包但**未接路由、未上线**。
- **AccountPopover（`@sigla/account` 发布）已是完整账户中枢**：connect / disconnect /
  deposit / withdraw / settings / enable-trading 全在内，由账户头像触发。
- 真正的原生 webview（`useDevice().isH5`）下 `Header` 根本不渲染（原生自带壳），故本次
  优化只影响**移动 web 浏览器**。
- uikit 已有 `Sheet`（Radix Dialog，支持 `side="top"`，自带 focus-trap/esc/锁滚/aria +
  tw-animate-css 滑入动画）。

## 决策

1. **移动端全局导航 = uikit `Sheet side="left"` 左侧抽屉**（视觉对齐 Hyperliquid 移动端）：
   顶栏**最左** ☰（`<md` 显示）触发，从左滑入约 82% 宽抽屉（`w-[82%] max-w-96 min-w-0`，
   右侧暗 backdrop 可点关闭），内含 logo + 关闭 X + nav 列表。新建 `MobileNavSheet`
   （app/layout）。左抽屉配左汉堡，手势方向自洽。
2. **提前铺导航骨架，未路由 context 铺 disabled「Coming soon」占位**：nav 项 =
   Trade（已上线，可点 + 当前页高亮）/ Portfolio / Spot / Vaults / Staking（未路由 →
   disabled + Coming soon）。nav 项由 `navItems` 配置数组驱动（`to: string | null`，
   null 即未上线），将来某 context 上线只需把 `to` 填上。
3. **汉堡只放 nav**：Disconnect / 出入金 / 设置**不进汉堡**——账户动作单一事实源是
   AccountPopover，避免双菜单重叠。刻意偏离 Lighter（Lighter 无独立账户 popover，故把
   Disconnect 塞进汉堡）。
4. **移动端顶栏精简**：去掉内联 Perpetuals tab（降级为汉堡里的 Trade 项）+ 去掉 Deposit
   按钮（入口已在 AccountPopover 内）。移动端布局 = `☰ + logo`（左簇）…… `语言 + 主题 +
   账户头像`（右簇）；☰ 居最左以对齐左抽屉的滑入方向。
5. **纯 CSS `md`(768px) 断点，桌面 markup 逐字不变**：桌面专属元素加 `hidden md:flex`、
   汉堡加 `md:hidden`。断点与交易页移动分叉（`useIsMobile`，768）同阈值。不 JS 分叉。
6. **容器动画用 Sheet 自带的 tw-animate-css**，不用 motion（ADR-0022 的 motion 是给
   bespoke 动画，不重造 uikit 原语自带能力）。

## 为什么（real trade-off）

- **为什么铺 Coming soon 占位而非只列实页**（B vs A）：可选 A=config 只列已上线项
  （守 YAGNI、不铺死 UI）。选 B 是**主动展示未来产品面**——让用户在移动端就看到
  Perp 之外的产品规划（Portfolio/Spot/Vaults/Staking），是产品信号而非功能。代价是
  shipping 一批点不动的 disabled 行，违背严格 YAGNI；接受，因为这是刻意的产品决策。
  → 这正是「未来读者会困惑『为啥发指向不存在页面的灰导航』」需要本 ADR 记录的点。
- **为什么汉堡不放账户动作**：Sigla 账户动作单一事实源是 AccountPopover（已发布 +
  测试）。汉堡重复 Disconnect/出入金/设置 = 两个账户菜单、双份维护、语义割裂。宁可
  偏离 Lighter，守单一事实源。
- **为什么去 Deposit 按钮而非缩成图标**：功能在 AccountPopover 已有入口，移动端再立一个
  是冗余；去掉最省宽度。桌面保留（宽度够、是主 CTA）。
- **为什么 Sheet 而非自定义面板 / vaul**：移动导航标准就是 Radix Dialog 系 Sheet，
  a11y 全免费、uikit 已有、`side="left"` 仅覆盖宽度即得 HL 式左抽屉视觉。vaul 强在可拖拽
  底/侧 sheet，此处 nav 抽屉用它无收益。（初版曾用 `side="top"` 顶部下拉，下拉动画手感
  不如侧抽屉、且与 HL 不一致，改 `side="left"`。）

考虑过的备选：

1. **本决策（采纳）**：Sheet 汉堡 + Coming soon 骨架 + 账户动作留 AccountPopover。
2. **A：config 只列已上线项**：守 YAGNI，但不展示未来产品面，与「搭骨架」意图不符，弃。
3. **照搬 Lighter 把 Disconnect 塞汉堡**：与既有 AccountPopover 重叠，弃。
4. **JS（useIsMobile）分叉 Header**：单个小组件无需分叉树，CSS 断点更轻且无首帧闪烁，弃。

## Consequences

- UI 装配 / 导航结构决策，非领域术语——不进 `CONTEXT.md`。
- 新增 app 级 nav 配置 `navItems`（app/layout）；将来 context 上线 = 填 `to` 一行。
- disabled「Coming soon」占位是刻意的产品面展示，非未完成 TODO——勿误删。
- 桌面 Header 行为零变更（只加 `hidden md:flex` / `md:hidden` 显隐类）。
- ADR-0021 §4 记的「Header 窄屏溢出」由本 ADR 收口。
- 切换成本：移动 nav 是独立 `MobileNavSheet` + CSS 显隐，回退不触桌面；日后接入真实
  多产品路由，以本 ADR 的 `navItems` 为扩展点。
