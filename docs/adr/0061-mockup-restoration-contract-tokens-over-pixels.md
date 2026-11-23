---
status: accepted
date: 2026-07-09
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0061: mockup 还原契约 —— 两轴分治、token/组件优先于像素、扩展非写死

- 状态：Accepted
- 日期：2026-07-09
- 决策者：founder / perpetuals UI
- 关联 grill：本次 grill-with-docs 会话（"还原 mockup 时，agent 会优先 uikit+theme.css 还是无脑 100% 还原？"）
- 关联：
  - [ADR-0004](./0004-defork-uikit-onto-shadcn-token-contract.md)（de-fork 到 shadcn token 契约）—— 本 ADR 是其在「壳侧还原 mockup」场景的执行契约；ADR-0004 定「theme.css = shadcn 语义集 + 命名空间扩展集」，本 ADR 定「还原 mockup 时如何不把它打散」。
  - [ADR-0056](./0056-recanonicalize-color-system-theme-inline-elevation-collapse.md)（颜色系统 re-canonicalize）—— token 权威源。
  - [ADR-0035](./0035-mobile-ui-bespoke-primitives-on-nativewind-no-component-kit.md)（mobile 自建原语）—— 已确立「命名以 web `theme.css` 为 source of truth、mockup 仅作视觉参考」，本 ADR 把该原则**显式提升到 web 壳**并补执行/发现/强制三层。
  - [ADR-0020](./0020-react-doctor-as-agent-guardrail.md)（react-doctor 作 agent 护栏）—— 「lint 拦不住的反模式需机器化探针」的先例，本 ADR 的 §决策4 同构复用。
  - [`docs/design-system/token-migration-map.md`](../design-system/token-migration-map.md) §3（命名空间扩展集）—— 「shadcn 无槽 → 命名空间化一等扩展」的既有先例，是本 ADR「扩展非写死」的落点。

## 背景

`docs/design-system/mockups/Hyperliquid-builder-App/` 是设计快照，其表达 idiom 与本仓库生产代码**完全不同**：standalone React、inline `style={{…}}`、一个 `T.*` JS token 对象（`T.panelHi/T.pop/T.accentInk/T.grid`）、写死的 `rgba(0,0,0,0.5)` 阴影、定死 px、`SANS_F/MONO_F` 字体族。它**不消费** `theme.css` 的 CSS var，也不用 Tailwind 语义类，也不用 `@sigla/uikit`/`@sigla/widgets` 组件。

问题：当 agent 接到「还原某 mockup」任务时，会「优先 uikit+theme.css」还是「无脑 100% 照搬 mockup」？

**勘察结论：护栏只盖了一半。**

- **盖住的一半（硬闸）**：`apps/web/AGENTS.md` 有 lint 强制——禁手写 uikit 已覆盖的原生原语（`table/button/input/select/dialog/textarea`，baseline 冻结）。原子件这层会被逼回 uikit。
- **漏的一半（全靠自觉）**：`theme.css`/组件 = source of truth、mockup 仅作视觉参考，这句话此前**只写在 mobile 侧 ADR-0035 和 ADR-0004**，`apps/web/AGENTS.md` 里没有一条明说还原 web mockup 时要把 `T.*`/hex 映射到语义 Tailwind 类、不照搬 inline style / 写死阴影 / 定死 px。复合件（Segmented/Popover/表单 Field）即使 uikit/widgets 已覆盖，lint 也拦不住 agent 照 mockup 重新手搓。

**真实失效模式**：agent 老实把 inline style 端过来、`rgba` 阴影和 px 写死、就近挑 hex 而非语义 token、复合件重造——**同时原子件还「合规」用了 uikit，能通过现有 lint**。这正是「无脑还原」的实际长相。

## 决策

**mockup 是「视觉意图参考」，不是「像素真相源」。theme.css 语义 token + uikit/widgets 组件永远赢。** 四条：

### 1. 冲突谁赢：token/组件优先

