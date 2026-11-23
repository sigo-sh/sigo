---
status: accepted
date: 2026-09-14
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0128: 浮层契约 —— 面色降档跟稿、行态在浮层根局部抬槽、几何双档 token 化、层级显式刻度

- 状态：Accepted
- 日期：2026-09-14
- 决策者：founder / design system
- 关联 grill：本次 grill-with-docs 会话（「根据最新设计稿优化 popover / select / dropdown 等有弹出层的组件样式，优先从组件库层面」）
- 关联：
  - [ADR-0118](./0118-dark-theme-recast-cool-blue-no-brand-primary-split-mobile-web-ladders.md)（暗色重铸）—— **本 ADR 部分推翻它**：0118 把 `--popover` 抬到 `oklch(0.40)` 作「独立抬升档」，本 ADR 按新稿降到 `oklch(0.245)`。0118 其余部分（冷蓝 hue 262、去品牌主色、mobile/web 分梯）全部有效。
  - [ADR-0056](./0056-recanonicalize-color-system-theme-inline-elevation-collapse.md) Addendum（浮层抬升档 + `--overlay-border`）—— 「浮层根局部覆写语义槽」这个手法出自这里，本 ADR 把它从单槽（`--border`）推广成契约。
  - [ADR-0061](./0061-mockup-restoration-contract-tokens-over-pixels.md)（mockup 还原契约）—— 本 ADR 是它在浮层族的一次具体执行：轴一（交互形态/信息层级）照稿，轴二（色/圆角/px）提炼成 token。
  - [ADR-0004](./0004-defork-uikit-onto-shadcn-token-contract.md)（de-fork 到 shadcn token 契约）—— 决策 2 的「不改 item className」正是为了守住 de-fork 的可升级性。
  - 稿：`docs/design-system/mockups/Sigla/pc/ui-pc.jsx`（`makeThemePC` + `pcApplyScrollbar`）、16 处浮层实例。

## 背景

设计稿在 `2f8788425`（2026-09-14）**新引入**了三个浮层侧概念，与四天前落地的 ADR-0118 直接冲突：

| 稿侧概念 | 稿值（dark） | 线上现状 |
|---|---|---|
| 浮层面 `--popover` | `oklch(0.245 0.014 262)` | `oklch(0.40)`（ADR-0118） |
| 浮层内行态 `popRowHi` | `oklch(0.305 0.015 262)` | 无此概念，item 用 `bg-accent`(0.33) |
| 浮层外发丝描边 `popBorder` | `transparent + foreground 9%` | `border-border`(0.33) 或 `--overlay-border`(0.5)，两套并存 |

**冲突的实质不是「哪个更好看」，是梯子方向反了**：线上 hover 行（accent 0.33）比浮层面（0.40）**更暗**——hover 读作「压下去」。稿的新梯子（面 0.245 < 行 0.305）让 hover 读作「提上来」，这是浮层内行态的常规心智。0118 当初抬高 `--popover` 是为了让浮层「高过弹窗内的输入框面」，但那个目标由 `shadow-overlay` + 发丝描边承担即可，不必靠面色，而靠面色就必然把行态挤到倒挂。

另有三笔既存债，同族同因，一并收编：

1. **几何三套并存**：`popover` `rounded-[16px] p-4` · `dropdown-menu`/`select` `rounded-xl p-1` · `context-menu`/`menubar`/`hover-card` 仍是 shadcn 原厂 `rounded-md`（从未跟过稿）。`select.tsx` 里甚至有 `rounded-[min(var(--radius-md),10px)]` 这种无人可读的式子。`theme.css` 只有 `--radius: 0.5rem` 一个根，**没有任何 `--radius-*` 桥接**，所以 `rounded-xl` 吃的是 Tailwind 默认值而非设计系统值。
2. **层级靠现场拍**：uikit 全族 `z-50`，调用点已出现 6 处 `z-[90]` + 2 处 `z-[80]`，注释写明原因是「本选择器活在弹窗内部，popover 默认层级压不过 Dialog」。组件没给契约，壳里就硬编码。
3. **调用点补组件的课**：11 个浮层调用点带 `className`，其中 `bg-popover`、`shadow-overlay`、`text-popover-foreground`、`rounded-xl`、`border-0`、`p-1.5` 都是在补组件本该有的默认值。

稿侧几何本身是**手绘噪声，不是刻度**：16 个实例的容器圆角落在 8/9/10/10/10/10/10/10/11/12/12/13，内距 4/5/5/5/5/6/6/6/6/6/14/16。但**行规格在 21 处高度一致**：圆角 7、内距 `7px 10px`、字重 `选中 700 / 常态 500`、字色 `选中 accentInk(=--primary) / 常态 text2`。故容器取中心趋势、行近乎照抄。

## 决策

