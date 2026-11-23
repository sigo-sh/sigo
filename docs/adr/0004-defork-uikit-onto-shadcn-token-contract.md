---
status: accepted
date: 2026-05-31
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# ADR-0004: uikit 组件 de-fork 回 shadcn 语义 token 契约,旧词汇表降为扩展层

- 状态：Accepted
- 日期：2026-05-31
- 决策者：founder / perpetuals UI
- 关联 grill：本次 grill-with-docs 会话（"design system 是否该完全迁移到 shadcn"）
- 关联：[ADR-0003](./0003-rebuild-create-order-panel-on-clean-hl-seam.md)（UI 仍是旧实现废墟、正在重建——本 ADR 是其 design-system 层的对应清理）

## 背景

诉求是"追求完美,design system 能不能完全和 shadcn ui 一样"。勘察发现前提需纠正——**项目已经在 shadcn 上**：`packages/uikit` 是标准 shadcn 安装（`components.json`：style `new-york`、baseColor `neutral`、cssVariables、lucide），60+ 组件全是 shadcn 原件;app 内 188/189 处 UI import 走 `@sigla-fe/uikit`,旧 `@sigla/ui` 仅剩 1 处 `LocaleProvider`。

真正的分歧不是"要不要迁移",而是**组件被 fork 离了 shadcn 的 token 契约**：

- shadcn 语义 token（`--primary/--secondary/--muted/--accent/--destructive`）**一个都没定义**（grep 零命中）。
- 组件用 arbitrary-value 工具类指向一套**平行的旧遗留 token 词汇表**。例：`button.tsx` 的 default variant 是 `bg-[var(--fill-btn-primary)]`,而非 shadcn 的 `bg-primary`。
- token 实际有两套：**Layer A** = shadcn 标准集（~30 个,还混着 hex/HSL,部分 dark 值误用 shadcn light 默认）;**Layer B** = 旧 token 集（`--text-*`(18) / `--fill-*`(19) / `--line-*` / `--theme-*` / `--functional-*` / palette / 历史兼容,组件实际吃这套）。
- 后果：`npx shadcn add` 进来的新组件吃 `bg-primary`,和存量 forked 组件观感割裂;光做 hex→oklch "格式纯化"对这层分歧一寸不缩。

用量勘察印证 UI 是废墟、现在动最便宜：`--long`/`--short` 各 73/74 次（交易 UI 主力）,`--text-primary` 32,`--fill-page-secondary/-tertiary` 24/22;但 `--fill-page-primary`/`--functional-blue-1`/`--trade-input-bg` 等**0 引用**(theme1/2/3 交易主题在重写里是死的)。Button 调用点全 app 仅二十几个,`variant="primary"`(绿) 零使用。uikit 有 47 个 Storybook story,近 1:1 覆盖。

## 决策

**把 uikit 组件 de-fork 回 shadcn 语义 token 契约,旧词汇表降为受控扩展层,趁 UI 仍是废墟一次性做完。**

1. **`--primary` = 品牌绿。**（⚠️ 经 button 试点修订,见下「试点修订」——原决策为"近白",被证伪。）`--primary` = 旧品牌绿 `#22fd73`，规范化为可主题 `:root` token（`oklch(0.8701 0.24 148.86)`）+ `@theme` 桥接 `var(--primary)`；`--primary-foreground` = `#121212`（深字,品牌绿上正确对比）。Button 的 `default`（白底中性）variant **维持白色**、不翻成绿（20 处裸 `<Button>` 零回归）,品牌绿留给显式 `variant="primary"`。
2. **映射优先 · 清死 · 留活扩展。**
   - 能干净对上 shadcn 槽的活 token 改吃语义槽：`--text-primary→--foreground`、`--fill-btn-secondary→--secondary` 等。
   - shadcn 没有的活扩展（`--long`/`--short` 为首,以及第 2 档文字/表面色）留作**命名空间扩展层**,经 `@theme` 注册成一等 utility（`text-long`/`bg-short`/`bg-surface-2`）,取代 `bg-[var(--…)]` arbitrary value。
   - 0 引用死 token + `历史 palette 兼容` 块**直接删,不迁**（符合"不留技术债"）。
3. **oklch 顺带。** 落地语义槽与扩展槽时统一用 oklch,消除现有 hex/HSL/`hsl()` 三格式混用。
4. **主题机制保留。** `stores/theme.ts` 已同时打 `.dark` class 与 `data-theme`,shadcn `.dark` 约定已桥好;8 套涨跌色（`.theme-*` 含红涨绿跌翻转/色盲）+ `trade-light` 作正交扩展轴保留。`:root` 持 dark 值（交易应用合理,不翻成 shadcn 的 `:root`=light）。
5. **执行：地基先行。** ①加法式定义全量 shadcn 语义 token + 扩展层 + `@theme` utility + 清死;②组件按族 de-fork,每个对其 Storybook story 變图核验,高流量优先（button/input/交易件）;③每族原子 commit。
6. **交互态口径：激进对齐 shadcn 惯用法。** hover/focus/disabled 一律改 shadcn 惯用法,不保留旧逐 variant 的 bespoke 交互类:
   - 实心变体 hover = 透明度（`hover:bg-primary/90`、`hover:bg-secondary/80`）
   - 描边/幽灵 hover = `hover:bg-accent hover:text-accent-foreground`
   - link = `underline-offset-4 hover:underline`
   - focus 统一 base：`focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]`（焦点环色由旧绿/白改为 shadcn 中性 `--ring`）
   - disabled 统一 base：`disabled:opacity-50`（取代逐 variant 的 `--fill-btn-disabled`/`--text-disabled`）
   - 例外：subtle 暗底变体（destructive 暗红、ghost 透明）透明度 hover 反馈方向不对,保留显式 hover token;destructive 的 subtle-vs-solid base-style 另行决定。