还原时先问「这个视觉在 uikit/widgets 有没有对应件、在 theme.css 有没有对应语义槽/扩展 token」——**有就用**：mockup 的 `T.panelHi` → `bg-card`/`bg-muted`、写死阴影 → `shadow-overlay`、定死 px → 组件默认间距。**只有 uikit/theme.css 确实没有对应物的**，才逐像素照搬 mockup。

### 2. 两轴分治（别让「100% 还原」把两种东西搅在一起）

- **轴一 · 视觉结构 / 布局 / 信息层级 / 间距节奏 / 交互形态**（哪些块、怎么排、谁大谁小、tab 还是下拉、点了弹什么）= **设计意图本体 → 高保真还原 mockup**。不得借「token 优先」之名把布局改走样、把 tab 擅自改成下拉。
  - 例外咬合 §1：当 uikit/widgets 已有承担「同一交互意图」的既有件时，**用既有件优先于照 mockup 手搓**，哪怕外观略异（mockup 画的 bespoke segmented，uikit `Tabs` 略不同也用 `Tabs`）。要的是**交互意图保真**，不是像素保真。
- **轴二 · 色彩 / 表面分级 / 阴影 / 边框 / 字体族 / 具体 px / 圆角** = **表达 idiom → 让位 token/组件体系**，按 §1 翻译成语义类。允许并**预期**与 mockup 有肉眼可辨的色差/间距差（语义槽 oklch 值、组件默认 padding 不会跟 mockup 写死 px 逐点相等）。
- **推论 · 验收禁 pixel-diff 对 mockup**：轴二本就该偏离 mockup，像素级 screenshot-diff 会把「按规则做的 token 替换」误报成 bug。验收 = 「轴一结构对齐 + 轴二用了 token 体系」的人工/agent-browser 肉眼过。

### 3. 「确实没对应物」逃生口：举证后扩展，禁就地写死

- **举证责任**：判定「没有对应物」前，**必须先 `ls packages/uikit/src/ui/` + 扫 `theme.css` 语义槽和 `token-migration-map.md §3` 命名空间扩展集**，确认确实缺，不能凭印象跳过。
- **走逃生口后 = 扩展 source of truth，禁在壳里就地写死**：缺的是**命名 token** → 进 `theme.css`（按 §3 命名空间化一等扩展先例，如 `--surface-1/--warning/--divider-strong`）；缺的是**复合件** → 进 uikit/widgets；然后壳里消费。
- **务实档（非严格档）**：只有**跨页复用 ≥2 处**或**明显是缺失的 token 层级/复合件**才进公共层。**真·一次性**的独特视觉（某 modal 的特例阴影）允许就地写死，但**必须留注释标注为特例**（即 §4 探针的 `eslint-disable` 逃生口），可被后续巡检收编。避免为单次使用往公共层灌一次性噪音（YAGNI）。

### 4. 三层落地：决策留痕 + 发现入口 + 机器化探针

政策核心（色彩/idiom 保真）天生在 lint 盲区，纯散文规则一定衰减。同 ADR-0020 把「lint 拦不住的 React 反模式」机器化成 react-doctor 的先例，本契约也需机器闸兜底：