### 1. 浮层面降到稿值，抬升感交给阴影 + 发丝描边

`.dark` 的 `--popover: oklch(0.245 0.014 262)`。ADR-0118 的「popover = 0.40 独立抬升档」作废，其 `theme.css` 注释里的面阶梯一并改写。light 档不变（`--popover` 仍 == `card` 白）。

「浮起」的读出改由两件事承担：`shadow-overlay`（已有）+ 新的发丝描边（决策 3）。**面色不再兼任抬升信号**——它被行态梯子占用了。

### 2. 行态：在浮层根局部抬语义槽，不动 item className

浮层根（各 `*Content`）挂 `[--accent:var(--overlay-row)] [--border:var(--overlay-border)]`，item 层**保持 shadcn 原厂写法**（`focus:bg-accent` / `data-[selected]:bg-accent`）一字不改。

否决的替代：新增全局 `--popover-row` token 并把所有 item 改写成 `bg-popover-row`。否决理由 = 它要求 `context-menu`/`menubar`/`navigation-menu` 等原厂件**全部改 item className**，正面违反 ADR-0004 的 de-fork 可升级性，而且把「我在浮层里」这条上下文摊派给每个 item 各自记住——那本该由浮层根一次表达。

新增 token（`.dark`）：

```css
--overlay-row: color-mix(in oklch, var(--popover), var(--foreground) 10%);  /* ≈ 稿 0.305 */
--overlay-border: color-mix(in oklch, var(--popover), var(--foreground) 18%); /* 浮层内分隔线，随面自动跟随 */
```

两槽都改成**跟 `--popover` 自动跟随的 `color-mix`**，而非再钉一个绝对 oklch。理由：`--overlay-border` 这次之所以要重算（0.5 是配 0.40 面定的，放 0.245 面上过亮），根因就是它当初写死了绝对值。写死一次，就得跟着面色改一次。

light 档按稿走自己的表达式（`color-mix(in oklch, var(--secondary), var(--foreground) 9%)` / `var(--border)`），不强行统一——白底上的行态本来就不是「把面提亮」。

### 3. 外描边独立成槽，与内分隔线分家

新增 `--overlay-ring`：dark = `color-mix(in oklch, transparent, var(--foreground) 9%)`（稿的 `popBorder`），light = `var(--border)`。

⚠️ 它与 `--overlay-border` **语义不同、不可合并**：`--overlay-ring` 是浮层**外**缘那道发丝（半透明，叠在任意背景上），`--overlay-border` 是浮层**内**部的分隔线（不透明，只叠在浮层面上）。此前二者混用（`popover` 拿 `--overlay-border` 当外描边、`dropdown` 拿 `border-border`）正是描边不统一的根因。

`docs/design-system/mockups/Sigla/CLAUDE.md` 的「少用外描边」仍成立：这里的 9% 发丝不是「卡片外框」，是把浮层从背景里切出来的最小必要边，且稿在 16 处浮层**无一例外**都画了。

### 4. 几何：双档 + token 化，默认档改成 menu

```css
--radius-overlay: 10px;       /* 菜单档容器（稿中位数）*/
--radius-overlay-panel: 12px; /* 面板档容器（带 header / 宽度 ≥320 的那批）*/
--radius-overlay-item: 7px;   /* 行 */
```

- **菜单档**（默认）：`rounded-(--radius-overlay) p-1.5`，行 `rounded-(--radius-overlay-item) px-2.5 py-1.5`。
- **面板档**：`rounded-(--radius-overlay-panel) p-4`。
- `PopoverContent` 加 `variant: "menu" | "panel" | "bare"`，**默认 `menu`**（形状与 `select` 的 `unstyled/bordered/filled` 一致）。现默认是 panel 形（`min-w-[240px] p-4`），改默认会动现有 8 个调用点——按「不背历史负担」逐个过，该传 `panel` 的显式传。
  - `bare`（`p-0`）给「浮层里装的是自带布局的子系统」：cmdk 命令面板、市场搜索结果列表。没有这档，那批调用点只能各自传 `p-0`，而 `p-*` 正是 §7 要禁的。
  - **`min-w` 不进几何契约**：它是「这个浮层该多宽」的调用点关切，不是浮层的形状。旧 `PopoverContent` 默认带的 `min-w-[240px]` 不随 `panel` 档继承——否则 `hover-card` 这种定宽浮层要反过来写 `min-w-0` 去抵消，那个抵消就是契约装错东西的告警。
- 字号**不跟稿的 12.5px**，留 `text-sm`：半像素刻度是债，且 ADR-0061 轴二明确让位仓库 type scale。
- 选中态**跟稿**：`font-bold` + `text-primary`（web 层 `--primary` 已是近白 0.96，且稿的 accent picker 正是写入 `--primary`——选中行跟随用户强调色是设计意图，不是巧合）。字重跳变绑的是 selected 而非 hover，选中即关菜单，不存在悬停抖动。