## 考虑过但否决的方案

- **只做格式纯化（hex→oklch）。** 否决：组件仍 `bg-[var(--theme-normal)]`,与 shadcn 结构差距一寸没缩,`npx shadcn add` 仍不可用,只是更整齐的技术债。
- **剥成纯原版 shadcn（删 long/short/trade-*）。** 否决：永续 DEX 没了涨跌色语义就做不了交易 UI;`--long`/`--short` 73/74 次使用是系统主力。
- **品牌绿当 `--primary`。** 否决：偏离 shadcn dark 原生观感,且会翻现有白色 default 按钮;品牌绿作 `--brand` 扩展更干净,也让 `npx shadcn add` 出来的组件与 shadcn 文档观感一致。
- **薄 shadcn / 厚扩展（只映射 1:1 铁对应）。** 否决：组件大部分仍吃扩展 token,离"像 shadcn"还远。
- **强塞 + 砍多余档（2 档次级文字压成 1 档）。** 否决：密集交易 UI 会丢可读性层级。
- **绞杀式顺手转 / 只做 token 层延后组件。** 否决：留长期混合态（一部分 `bg-primary`、一部分 `bg-[var(--fill-*)]`）,永远到不了"完全一样",且 UI 正基于这些组件重建,拖一天就多钉一批调用点。

## 后果

- shadcn 语义契约一旦补齐,`npx shadcn add` 的**标准**组件可直接落地、自动继承主题;交易专属件（`buy-sell-button`/`side-badge` 等不在 registry）仍需手维护。
- 60+ 组件定义需逐族改写 token 引用;variant/size 分类法本身仍是旧超集（7 variant / 8 size vs 上游 6/4）,故"与上游一致"止于 **token 契约兼容**,组件 API 仍是超集——`npx shadcn add` 的观感一致靠 token,不靠 variant 同名。
- 扩展层须有清晰命名空间,避免未来 shadcn 升级与旧扩展撞名。
- 删 0 引用死 token + 历史兼容块属本任务范围,不受 CLAUDE「报告死代码不删」约束。
- 本 ADR 决策为 design-system 实现层,**不**进 CONTEXT.md（其为 HL 领域 glossary,devoid of 实现细节）。

## 执行结果（已完成）

迁移按 [`docs/design-system/token-migration-map.md`](../design-system/token-migration-map.md) 逐步落地，全程 build-storybook + typecheck 兜底。提交序列：

| commit | 内容 |
|---|---|
| `9cc1e3e` | Button 试点（流水线双重验证） |
| `421c25d` | 地基 A：修 dark `--border`/`--input` 近白 bug + destructive/accent 可主题 oklch |
| `83629fb` | 旧→shadcn 迁移映射表 |
| `61b0901` / `33951be` / `d19a83f` / `99aff2e` | 逐族 de-fork uikit：表单 / 表面 / 控件表格 / 菜单 |
| `7a5d4d4` | 命名空间扩展状态色（success/warning/info）+ badge/sonner |
| `63dab54` | app 全量扫荡（~190 文件，工具类 733→0） |
| `0058507` | 收尾 de-fork：button 彻底化 + arbitrary `[var()]` form + global.css |
| `88e0582` | 清死：删除旧 token 词汇表（theme.css 797→273 行，删 524 行） |
| `43825f4` | base/chart/sidebar token 全量 oklch 化 |

**终态结构（theme.css 273 行，原 869）**：
- **shadcn 语义集**（全 oklch）：background/foreground/card/popover/primary/secondary/muted/accent/destructive/border/input/ring/tooltip/chart/sidebar(+foreground 变体)
- **命名空间扩展集**：`--long`/`--short`(+-wash，交易涨跌)、`--success`/`--warning`/`--info`(状态)、`--surface-1`/`--surface-2`(card 外高程)
- 旧 `--text-*/--fill-*/--line-*/--theme-*/--functional-*/--special-*/palette/业务UI/历史兼容` 整套**已删除**

**两处决策在执行中被试点证伪并修订**：
1. `--primary` 由"近白"改为**品牌绿**（决策 #1 已更新）——工具类层 + 6 个 stock shadcn 组件早把 primary 当绿用，翻白反而回归更多。
2. 中性控件（checkbox/switch/radio/slider）激活态采 shadcn 惯用 `bg-primary` 品牌绿（非旧白）；tabs/pagination 等指示器保持中性 foreground（见 map §4b）。

**验证**：全仓真实消费层旧 token 引用 = 0；uikit build-storybook 通过、保留工具类全部生成；两次全量 typecheck 1100 基线无新增。`npx shadcn add` 标准组件现可直接落地继承品牌主题。

## 后续修订

**2026-06-20 — 移除 `trade-light` 主题轴（修订决策 #4）。** 决策 #4 把 `trade-light` 列为「保留的正交扩展轴」，但勘察确认它**从未接线**：全仓 `setTheme` 唯一调用点 `ThemeSwitch` 只在 `dark ↔ light` 翻转，无任何 UI / deeplink / 设置项能选中它，是早期预留但搁置的死轴。本次将其完整移除——`Theme`/`TradingViewTheme` 联合类型、`theme.css` 的 `[data-theme="trade-light"]` 调色板块、TradingView `PALETTES` 条目、Storybook 切换器选项、相关测试用例均删除；收窄后退化为恒等的 `themeToTvTheme` 一并删除。本 ADR 其余决策不受影响（双主题 dark/light + 8 套涨跌色轴仍按原决策保留）。设计快照 `docs/design-system/mockups/` 作冻结参照保持原样。