1. **决策留痕（权威源）**= 本 ADR。
2. **操作手册**= `coding-standards` skill `references/uikit-composition.md` 加一节「从 mockup 还原时」，记可执行清单（先 ls+扫槽 → 轴一照 mockup、轴二翻译语义类 → 缺件走 §3 扩展）。**agent 写代码前必读的是这节**，它 cite 本 ADR。
3. **发现入口**= `apps/web/AGENTS.md` 任务路由表加一行「还原/移植 mockup 设计稿 → 读 `uikit-composition.md`『从 mockup 还原时』节」，指向操作手册（最短到可执行指导）。
4. **机器化探针**= `eslint no-restricted-syntax`，`warn` 级 + baseline 冻结存量、新增阻断。scope = `apps/web/src/**` + `packages/widgets/src/**`（11c 块，与「禁手写原生原语」同块）**+ `packages/uikit/src/**`（11d 独立块**——uikit 定义原语本体，不套 raw-tag 规则，故单列）。**三条 selector 覆盖三个颜色泄漏向量**：
   - **(i) className Tailwind arbitrary value（主向量）**：`bg-[#hex]`/`shadow-[…rgba…]`/`text-[hsl…]` 等「色属性前缀 + 括号内含颜色字面量」即告警。**这是本仓库真正的泄漏向量**——房规是 Tailwind，mockup 硬编码色/阴影泄漏时以 arbitrary value 溜进 className（见下「验证」）。非色 arbitrary（`w-[500px]`/`calc(…)`）、语义 utility（`shadow-overlay`/`bg-card`）、`hsl(var(--token))` 包裹（`(?!\s*var)` 排掉）天然放行。
   - **(ii) className Tailwind 内置调色板色阶**：`text-emerald-500`/`bg-blue-500`/`ring-red-500` 等——Tailwind 裸色阶**不是**语义 token，绕过设计系统。尤其买卖色必走 `text-long`/`text-short`、错误态走 `ring-destructive`。合法例外（收藏星金黄无 token）eslint-disable。
   - **(iii) inline `style={{…}}` 直接颜色字面量**：`#hex`/`rgb(a)`/`hsl(a)`（大小写不敏感）即告警；`(?<!\()` 排 `url(#id)` 误报、`(?!\s*var)` 排 `hsl(var())`。这是次要向量（房规不用 inline style）。
   - **这是「高频 80% 场景」的机器闸，不是完备色闸**（syntactic lint 对语义属性的固有上限）。**刻意不追**以下残留 → 交 §2 人工验收 + review：① **命名色**（`crimson`/`white`，CSS 148 个命名色列不全且噪音大）；② **经 `T.*` 对象间接的 hex**（`const T={x:"#0e0e10"}` + `style={{c:T.x}}`——值是 MemberExpression、hex 藏在对象声明里；要机器抓须拦「apps/web 里任意 hex 字面量」，会误伤图表/theme 配色常量、把零误报彻底打碎，得不偿失）；③ **px/尺寸**（动态计算宽高/transform 合法用途太多）；④ **模板串/变量拼接**（动态色值放行，避免误报）。探针只保证抓住最高频的「直接内联 hex/rgb 照搬」，其余靠 §2「结构对齐 + 走了 token」的肉眼验收兜。
   - **逃生口**= `// eslint-disable-next-line no-restricted-syntax -- 特例:<理由>`，即 §3 务实档「标注特例」的机制本体。探针只能抓「照搬 inline」这个最高频失效模式，不能证明「token 用对了」——那仍靠 §2 验收把关。

## 验证（2026-07-09，`reverse-modal.jsx`）

拿设计稿 `pc/reverse-modal.jsx` 的**已 shipped 还原** `apps/web/src/pages/trade/positions/ReverseDialog.tsx`（写在本 ADR 之前）逐轴核对，结论有三：

1. **契约方向被强确认**：`ReverseDialog` 是教科书级合规——`Dialog`/`Button`/`Checkbox` 全 uikit、`bg-accent`/`text-long`/`bg-primary` 全语义 token、0 inline style、mockup 的 `rgba` backdrop/blur/阴影全让位给 uikit Dialog 默认。**且不是 n=1**：10 个 positions 弹窗全部 0 inline style。→「优先 uikit+theme.css」是仓库既有深层习惯，本 ADR 是编码化，不是从零扭转。
2. **暴露探针瞄错向量（已修）**：真实颜色泄漏不在 inline style，在 **className 的 Tailwind arbitrary value**——全库 7 处 `shadow-[…rgba…]`（mockup 硬阴影原样端来、且单层不主题感知），我原探针只扫 inline style 全部漏抓。→ 补 selector (i) 覆盖主向量（本 ADR §决策4）。
3. **暴露轴一欠保真（无机器闸）**：`ReverseDialog` 仓卡对比 mockup 砍了 Coin 头像/"Perpetual" 副标/"Size" 标签——真实偏离是**「欠还原结构」而非「无脑照搬」**（与最初担心相反）。轴一无法机器判定，靠 §2 人工验收 + review 兜。