### 5. 层级：显式刻度，禁调用点硬编码

```css
--z-modal: 60;    /* dialog / alert-dialog / sheet / drawer / date-picker 移动端底板 */
--z-overlay: 70;  /* popover / dropdown / select / context-menu / menubar / combobox */
--z-tooltip: 80;  /* tooltip 可以出现在浮层之上 */
```

**toast 刻意不进这条刻度**：sonner 自带层级（默认 `999999999`），本刻度排不到它，给个用不上的
`--z-toast` 就是往 token 表里灌死槽。

⚠️ **`dialog` / `alert-dialog` 的层级在 JS 里算**（modal stack 要按栈序给层），内联 style 天然赢过
className ⇒ 只加 `z-(--z-modal)` 类是**死码**。故这两件的 JS 阶梯也改成读刻度：栈顶 `var(--z-modal)`、
被压住的下一层 `calc(var(--z-modal) - 10)`、遮罩 `calc(var(--z-modal) - 1)`；`zIndex` 数字 prop 的
逃生口保留为数字分支。

**浮层恒高于模态**（70 > 60）。依据：浮层永远由「已经可见的东西」触发，触发者可以是弹窗，弹窗不可能是浮层触发的——这条偏序是单向的，故可以钉死，不需要现场判断。这正是那 6 处 `z-[90]` 手工加塞要表达的东西，只是此前没地方表达。

### 6. 范围：整个浮层族，tooltip 部分豁免

`popover` / `dropdown-menu` / `select` / `context-menu` / `menubar` / `navigation-menu` / `hover-card` / `command` 全部收编到上述契约。`tooltip` 只跟圆角与阴影，**面色保持 `--tooltip` 独立槽**——它是反色提示面，不是菜单面，不进 popover 梯子。

稿只画了前三件；后几件按同契约推导。理由：留三件跟稿、四件停在原厂，下一轮还得再来一次，且 `context-menu` 与 `dropdown-menu` 同屏出现时会明显不像一家人。

契约落在 `packages/uikit/src/lib/overlay-shell.ts` 一处：`overlayContentVariants`（面 + 几何）、`OVERLAY_ITEM_CLASS` / `OVERLAY_INDICATOR_ITEM_CLASS` / `OVERLAY_SUB_TRIGGER_CLASS`（行的三种形态）、`OVERLAY_SEPARATOR_CLASS` / `OVERLAY_LABEL_CLASS`（分隔线与分组标题的对齐）。**分隔线的负外边距与菜单档内距是同一个数的两种写法**，分散写就等于每改一次内距要追五个文件。

**手搓浮层面一并收编**：壳里还有三处不走 Radix、自己画 `bg-popover` 的面（浮动快捷下单窗、组合图 tooltip、盘口 hover tooltip）。它们不是 `*Content`，探针够不着，但 `--popover` 降档照样砸中它们，且都还留着 `border-border`——正是本 ADR 认定的「描边不统一的根因」。故同批换成 `border-overlay-ring` + `rounded-overlay` + `shadow-overlay`。`FloatingQuickOrder` 的 `z-40` **不动**：它是常驻 chrome 窗口而非瞬态浮层，本就该待在浮层刻度之下。

### 7. 强制：探针 + 调用点清零

- `no-restricted-syntax` 探针（与 ADR-0061 §4 同块）：禁止壳/widgets 给浮层 `*Content` 传**面色 / 圆角 / 内距 / z-index** 类——`bg-popover`、`rounded-*`、`p-*`、`z-[*]`。宽度（`w-52`/`w-(--radix-*-trigger-width)`）是合法的调用点关切，放行。
- 现有 11 个带 `className` 的调用点逐个过，补完组件默认值后删除冗余类。

## 后果

- **`--popover` 是全族共享槽**，降档会同时改变所有浮层观感——这就是它值得写 ADR 的原因，也是唯一一个「改一行、全族动」的点。
- **ADR-0118 的面阶梯注释失效**：`bg .13 < card .21 < muted .285 < accent/border .33 < tooltip .38 < popover .40` 改为 `bg .13 < card .21 < popover .245 < secondary .285 < overlay-row ≈.32 < accent/border .33 < tooltip .38`。注意新梯子里 **popover(.245) 低于 accent(.33)** 是有意的：浮层内的 accent 已被决策 2 局部顶成 `--overlay-row`，全局 accent 只在浮层外生效，不构成撞值。
- **mobile 零波及**：`apps/mobile/src/platform/theme/palette.ts` 根本没有 `popover`/`tooltip` 槽，本 ADR 只动 web 梯子。
- **验收禁 pixel-diff**（ADR-0061 §2 推论）：闸 = Storybook 每族变图 + agent-browser 复验五个真实浮层面（语言菜单 / 钱包菜单 / Pro 子菜单 / 市场搜索面板 / 资产筛选菜单）。

