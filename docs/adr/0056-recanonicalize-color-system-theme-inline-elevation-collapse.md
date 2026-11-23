---
status: accepted
date: 2026-07-04
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0184-design-tokens-single-source-generated-per-shell
codified_in: []
---

# ADR-0056: 颜色系统 re-canonicalize —— `@theme inline` + `:root=light`/`.dark` + 灰面高程收敛

- 状态：Accepted（**部分 superseded by [ADR-0184](./0184-design-tokens-single-source-generated-per-shell.md)**，2026-10-22：只取代「`theme.css` 是唯一色值真相源」这一前提——`:root` / `.dark` 取值块改由 `packages/design-tokens` 生成；`@theme inline` 桥接、选择器结构、oklch/hex 格式约定全部不变。）
- 日期：2026-07-04
- 决策者：founder / perpetuals UI
- 关联 grill：本次 grill-with-docs 会话（"按 shadcn 最佳实践优化颜色系统，不背历史"）
- 关联/supersede：[ADR-0004](./0004-defork-uikit-onto-shadcn-token-contract.md)（de-fork 到 shadcn 契约）—— 本 ADR **supersede 其决策 #4**（`:root`=dark）、**收窄其决策 #3**（oklch 一刀切）。ADR-0004 的 de-fork 契约本身仍成立，本 ADR 是其之后漂移的再收敛。

## 背景

ADR-0004（2026-05-31）已把 uikit 系统性 de-fork 回 shadcn 语义 token 契约。此后颜色系统再次漂移出混乱，勘察（`packages/uikit/src/styles/theme.css`，300 行）确认三类乱象 + 一个架构 footgun：

**漂移回来的乱（对照 ADR-0004 终态）：**
1. **hex 又混回来**：`--background:#060606`、`--card:#121317`、light `--background:#e6e6e6`、`--long/--short` 均 hex，违反 ADR-0004 #3。
2. **注释掉的死值**：`/* --background: oklch(...) */`、`/* --card: ... */` 等，注释即"乱"本身。
3. **未登记 token**：`--muted-foreground-2 / --scrim / --hair / --primary-dim`（web+uikit 各 0 引用，纯死重量）、`--chart-cursor-fill`（1 用）。

**灰面高程语义混乱（"被弄混乱"的本体）：** 10 个灰面 token 挤在 ~7 个明度档，含 2 处精确撞值（`muted==popover` #181818、`surface-2==border/input` #242424），且 `--accent`（#404040，最亮灰）三重滥用——`hover:bg-accent`(40) + 静态 `bg-accent`(20) + `border-accent`/`text-accent`(28，当分隔线/控件边)——远离 shadcn 的"克制 hover 底"语义。

