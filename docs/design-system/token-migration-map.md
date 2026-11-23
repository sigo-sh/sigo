# 旧 Token → shadcn 迁移映射表

> 迁移钥匙。配合 [ADR-0004](../adr/0004-defork-uikit-onto-shadcn-token-contract.md)。
> 终态：theme.css 只剩 **shadcn 语义集** + **命名空间扩展集**，旧 `--text-*/--fill-*/--line-*/--theme-*/--functional-*/palette/历史兼容` 整套删除。
> 原则：能对上 shadcn 槽的改吃语义槽；shadcn 没有的（交易涨跌色、多档表面/文字、品牌态色）留**命名空间扩展**；0 引用死 token 直接删。

## 1. shadcn 语义槽（dark 终值，oklch）

| 槽 | 值 | 来源 |
|---|---|---|
| `--background` | #020202 | 不变 |
| `--foreground` | #ffffff | 不变（吸收 text-primary #f9f9f9） |
| `--card` / `--card-foreground` | #181818 / #fff | 不变（== fill-page-secondary） |
| `--popover` / `--popover-foreground` | #292929 / … | 不变 |
| `--primary` / `--primary-foreground` | #22fd73 / #121212 | ✅ 已做（品牌绿） |
| `--secondary` / `--secondary-foreground` | #303030 / #f9f9f9 | ✅ 已做（== fill-btn-secondary） |
| `--muted` / `--muted-foreground` | #181818 / #808080 | == fill-page-secondary / text-tertiary |
| `--accent` / `--accent-foreground` | #404040 / #fff | ✅ 已做（== line-divider-secondary） |
| `--destructive` / `--destructive-foreground` | #f7647e / #15151a | ✅ 已做 |
| `--border` / `--input` | #242424 | ✅ 已修（== line-divider-tertiary / appborder） |
| `--ring` | （待 oklch pass） | 地基 B |

## 2. 旧 token → shadcn 槽（清晰对上的，迁移时换工具类）

| 旧工具类 | → shadcn 工具类 | 依据（色等价/语义） |
|---|---|---|
| `text-text-primary` (#f9f9f9) | `text-foreground` | ≈#fff，正文主色 |
| `text-text-tertiary` (#808080) | `text-muted-foreground` | 已是 muted-foreground 来源 |
| `bg-fill-page-secondary` (#181818) | `bg-card`（表面）/ `bg-muted`（弱底） | 同值 #181818 |
| `bg-fill-btn-secondary` (#303030) | `bg-secondary` | 同值 |
| `border-line-divider-tertiary` (#242424) | `border-border` | 同值，标准分隔线 |
| `border-line-divider-secondary` (#404040) | `border-accent` / `bg-accent` | 同值 #404040 |
| `text-theme-normal` / `bg-theme-normal` (#22fd73) | `text-primary` / `bg-primary` | 品牌绿 |
| `text-text-on-btn` / `text-text-black-static` (#121212) | `text-primary-foreground` | 绿/白底深字 |
| `text-text-on-sec-btn` (#f9f9f9) | `text-secondary-foreground` | 同值 |

## 3. 命名空间扩展集（shadcn 无槽，保留为一等扩展）

> 终态扩展层就这些，命名空间化、`@theme` 注册一等 utility。

| 扩展类目 | token | 说明 |
|---|---|---|
| **交易涨跌色** | `--long` / `--short`（+ `-wash`） | DEX 灵魂，73/74 次。保留 8 套色彩主题轴 + 红涨绿跌翻转 |
| **品牌态色** | `--brand-hover`(=theme-hover) / `--brand-disabled`(=theme-disable) / `--brand-subtle`(=theme-normal-20) | primary 的 hover/disabled/弱色态（shadcn 用 /opacity，但旧态色非线性，保留） |
| **表面分级** | `--surface-1`(=fill-page-primary #101010) / `--surface-2`(=fill-page-tertiary #242424) | card 之外的 2 档高程（shadcn 只有 card/popover/muted） |
| **文字分级** | `--fg-secondary`(=text-secondary #929292) / `--fg-disabled`(=text-disabled #505050) | foreground/muted-foreground 之外的 2 档（orderbook #c8c8c8 同理） |
| **输入井** | `--input-well` / `--input-well-edge` / `--input-well-edge-focus` | 原计划的 `--input-bg` 落地形态。shadcn `--input` 只是边框色且已按 ADR-0118 定死 `white/15%`，底色无槽；稿（`mockups/Web.html`）的井是「底 + 常驻边 + **中性**聚焦边」三件套，逐个与 `--secondary`/`--input`/`--ring` 差一档，故整组独立。edge 两槽用 `color-mix` 跟 `--foreground` 走，light/dark 各自成立 |
| **功能色** | `--warning`(orange #ff8f34) / `--info`(blue #1765ff) / `--success`(green-1 #27b368) | 非交易语义提示色（destructive 已进 shadcn 槽） |
| **强分隔** | `--divider-strong`(=line-divider-primary #808080) | 比 border 更强的分隔（少量场景） |

## 4. 清死（0 引用，迁移时直接删，不映射）

- `--fill-page-primary` 旁路重复、`--functional-blue-1`、`--trade-input-bg`、theme1/2/3 交易主题、`--fill-input-secondary/tertiary`、`--special-*` 半数、`--*-100/200/300` 调色阶梯、`--Archive-*`、`--Global-Highlight-Green`、`--color-error/success/warning`（与 functional 重复）
- **历史兼容块**整段（`--border-subtle/--bg-primary/--bg-tertiary/--foreground-secondary/...` 等显式标注「历史 palette 兼容」的）
- `--brand`(#1faf61)/`--brand-dark`/`--appbrand`/`--appwhite`/`--appborder` 等 palette 别名（已被 primary/foreground/border 吸收）

## 4b. 组件惯用法先例（de-fork 时统一遵循）

- **中性控件激活态**（checkbox/switch/radio/slider/toggle 的 checked/active）→ `bg-primary`（品牌绿），采 shadcn 标准组件惯用法，**不**保旧设计的白。
- **交互态**（hover/focus/disabled）→ shadcn 惯用法：实心 `/90`·`/80`、描边幽灵 `hover:bg-accent`、focus `ring-ring/50 ring-[3px]`、disabled `opacity-50`、错误 `ring-destructive/20`。
- **白底中性按钮**（Button `default`）例外保留为扩展（白底深字无 shadcn 槽）。

## 5. 执行顺序

每族对 Storybook 變图、原子 commit：
1. uikit 组件按族（input/表单 → overlay → 交易件），把上表 §2 工具类换名、§3 扩展类规范命名
2. app 代码扫荡同上
3. 全无引用后，按 §4 删旧 token 词汇表 + 死 token + 历史兼容块