## Addendum（2026-09-28）：选中不铺底改行尾对勾、Select 行直角贴边、自定义圆角 token 进 twMerge

- 状态：Accepted
- 触发：充值弹窗资产下拉的实测反馈（本次 grill-with-docs 会话）——选中行与相邻 hover 行连成一整块分不开
- 影响：修订上文**决策 2 的 item 层写法**（`data-[selected]:bg-accent` 删除）、**决策 4 的「选中态跟稿」**（去掉 `popRowHi` 底）与**行几何**（Select 行改直角）；决策 1 / 3 / 5 / 6 / 7 不动

### 背景

决策 4 让选中态跟稿：`popRowHi` 底 + 700 + `accentInk`。而 hover / 键盘游标也铺同一个 `bg-accent`（经决策 2 局部顶成 `--overlay-row`）。两态**同色**，选中行与相邻 hover 行必然连成一块——充值资产下拉、下单 Pro 菜单、语言菜单三处同病。

否决的两条替代：

- **两态分亮度**：浮层内行态只比面高约 0.08 L（决策 2），再拆两档在暗色下几乎读不出；相邻时仍是连续色块，只是深浅不同，且「谁亮代表什么」没有约定俗成。
- **行间 1px 间隙**：只切开相邻，不区分两态（同色）；1px 暗缝在暗面上辨识度低，3~4 项的短菜单反而显碎。

### 决策

**1. 底色只表意「游标在哪」，选中改走字 + 行尾对勾。** `OVERLAY_ITEM_CLASS` 删 `data-[selected]:bg-accent` / `data-[state=checked]:bg-accent`，保留 `text-primary` + `font-bold`。任一时刻浮层内至多一行有底，结构上不可能再连色。两态分在两个通道（底 vs 字/勾），与 Radix 官方示例、Linear、币安的下拉一致。

**2. 单选族统一行尾对勾。** 新增 `OVERLAY_CHECK_ITEM_CLASS`（`pr-8`）/ `OVERLAY_CHECK_SLOT_CLASS`（`absolute right-2 size-4`）/ `OVERLAY_CHECK_ICON_CLASS`（`size-4 text-current`，勾随行字色）：

- `SelectItem`：对勾常驻，删 `showIndicator` 开关（「有的 Select 有勾、有的没有」本身就是本次要消的不一致）。
- `DropdownMenuItem`：传了 `selected`（true / false 皆算）即单选行，常驻对勾槽；不传 = 动作行，无槽。`asChild` 走 `Slot.Slottable` 把勾塞进子元素内部。
- `DropdownMenuRadioItem`：左侧圆点改右侧对勾，`pl-8` 让位取消。`FlatDropdownMenuRadioItem`（隐藏圆点、只靠行底表意）随之失去存在理由，删除，两个调用点改用 `DropdownMenuRadioItem`。
- `DropdownMenuCheckboxItem` **不动**：多选的左侧勾框是另一种语义（可多勾、勾可取消），不并入单选族。

**3. Select 行直角贴边。** `SelectContent` 横向内距归零（纵向保留 `p-1.5`），`SelectItem` `rounded-none`，`SelectSeparator` 取消 `-mx-1.5` 抵消。只动 Select：它的行是「值列表」，贴边整行更像列表；dropdown / popover 的动作菜单保留决策 4 的内缩圆角块。顺带把 trigger 等宽约束从 Viewport 挪到 Content（Viewport 在内距 + 边框之内，卡它会横向溢出约 14px 被裁）。

**4. 自定义圆角 token 登记进 twMerge。** `cn()` 改用 `extendTailwindMerge`，把决策 4 的 `overlay` / `overlay-panel` / `overlay-item` 登记为 `radius` 主题值。否则 twMerge 不认 `rounded-overlay-item`，后传的 `rounded-none` 覆盖**静默失效**（两类并存，CSS 排序定胜负）——决策 3 的直角第一版就栽在这里。**今后 `theme.css` 新增 `--radius-*` 必须同步登记**。

### 后果

- 全站 Select / 单选 DropdownMenu / 语言菜单观感同时变化；选中辨识由「底」换成「勾 + 字」。Flat 菜单（`FLAT_MENU_CLASS`）选中不加粗，此后靠对勾 + `text-primary` 表意。
- 与稿的 `popRowHi` 选中底**有意偏离**（ADR-0061 轴一：交互形态可以为可辨识性让步，需记录在案，即本条）。
- 决策 2 的「item 层保持 shadcn 原厂写法一字不改」在选中态上不再成立；hover 态（`focus:bg-accent`）与局部抬槽手法仍按原决策。