**架构 footgun（最高杠杆）：** theme.css 用 `@theme`（非 `@theme inline`），`--color-*: var(--*)` 桥接只在 `:root` 求值一次，被迫在 `[data-theme]` 整块重抄 ~55 行桥接，并自带"每加 token 三处同步、漏了浅色静默回退成深色"的 footgun。shadcn 官方 globals.css 用 `@theme inline`（[ui.shadcn.com/docs/theming](https://ui.shadcn.com/docs/theming)）—— `var(--*)` 内联到使用点、每作用域重解析，此 footgun 与整块重抄随之消失。`.dark` class 已在打（AppRoot/__root.tsx），迁移近乎免费。

## 决策

**按 shadcn 官方 theming 最佳实践 re-canonicalize，不背 ADR-0004 之后的漂移负担。** 六条：

1. **`@theme inline` 收编。** 用 `@theme inline` 替 `@theme`，删除 `[data-theme]` 整块手抄桥接（~55 行）及其三处同步 footgun。这是 shadcn 官方姿势，零历史负担、最高杠杆、最低风险。

2. **选择器翻官方 `:root=light` + `.dark`（supersede ADR-0004 #4）。** 暗色值移入 `.dark`、浅色值移入 `:root`；`@custom-variant dark` 收成官方一行 `(&:is(.dark *))`；`[data-theme]` CSS 选择器整套退役（JS 仍可留 `data-theme` 属性供读取，CSS 只认 `.dark`）。
   - 收益：`dark:` variant 干净对上 `.dark`、`npx shadcn add` 新组件零改直接继承主题——这才是 token 契约的意义。
   - dark-first 无 JS 闪白顾虑：已有 paint 前 `THEME_BOOTSTRAP`（`__root.tsx`）兜掉。
   - ADR-0004 #4 当年选 `:root`=dark 的理由（footgun 回退方向 + 交易应用默认暗）在 `@theme inline` 下失效——回退方向反转，"root=默认主题"该放 dark 又变得说得通；但官方 `dark:`/`add` 的贴合压过此点。

3. **格式：语义槽 oklch、交易色留 hex（收窄 ADR-0004 #3）。** oklch 是 shadcn 的**默认交付格式、非硬要求**（doc 明言 "you can use any color format"）。故：
   - shadcn 语义槽（background/foreground/card/popover/primary/secondary/muted/accent/destructive/border/input/ring/chart/sidebar）→ 全 oklch（贴合 shadcn 默认交付、`add` 观感齐、感知均匀便于派生 opacity 档）。
   - 交易扩展色 `--long`/`--short`（+`-wash`）→ **保 hex**：转 oklch 零 shadcn 收益、有比色风险，"交易员肌肉记忆认色"理由更硬。
   - 注释掉的死值删除。

4. **灰面高程收敛回 shadcn 语义集（canonical）。** 收撞值、角色归位、扩展档只留证明有缺口的：
   - `card`/`popover` 统一成一个"抬升面"值（shadcn dark 里 card≈popover）。
   - `muted` 与 popover 去撞，回归"克制内凹底 + muted-foreground 才是主力（次要文字）"。
   - `accent` 归位为**仅 hover 高亮/选中态**（~克制档），停止当分隔线/控件边。
   - `--surface-1`/`--surface-2` **两个扩展槽整个退役**，折进 shadcn 主轴（见决策 #5 改道表）。
   - `#404040` 强边默认降到标准 `border`；**仅** 變图证明某处太弱才补 `--divider-strong` 扩展（按需、不预设）。

5. **调用点改道表（配合决策 #4）：**
   | 现 | → 改道到 | 依据 |
   |---|---|---|
   | `border-accent`（控件描边） | `border-input` | shadcn 控件边 = input token |
   | `border-accent`（区块分隔 `border-t`） | `border-border` | 标准分隔线 |
   | 静态 `bg-accent`（选中态） | 保 `accent`（值归位克制档） | shadcn 选中项正当用法 |
   | `hover:bg-accent`(40) | 保 `accent` | shadcn hover 惯用法（ADR-0004 #6） |
   | `bg-surface-1`（面板面） | `card` | 抬升面板 = card 语义 |
   | `bg-surface-2`（浮层/菜单 hover） | `accent`(hover) / `popover`(框) | 交互高亮 = accent、浮层框 = popover |
   - 预期观感变化：surface-1(#101010)→card、surface-2(#242424)→accent 后这些面明度轻微上移，逐处 storybook 變图核对。

6. **扩展层清理。**
   - `--tooltip`/`--tooltip-foreground` → **保留**，但从"shadcn 基础"注释区**挪到扩展区并标注**"（shadcn 无此槽，反色 tooltip 约定；primary 是品牌青、青色 tooltip 太吵）"。web 4 + uikit 7 处真用。
   - `--muted-foreground-2` / `--scrim` / `--hair` / `--primary-dim` → **从 web theme.css 删除**（web+uikit 各 0 引用）。mobile 有自己的 `colors.ts`，**不 import web theme.css**，删除不破 mobile 运行时。
   - `--chart-cursor-fill` → 保留（1 用）。

## 考虑过但否决的方案

- **只去撞值、保 10 档灰面（不收敛角色）。** 否决：便宜但治标，"多档互渗"的乱根原样留着。
- **保 `:root`=dark（ADR-0004 #4）+ `.light` 覆盖。** 否决：`dark:` variant 语义拧巴、`npx shadcn add` 观感对不上、须维持 gnarly custom-variant；违"按官方最佳实践"。（"root=默认主题"自洽，但生态贴合压过。）
- **全 oklch 一刀切（含交易色）。** 否决：交易色转 oklch 零 shadcn 收益、有比色风险；"认色"理由更硬。非 shadcn 硬要求。
- **4 个 mobile-carry token 留作 mobile 同源参照（围栏标注）。** 否决：web CSS 背自己不用的 var 给 mobile 当人肉参照是错机制；真要跨壳同源应抽共享 token 源（另议 ADR，不塞本轮）。
- **保留 `@theme` + 手抄桥接。** 否决：footgun 是亲笔标注的坑，`@theme inline` 一招治掉，无理由留。

## 后果

- shadcn `dark:` variant + `npx shadcn add` 标准组件观感/主题继承完全对齐官方；`[data-theme]` 手抄块与三处同步 footgun 消失。
- **跨壳同源隐患遗留**：web theme.css 当 mobile 手抄 SoT 的安排是脆的，值得单独 ADR 抽共享 token 源——**不在本轮范围**。
- **blast radius**：theme.css 全量重写（1 地基 commit）+ ~40 处 accent/surface/border 调用点按族改道（4–6 commit）。有 storybook 變图 + typecheck(1100 基线) + agent-browser 双主题兜底。
- **验证重点**：`:root=light` 翻转后 paint 前 `THEME_BOOTSTRAP` 须确实先于首屏、无闪白；PositionTpslDialog 测试（唯一碰色值测试）。
- 删死 token + surface-1/2 退役属本任务范围，不受 CLAUDE「报告死代码不删」约束（同 ADR-0004 先例）。

## 执行

分阶段原子 commit，照 ADR-0004 验证过的打法：
1. **地基**：重写 theme.css（`@theme inline` + `:root=light`/`.dark` + 语义槽 oklch/交易色 hex + 去撞值单调阶梯 + 删死注释/4 死 token + surface-1/2 退役 + tooltip 挪扩展区 + custom-variant 收官方一行）。storybook 變图双主题。
2. **改道（按族）**：决策 #5 表逐族换类名，每族變图 + 原子 commit。
3. **验证**：build-storybook + typecheck + agent-browser 双主题扫关键页（交易/vault/popover/dropdown）+ PositionTpslDialog 测试。

---

## Addendum（2026-07-04）：浮层 elevation —— popover 脱离 card + 主题感知 `--shadow-overlay`

- 关联 grill：本次 grill-with-docs 会话（"uikit popover/select 背景与交易页无区分度"）
- 修订对象：本 ADR **决策 #4 灰面阶梯**里「`--popover == --card`」这一条（dark 档）。

### 背景

交易页面板（盘口/下单区）无自设背景、inherit `--background`（dark .10）。浮层（popover/select/dropdown…）用 `--popover`，而 ADR-0056 主体把 `--popover` 钉成 `== --card`（dark .19）。浮层落在 .10 面板上、自身 .19、L 差仅 .09，加上近乎隐形的阴影（popover 5% 黑 / dropdown `shadow-none` / select 无），暗色下「浮起感」缺失，读作糊在背景里。对照 Deposit 弹窗（`bg-card` 同 .19）反而清晰——差别不在 fill（两者同值），而在**弹窗有 `bg-black/50` 遮罩压暗背景 + `shadow-lg`**；非模态浮层不能盖全屏遮罩，故须靠**自身 fill 抬升 + 真阴影**补足 elevation。

### 决策

1. **`--popover`（dark）从 `== card .19` 改为独立抬升档 `.24`（现场眼校定值，起步 .22 偏弱）。** 浮层比 card 面板再亮，读出「浮在面板之上」。灰面阶梯更新为 `bg .10 < card .19 < muted .23 < popover .24 < border .26 < accent .27 < secondary .31`。
   - 与 `muted(.23)` 仅差 .01，但 popover 是浮层框、muted 是内凹输入底，二者几乎不同屏相邻，撞值可接受（沿用主体 ADR「去撞是防**相邻**混淆」的判据）。
   - **light 档不动**（`--popover` 保持 white `== card`）：浅底上白浮层本有图/底对比，硬抬会撞 white 上限。非对称有据。

2. **新增主题感知 `--shadow-overlay`**（`--overlay-shadow` raw → `@theme inline` 暴露成 `shadow-overlay` utility，沿用主体的 raw→`@theme inline` 桥接姿势）。light 克制（~0.14 黑）、dark 强（~0.6 黑 + 大 blur）——近黑面上阴影须高不透明度才可见，硬编码单值做不到 light/dark 自适应。

3. **浮层家族统一 elevation。** 9 个 `bg-popover` 浮层（popover/select/dropdown/context-menu/menubar/hover-card/command/calendar/navigation-menu）随 token 自动吃 fill 抬升；其中**浮层那一层**统一换 `shadow-overlay`，抹平原先 `none/xs/md/lg/5%` 的不一致。`command`（宿主 Dialog 供阴影）、`calendar`（date-picker 挂 PopoverContent 供阴影）不叠自身阴影，避免双重阴影。`toast`（sonner，`bg-card` fill 不动）阴影一并换 `shadow-overlay`，与家族对齐。

4. **浮层内分隔线：局部覆写 `--border`（配套决策 #1 的副作用）。** popover 抬到 `.24` 后紧贴 `--border(.26)`（仅差 .02），浮层**内部** `border-border`/`border-border/30`（半透明）分隔线糊没。新增主题感知 `--overlay-border`（light `.92` == 常规 border no-op；dark `.36`），浮层根用 Tailwind 任意属性 `[--border:var(--overlay-border)]` **局部覆写** `--border`——靠主体 ADR 的 `@theme inline` 特性（`border-border` 内联 `var(--border)`、每作用域重解析），内部所有 `border-border`/`-/30` 自动跟着变亮，**零逐行改**。
   - **不全局提 `--border`**：它在 bg(.10)/card(.19) 面板上到处用、.26 正好；全局提会加粗全 app 边框，且一提就撞 `accent(.27)`/`secondary(.31)` 破坏单调阶梯。局部覆写只作用浮层子树。
   - **落点**：先 `PopoverContent`（SymbolSelector 等富内容浮层的宿主，症状所在）。简单菜单（dropdown/select）无内部分隔线，不动，避免过度加粗外框。

### 考虑过但否决

- **只加阴影、不抬 fill。** 否决：阴影为主但 fill 同值时，浮层框与面板边界仍弱；抬一档 + 阴影双保险更稳（起步 .22，阴影扛主力）。
- **新开 `--overlay` 独立 token（不复用 `--popover`）。** 否决：`--popover` 本就是「浮层面」语义槽，复用一改 9 组件统一受益、不给收敛后的调色板再加名字。
- **light 对称抬 popover。** 否决：white 已到顶无法更亮，反向压灰通常更糟；light 无对比问题。

### 后果 / 验证

- blast radius：theme.css（+`--popover` 值、+`--overlay-shadow`/`--overlay-border` 两档、+`@theme inline` 映射）+ 9 组件 shadow 类名 + sonner + PopoverContent 局部 border 覆写。无逻辑改动，PositionTpslDialog 等测试不受影响。
- 验证：agent-browser dark 主题现验交易页 popover/select/dropdown/toast 抬升 + Deposit 弹窗对照 + SymbolSelector 内部分隔线复现（`--popover` 眼校定 `.24`、`--overlay-border` 眼校定 `.36`）。

---

## Addendum 2（2026-07-16）：chart 分类色 ramp 弃 shadcn 默认，按 sRGB 色域重推

- 状态：Accepted
- 修订对象：本 ADR **决策 #3 颜色格式**辖下的 `--chart-1..5` 五档分类色（light/dark 各一套）。主体 ADR 收编调色板时把这五档原样继承自 shadcn 默认，从未按「多条线要在深底上互相分得开」这个真实用途校过。

### 背景

`--chart-1..5` 全仓**唯一消费方**是 `apps/web/src/pages/prediction/outcomePalette.ts`（另一处是 uikit storybook 色卡页），供 prediction 概率图的多线配色 + 候选行色点 + 头条色块托三者同色。dark 档实测：

| token | 旧值 | 病 |
|---|---|---|
| `--chart-2` | `oklch(0.6309 0.1013 183.49)` | C 仅 0.10 → 浑浊发灰 |
| `--chart-3` | `oklch(0.3787 0.044 225.54)` | L 0.38，在 `#0e0e10` 底上近乎隐身 |

明度跨度 0.38~0.83 ⇒ 线有粗有淡；五档里只有两档真正可用，剩下的色相挤在绿-青一侧。用 ffmpeg 量 Polymarket 官方前端的线色作对照：蓝 `#2797ff` / 浅蓝 `#87bfff` / 黄 `#fdc503` / 橙 `#ff7f0e` / 红 `#f54a45`——**高饱和、明度全在 0.65 以上**。

### 决策

1. **五档色相钉死 250°/55°/90°/25°/150°（蓝/橙/黄/红/绿）。** index 0/1 = 2 腿事件（绝对多数）看到的那对，定为「蓝 + 橙」以贴官方观感。**不追求色相等距**——官方本身也不等距（4 线里两个蓝），可辨性来自饱和度与明度，不是色相规整。
2. **彩度上限 C = 0.17。** 再高绿会冲到 `#35f87c` 荧光。
3. **明度取「能容纳该 C 且离 0.72 最近」的档**，因此 L 参差不齐（dark 0.68~0.8575）。

### 关键坑：sRGB 色域不是圆柱

「L/C 全档钉死」在 sRGB 里做不到。`oklch(0.72 0.16 90)`（黄）的蓝通道解出 **-0.288**，被浏览器 clip 成浑浊芥末 `#cb9e00`；light 档的橙/黄/绿三档同样出域。**高彩度的黄只存在于高明度区**（H90 要拿到 C=0.17 必须 L≈0.8575），绿的只存在于中明度区。

这反过来解释了**官方为何不是等明度**（`#2797ff` L≈0.65 vs `#fdc503` L≈0.83）：那不是随手调的，是黄在 sRGB 里只能待在那儿。按上述规则独立推出的 dark ramp 与官方实测几乎重合（蓝 `#319cfc` vs `#2797ff`、黄 `#fbca1f` vs `#fdc503`、橙 `#f3821d` vs `#ff7f0e`），是同一组色域约束逼出的同一处解。

⚠️ **后续任何人别「顺手把明度拉平」**——那正是旧 shadcn 默认档灰掉的原因。改档前先验 oklch→sRGB 是否出域。

### 考虑过但否决

- **prediction 自建 `--prediction-outcome-*` 私有池、uikit ramp 不动。** 否决：`--chart-*` 本就是「分类色」语义槽、语义没错只是值烂；全仓唯一消费方就是 prediction，blast radius ≈ 0。为不存在的第二消费方付抽象税 = YAGNI。
- **直接吸官方 5 个 hex 落 token。** 否决：官方 L/C 是照他们的底调的，我们底是 `#0e0e10`，等价性无实测依据；且违反「按我们的底归一化」。
- **C 降到 0.147 换 L 全档钉 0.72。** 否决：明度是齐了，黄变芥末、整体发灰 = 把现在的病换个色相重犯。
- **扩到 8 档消灭 mod 5 撞色。** 否决，但**理由与决策时所述不同，见下「已知遗留」**——扩档救不了。
- **gamut 校验脚本进仓 + CI 探针。** 否决：给一张 5 行常量表建常设护栏，而 token 改动频率约等于零。改用本 Addendum + theme.css 注释留痕。
- **单线（binary）也进池。** 否决：`chartTheme.singleSeriesColor` 保持 `--long`/`--short`——单线承载的是涨跌语义、与头部大字同源，换成分类蓝会丢信息。

### 后果 / 验证

- blast radius：`theme.css` 十个值 + 注释。无逻辑改动、无 API 变更。
- **可见观感翻转**：2 腿事件主线由绿变蓝（截图对照 Spain 绿线 → 蓝线），候选行色点 / 头条色块托同源跟翻。
- 验证：agent-browser 起 prediction 详情页（2 腿 + 4 腿各一，dark/light 各一遍）截图后**用 ffmpeg 量线的真实像素 hex**，确认落在预期值上、未被 sRGB clip（肉眼看不出 clip，这是本轮教训）。实测 dark 蓝 `#309cfc` / 红 `#fc726c` / 绿 `#3fc168`，light 蓝 `#1f7dcf` / 红 `#c34f4b` / 绿 `#1b9247`，全部命中、无 clip。

### 已知遗留：mod 5 撞色是常态，不是边缘情况（先于本 Addendum 存在，本 Addendum 不修）

验证时实测：Golden Boot 事件（80 条存活腿）的图上 **Messi 与 Kane 同为蓝**。换配色前同一处是「同为绿」——撞色程度未变好也未变坏，**与本 Addendum 无因果**。

`outcomePalette.ts` 原注释称「撞色需 ≥6 腿且入选者恰好同余，是极小概率」，**该判断是错的**：它把「腿」读作图上显示的 top4，而 `paletteIndex` 绑的是**全部存活腿的原始位次**（此事件 80 条）。top4 里出现两腿 `paletteIndex` 同余因而几乎必然。本 Addendum 决策时曾据该注释判定「撞色极小概率、无需扩档」，事后验证证伪。

**扩到 8 档也救不了**：只要「色绑原始位次 + 只显 top4」，撞色就是常态。真修需改分配规则本身（如对入选显示的那批腿在保序前提下分配互异色），那会动 `paletteIndex` 语义，超出本 Addendum 的配色范围 → 另开一票。