**顺带修复**：7 处硬阴影收编为 token——新增 `shadow-modal`（弹窗档，主题感知）+ 3 处 popover 阴影归位既有 `shadow-overlay`。这既是契约 §3「扩展非写死」的标准动作，也顺手修掉了硬阴影 light 模式不变浅的 bug。**并顺手消掉命名 footgun**：阴影 raw 值原名 `--overlay-shadow`/`--modal-shadow` 与 Tailwind 桥接 `--shadow-overlay`/`--shadow-modal` 近似倒装、易看花，raw 统一改名 `--elevation-overlay`/`--elevation-modal`（设计抬升档 = 数据，`--shadow-*` = utility 句柄，零外溢 rename）。

**二次拓宽审计（"还有别的组件直接用色值吗"）**：全库审「非设计系统颜色」发现**第三个向量 = Tailwind 内置调色板**（`text-emerald-500` 这种，两条原探针都不抓），分三档处置：
- **Tier 1（真违规，已修）**：买卖色 `emerald/rose`→`text-long`/`text-short`（`RecentTradesView`/`RecentTradesList`/`TypeSelector`）；错误环 `ring-red-500`→`ring-destructive`（`NumberField`）；`uikit/ui/tooltip.tsx` 硬阴影 `shadow-[…rgba…]`→`shadow-overlay`；拖拽条 `bg-gray-400`→`bg-muted-foreground`（`TradeLayout`）。
- **Tier 2（边界，eslint-disable 豁免）**：收藏星金黄 `text-yellow-500`（无对应语义 token，通用惯例）。
- **Tier 3（合法例外，不动）**：TradingView 配置/overlay 的 hex（`widgetOptions.ts`/`tradeMarks.ts`——第三方 iframe/canvas 吃不了 CSS var，必须传具体 hex，契约认可的外部系统边界）；logo 品牌美术色阶。

补第三条 palette selector + scope 拓到 `uikit/src`（11d 块）。uikit 入 scope 后又暴露 `sidebar.tsx` 一处 `hsl(var(--sidebar-border))`——但那是 **token 包裹非写死**，属探针误报 → arbitrary/inline 两条 selector 加 `(?!\s*var)` 修精度。三 scope 三探针最终 baseline=0。

## 后果

- **正面**：还原 mockup 有了明确契约，agent 不再在「优先体系」和「像素照搬」之间随机；token 体系不被单页还原重新打散；最高频失效模式（inline 照搬）有机器闸；发现入口保证 agent 撞得见规则（避免 dead infra）。
- **成本**：还原一个 mockup 页可能顺带扩展 `theme.css`/uikit（§3 务实档已收窄到复用≥2或缺失层级，把成本压到最小）；本次已把 7 处存量硬阴影收编为 token，两条色探针 baseline=0（无存量冻结）。
- **不豁免**：金融算术、HL 文档、React 硬规则等既有硬规则对还原代码照旧生效。

## 备选（未选）

- **无脑 100% 还原 mockup**（含 inline style/写死 hex/复合件重造）—— 否。制造漂移源、打散已收敛的 token 体系、复合件与 uikit 双轨。
- **逃生口就地写死**（不扩展 source of truth）—— 否。见 §3，违背单一真相源。
- **纯散文规则、不做探针**（只落 ADR + 操作手册 + 发现入口）—— 否。见 §决策4，lint 盲区的规则无机器闸必衰减。
- **验收用 pixel-diff 对 mockup** —— 否。见 §2 推论，会把合规的 token 替换误报成 bug。
