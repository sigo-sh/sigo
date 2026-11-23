---
status: accepted
date: 2026-09-10
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0184-design-tokens-single-source-generated-per-shell
  - 0195-mobile-surface-layering-plain-grouped-translucent-fills-elevated-scope
codified_in: []
---

# ADR-0118：暗色主题重铸——冷蓝色相族、去品牌主色、mobile/web 各自梯子

- 状态：Accepted（**mobile light 档「白画布 + 下沉灰井」superseded by [ADR-0195](./0195-mobile-surface-layering-plain-grouped-translucent-fills-elevated-scope.md)**，2026-10-26：改为屏型作用域 + 半透明填充；mobile dark 梯子不变。）（**部分 superseded by [ADR-0184](./0184-design-tokens-single-source-generated-per-shell.md)**，2026-10-22：只取代决策 3 的**载体**——两条梯子从两份手写文件收进 `packages/design-tokens` 同一份源的不同 mode；色相、去主色、梯子取值本身不变。）
- 日期：2026-09-10
- 取代/修订：ADR-0056（多主题 CSS 变量系统 re-canonicalize）的三段前提；ADR-0114（mobile 单一 token 源）的「取值权威」一句
- 相关：ADR-0061（mockup 还原契约）、ADR-0099（分享卡恒定色板）、ADR-0117（原生交易页形态判官是设计稿）

## 背景

设计稿 `docs/design-system/mockups/Sigla/` 在 commit `db5453c`（「设计稿去 Hyperliquid 品牌，拆出 mobile/web 主题层」）里新增了两个文件：

- `uikit/mobile-theme.css` —— `App.html` 在 base `theme.css` 之后加载，只覆写 `.dark`
- `uikit/web-theme.css` —— `Web.html` 同理

两份覆盖同时动了**三条轴**，不是调一档灰：

1. **色相**：中性灰（hue 0 / chroma 0）→ 冷蓝 **hue 262**，chroma 0.010~0.018。
2. **主色**：`--primary` 从品牌海港青（dark `#1fd6d6`）改成「无主色」的最高对比中性（dark `oklch(0.96 0 0)` ≈ `#f2f2f2`）；青色降级到 `--info`，稿注释写死口径「深水青仅作链接/提示」。稿的 `src/app.jsx` 同步把 `TWEAK_DEFAULTS.accent` 从 `#34E29B` 改为 `#F2F2F2`。
3. **梯子分层**：mobile 与 web 不再共用同一条明度梯子。稿的 web 层注释写明「与 App 同色相(262)，整体比 App 深一档」。

同时 dark 涨跌色改为 `--long: oklch(0.70 0.145 164)`（`#18ba86`）/ `--short: oklch(0.65 0.18 20)`（`#e85760`，稿注释「降饱和」）。

在此之前，ADR-0056 把 `packages/uikit/src/styles/theme.css` 定为**唯一色值真相源**，ADR-0114 让 `apps/mobile/.../palette.ts` 从它取值。稿的这次改动直接推翻「一条梯子两壳共用」这个前提。

⚠️ 稿里的 `uikit/theme.css`（base）是本仓 `packages/uikit/src/styles/theme.css` 的**旧快照**——缺 `--elevation-modal`（ADR-0061）、`--card-hover`、share-card 恒定色组（ADR-0099）、重推过的 chart ramp（ADR-0056 Addendum）。

## 决策

### 1. dark 档整体重铸为冷蓝 hue 262，明度梯子重排

web `.dark`：`bg .13 < card .21 < muted/secondary .285 < accent/border .33 < tooltip .38 < popover .40`。
mobile dark（落 `palette.ts` hex）：`bg #1d222a < surface #272b34 < surface2 #2c3039 < border #373b42 < surfaceHi #393d45`。

两层同色相、mobile 整体亮一档。

### 2. 去品牌主色：`--primary` = 最高对比中性，海港青降级到 `--info`

- dark：`--primary: oklch(0.96 0 0)`，`--primary-foreground: oklch(0.18 0 0)`
- light（稿未覆写，按 dark 取对偶）：`--primary: oklch(0.20 0 0)`，`--primary-foreground: oklch(1 0 0)`
- `--info` 两档：dark `oklch(0.78 0.12 225)`（`#51c7f1`）/ light `oklch(0.54 0.12 225)`（`#007ca3`，压 L 到对白底 4.76:1）
- `--ring` 跟 `--info`（聚焦环仍需一个能一眼看出的彩色）

**不做全量分诊**：web `text-primary` 349 处、mobile `text-accent` 39 处 + `colors.accent` 73 处一律照旧指向 `--primary`，即随之变成中性强调——这正是稿的意图（「无主色：白色强调」）。真正「可点」的链接位改用 `--info` 是**逐点迁移**，另开票，不在本 ADR 范围。

### 3. mobile 与 web 从「同一梯子」改为「同色相、各自梯子」

`palette.ts` 的取值权威从 `packages/uikit/src/styles/theme.css` 改为 `mockups/Sigla/uikit/mobile-theme.css`。两边只共享**色相族（262）与涨跌色**。

### 4. 稿的 base `theme.css` 不回灌，只吃两份 `*-theme.css` 的增量

具体保留不动的槽：`--input`（本仓已改半透明 `oklch(1 0 0 / 15%)`，稿的实色是旧快照）、`--chart-1..5`、`--elevation-*`、`--card-hover`、share-card 全组、`--destructive`。

### 5. 稿没给、而闸必须过的槽：保稿的 hue/chroma，只压或抬 L

适用于 `text3` / `chartGrid` / `chartAxisText` / `disabledText` / light 档 `info`。这与 `palette.ts` 既有的「语义色刻意压 L」同一条口径。

`chartGrid` 需**极性翻转**：旧 dark 是近黑画布上的更暗网格（`#1f1f1f` 对 `#030303`），新 dark 是上浮梯子 ⇒ 网格必须**亮于** `bg`，取 `oklch(0.32 0.014 262)` = `#2f333a`（对 bg 1.26，与旧档 1.27 观感等重）。

### 6. `short` 的对比度闸从 4.5 降到 4.0

稿的 `#e85760` 对新 `surface`（`#272b34`）只有 4.03:1。与既有 `longFill` 那条 2.4:1 闸同构——**闸钉的是现状下限、不是理想值**：稿的裁决优先，闸挡的是继续恶化。压 L 到 4.5 会同时偏离稿、并让 `short` 与 `shortFill` 再分家一次。

### 7. 恒定色板不跟随

ADR-0099 的 share-card 全组（含 `--share-card-brand` 海港青、`--share-card-long/short`）与 `apps/mobile/.../shareCardColors.ts` **一个字节不动**——它们是对外发布物的固定色板，刻意不吃 App 主题。

## 后果

### 正面

- 两壳视觉与最新设计稿对齐；冷蓝色相族让大面积深色区不再是「纯黑发死」。
- `--primary` 与 `--info` 的语义分家后，「强调」与「可点」终于是两个槽，不再靠同一个品牌青兼职。
- mobile/web 梯子分层写进 token 层，不再靠各处 override 手工补差。

### 负面 / 代价

- **`text-primary` 349 处语义降级**：这些位置从「品牌青强调」变成「中性强调」，视觉层级要靠字重与位置重建。逐点迁 `--info` 是后续工作。
- **mobile `info` token 当前 0 消费方**：`colors.accent` 的 73 处全是 spinner 与选中勾（= 强调，正确保持中性）；mobile 现有的外链行（`ChartRecentTradesView`）本来就用 `text3`，无处可迁。token 先立在契约里，等逐点迁移票消费。
- **`theme-popularity` 是第二个涨跌色真相源**：`apps/web/src/boot/RootDocument.tsx` 开机就把 `theme-popularity` 挂到 `<html>`，它在 `global.css` 里覆写 `--long`/`--short` ⇒ 改涨跌色**必须两处一起改**。本 ADR 只同步了默认那对（`theme-popularity` + `-reverse`）；另外三档（high-contrast / classic / caring-model）是用户可选替代方案，不是设计稿默认，保持原值。
- `--short` 的 4.03:1 低于 WCAG AA，是明确的取舍而非疏漏。

## 闸

- `apps/mobile/src/platform/theme/palette.test.ts`：两档对比度闸（`short` 走 4.0，其余 4.5）、镜像语义闸（light 下沉 / dark 上浮）、`well = surface`、填充档白字 2.4:1 下限、`toThemeVars` 编码、tailwind ↔ `THEME_TOKEN_NAMES` 逐字对齐、`tailwind.config.js` 禁裸 hex。
- `apps/web/src/layout/components/AppAuthProviders.test.tsx`：Privy `accentColor` 现在钉 `--info` 字面值（`#51c7f1` / `#007ca3`），不再钉 `--primary`。

## 仍未收编的硬编码色（本 ADR 不改，记在此以免下次再当新发现）

这些点绕过了 token 系统，是本次改动**之前**就存在的：

| 位置 | 值 | 说明 |
|---|---|---|
| `packages/uikit/src/chart/theme.ts` | `#16a8aa` | area 图渐变被 `getAreaGradientStops` 拦截后钉死为海港青，本就不跟随 `--primary` |
| `packages/uikit/src/ui/logo-loading.tsx`、`apps/web/src/platform/shell/BootFallback.tsx` | `#1fd6d6` | 品牌 Logo 字形色（品牌标记，未必该跟主题走） |
| `apps/web/src/style/global.css` | `#16a8aa` ×3 | 滚动条 / text-stroke 等零散点 |
| `packages/widgets/src/tradingview/config/customCssText.ts` | `#1fd6d6` | TradingView 收藏星（稿把 mobile 侧的星改成了 `--warning`，web 侧未跟） |
| `packages/widgets/src/tradingview/overlay/applyOverlays.ts` | `#1fd6d666` | TradingView 订单线数量 pill |

---

## Addendum（2026-09-14）：mobile dark 梯子整体压暗一档

- 状态：Accepted
- 触发：设计稿 commit `2f8788425`
- 影响：修订上文**决策 1 的 mobile 那一行**、**决策 5 的 `chartGrid` 取值**、**决策 6 整条**

### 背景

稿在 `2f8788425` 同批新增 `Dark BG Options v2.html` —— 四档 App 背景深度对照（当前 / A −0.03 / B −0.06 / C −0.09 L），其中 B 档稿里自注「卡片与底色差拉到 0.055 L，无描边时层级最清楚。推荐先看这一档」。同一 commit 把 `uikit/mobile-theme.css` 的 `.dark` 覆盖**实际改成了 B 档的值** ⇒ 这是裁决、不是候选。

`uikit/web-theme.css` 本次零改动，四台对照 iframe 也全部指向 `App.html` —— **web 层不在本 Addendum 射程内**。

### 决策

**1. mobile dark 梯子换 B 档**（决策 1 的 mobile 那行作废）

| `palette.ts` 槽 | 稿槽 | 旧 | 新 |
|---|---|---|---|
| `bg` | `--background` | `#1d222a` `oklch(0.25 0.018 262)` | `#10141b` `oklch(0.19 0.016 262)` |
| `surface` / `well` | `--card` | `#272b34` `.29` | `#1c2128` `.245` |
| `surface2` | `--muted` | `#2c3039` `.31` | `#22272e` `.27` |
| `surfaceHi` | `--accent` | `#393d45` `.36` | `#30343b` `.325` |
| `border` | `--border` | `#373b42` `.35` | `#2e3239` `.315` |

`--background` 的 chroma 同步 `.018 → .016`，与其余面槽对齐（旧值是全梯子唯一的离群点）。

稿同批还压了 `--popover` `.34→.30` / `--tooltip` `.38→.345` / `--overlay-border` `.46→.43`，但这三槽 **mobile 稿全程不引用**（只有 `pc/ui-pc.jsx` 引用），`ThemePalette` 也没有对应 key ⇒ **不补**，补了是无消费方的死 token。

**2. 自推槽跟着它依附的稿给槽走，不是钉死的绝对值**（明确决策 5 隐含但没写死的规则）

稿一动梯子，先认清每个自推槽挂在哪个稿给槽下、保持原 ΔL 重推一遍 —— 只看「闸还过得去」就冻住不动是错的：面沉下去而前景不动，对比度只会越拉越大。

- `text3` / `disabledText` / `chartAxisText` 依附 `--muted-foreground`（L `.72`，稿未动）⇒ **不动**
- light 档 `info` 依附 light `bg`（本次未动）⇒ **不动**
- `chartGrid` 依附 `bg`（K 线 pane 底色就是它），ΔL `+.07` ⇒ `oklch(0.32 0.014 262)` `#2f333a` → **`oklch(0.26 0.014 262)` `#20242b`**

冻住旧 `chartGrid` 会让它对新 `bg` 的对比度从 1.26 涨到 1.45 —— 越过控件面二级 `surface2`（1.228）、逼近 `border`（1.434），网格在 pane 上抢戏。

**3. `short` 的对比度闸收回 4.5**（决策 6 作废）

决策 6 把闸降到 4.0 的唯一理由是「稿的 `#e85760` 对当时的 `surface`（`#272b34`）只有 4.03:1」。新 `surface`（`#1c2128`）下同一个 `#e85760` 是 **4.60:1** ⇒ 理由消失。留着 4.0 等于给「把 `short` 再调浅」预留 0.6 的合法空间。`short` 的**色值一个字节没改**，改的只是闸。

连带：决策 6 的负面条目「`--short` 的 4.03:1 低于 WCAG AA，是明确的取舍」在 **mobile dark 档**不再成立（light 档与 web 侧不在本 Addendum 射程内，原话照旧）。

**4. sheet 体色纠偏**

稿 `mockups/Sigla/src/ui.jsx` 的 `Sheet` 用 `T.bg`（= `--background`）+ `borderTop: 1px solid T.border`，本仓 `ui/sheetHost.tsx` 一直挂 `colors.surface`。梯子压暗后 `bg` 与 `card` 的距离从 `.04` 拉到 `.055`，用错槽更显眼 ⇒ 同批纠正。

### 不变

决策 2（去品牌主色）、3（两壳各自梯子）、4（base `theme.css` 不回灌）、7（恒定色板不跟随）**一条都没被推翻**。色相仍是 262，`--primary` / `--info` / `--long` / `--short` / light 全档 / web 全档均未改值。

### 闸

- `palette.test.ts` `short` 闸 4.0 → 4.5
- `palette.test.ts` `toThemeVars` 的 `--color-bg` 快照 `"29 34 42"` → `"16 20 27"`
- **新增** `palette.test.ts`「dark 档 K 线网格必须沉在 `surface2` 之下」。旧下界 `contrast(chartGrid, bg) > 1.1` 是单向的，拦不住「冻住网格只压底色」。上界取**槽间关系而非写死比值**（梯子再动一次不用跟着改）：对 `bg` 的比值 `surface2` = 1.228，重推后的网格 = 1.185 过闸，冻住旧 `#2f333a` 则是 1.455、报红。只给 dark：light 是白画布镜像档，网格要显形本就得拉到 1.67:1（比 `surfaceHi` 的 1.37:1 更抢眼是必需，不是抢戏）。
- **新增** `sheetHost.test.tsx`「sheet 体走 bg 而非 surface，并带一道顶边」。⚠️ 该块必须留在文件末尾：它要真挂一个 sheet 才读得到 `backgroundStyle`，而 `Keyboard.dismiss` 与 `present`/`dismiss` 假件的调用次数跨用例累加（部分用例只 `mockReset` 了 `dismiss`）⇒ 插在 `dismissSheetAndWait` 之前会冲红那三条按 `present` 次数断言的用例，插到文件最前则冲红「打开 sheet 前收起输入键盘」。

### 未跟进（同批稿改动，另开票）

`pc/ui-pc.jsx` 在同一 commit 重铸了 PC 浮层体系：`--popover` `.40→.245`、`modalBg` `.24→.19`、`fieldBg`/`panelHi` → `.25`、tooltip 面 `.38→.285`，并新增 `inputBorder` / `popBorder` / `modalBorder` / `popRowHi` / `checkBorder` 五个「发丝描边」槽，同时把 `PC_RING` 置为 `"none"`。方向是**浮层不再靠「更亮」读出抬升，改靠「更暗 + 发丝描边 + 阴影」**，与 ADR-0056 Addendum 的论证正面冲突，且 `PC_RING = "none"` 的替代物（`fg 26%` 边框，约 1.4:1）不满足 WCAG 2.2 SC 1.4.11 的 3:1。牵 `bg-popover` 20 处 / `ring-ring` 20 处 / `focus-visible:ring` 26 处 / `shadow-modal` 9 处，需独立 grill + 新 ADR，不在本 Addendum 射程内。

## Addendum 2（2026-09-30）：mobile dark 梯子公式化并再压暗

- 状态：Accepted
- 触发：设计稿 `docs/design-system/Sigla/uikit/mobile-theme.css` + `src/ui.jsx`（与本 Addendum 同一 commit 落地，2026-09-30）
- 影响：修订 Addendum **决策 1 的取值**、**决策 2 的推导口径**

### 背景

稿把 `.dark` 梯子从逐槽手填改成公式：`L = L0 + n × step`（`L0 = .17`、`step = .035`），边框 = 所在层 + `.02`，嵌套元素用 `n + 1`。整条梯子因此再沉一档（`bg` `.19 → .17`）。同批改了 `ui.jsx` 的 soft-fill 作用域（sheet / 下单表单内 `--muted → --card`、`--accent`/`--chip → --muted-base`），方向从「填充下压 color-mix」变为「整档借下一级」。

### 决策

**1. mobile dark 梯子取稿值**（Addendum 决策 1 的表作废）

| `palette.ts` 槽 | 稿槽 | n | 旧 | 新 |
|---|---|---|---|---|
| `bg` | `--background` | 0 | `#10141b` `.19` | `#0c0f16` `oklch(0.17 0.014 262)` |
| `surface` / `well` | `--card` | 1 | `#1c2128` `.245` | `#13171f` `.205` |
| `surface2` | `--muted` | 2 | `#22272e` `.27` | `#1b1f27` `.24` |
| `surfaceHi` | `--accent` | 3 | `#30343b` `.325` | `#232830` `.275` |
| `border` | `--border` | 1 + .02 | `#2e3239` `.315` | `#181c23` `.225` |
| `accentText` / `onFill` | `--primary-foreground` | — | `#0f1216` `.18` | `#0d0f14` `.17` |

`border` 取稿 CSS 实值 `L0 + step + .02`；稿注释写「n=1 + 0.03」是笔误，以渲染值为准。`border` 由此**暗于** `surface2`——`surface2` 面上的描边读作暗缝而非亮线，这是稿的公式（边框跟所在层 `card` 走）直接给出的结果，照收。

`bg` chroma `.016 → .014`（稿值），其余面槽统一 `.016`。

`--popover` / `--tooltip` / `--overlay-border` / `--secondary` / `--input` 同批改值，mobile 仍无消费方 ⇒ 沿用 Addendum「不补」的裁决。

**2. 自推槽改保「梯子内相对位置」，不再保绝对 ΔL**（Addendum 决策 2 口径修订）

公式化梯子里 `surface2` 距 `bg` 只剩 `.07`，照旧「`chartGrid` = `bg + .07`」推出的 `#1c1f26` 对 `bg` 1.162，高过 `surface2` 的 1.161，撞「网格沉在 `surface2` 之下」闸。梯子一压缩，绝对 ΔL 就会越过它原本的邻槽——保的应该是槽间位置。

旧网格落在 `bg → surface2` 区间的 `.07 / .08 = 87.5%` 处 ⇒ 新值 `.17 + .875 × .07 ≈ .23` ⇒ **`oklch(0.23 0.014 262)` `#191d24`**，对 `bg` 1.134（下界 1.1、上界 `surface2` 1.161 均过）。

`text3` / `disabledText` / `chartAxisText` 依附的 `--muted-foreground` 未动 ⇒ 不动；对比度随底色下沉只升不降（`text3` 对 `surface` 3.56、`disabledText` 对 `surface2` 5.72、`short` 对 `surface` 5.10）。

**3. soft-fill 作用域延后，另开票**

soft-fill 不是换值，是新机制：sheet / 下单表单子树内重映射 `surface2`/`surfaceHi` 并引入 `chip` 槽，className 侧要在子树上再打一层 `vars()`，imperative 侧（`useThemeColors()`）要配套 scoped context。与梯子换值捆一起 blast radius 翻倍、验证也分不开 ⇒ 本 Addendum 只换梯子。

### 不变

hue 262、`--primary` / `--info` / `--long` / `--short` / `--muted-foreground`、light 全档、web 全档均未改值。

### 闸

- `palette.test.ts` `onFill` 定值 `#0f1216` → `#0d0f14`
- `palette.test.ts` `toThemeVars` 快照 `--color-bg` `"16 20 27"` → `"12 15 22"`、`--color-on-accent` `"15 18 22"` → `"13 15 20"`
- 「dark 档 K 线网格必须沉在 `surface2` 之下」闸不改，正是它拦下了按旧口径推出的网格值

## Addendum 3（2026-10-14）：撤销 soft-fill 作用域

### 背景

SIGLA-945 按 Addendum 2 决策 3 落了 soft-fill：dark 档在 sheet 体与下单表单子树内把 `surface2 → surface`、`surfaceHi`/`chip → 原 surface2`（`SoftFillScope` + `PaletteScopeContext` + `scopedPaletteTable`）。稿在 `e90b0223b`（2026-10-13）把 `ui.jsx` `applyTheme()` 里的覆写规则删了，只剩 `:root{--muted-base:var(--muted)}`；`className="soft-fill"` 仍挂在 `Sheet` 与下单表单上，但已不改任何变量。结果是 mobile 这两处的输入框 / tag 比稿暗一档（`#13171f` vs 稿 `#1b1f27`），激活面暗一档、`chip` 亮一档。

### 决策

**整套机制删除，不留恒等映射的空接缝。** 删 `SoftFillScope` / `paletteScope` / `toSoftFillPalette` / `scopedPaletteTable`；`themeVarStyles` 与 `useThemeColors()` 回到单表查值；sheet 宿主与两张下单表单的包裹改回普通 `View`。稿留着的空 class 不构成保留机制的理由——稿将来若再开子树重映射，按当时的规则重新落地，代价是一个 provider + 一张映射表。

`chip` 槽保留：稿 `T.chip = var(--chip, var(--card))` 仍在用（填充框里的小键），无 `--chip` 定义 ⇒ 恒等于 `surface`。

同批稿把交易页方向切换改成 `surface` 轨 / 高 40 / 无内距（原为 `surface2` 轨 + 3px 内距，靠 soft-fill 落到 card 层），`SideToggle` 随之照新稿改形，否则撤 soft-fill 会让它亮一档。

### 闸

- `palette.test.ts`：soft-fill 映射组删除，保留「`chip` 恒回落 `surface`」与 `--color-chip` 编码断言
- `SoftFillScope.test.tsx` 删除

## Addendum 4（2026-10-31）：dark 面色相 262 → 285，mobile 梯子并回 web 明度

### 背景

大佬不要蓝调，要中性近黑、略带紫的调子。参照图实测（同类交易所 App 截图取样）：底 `#07060c` ≈ oklch(.127 .015 293)、卡 `#131218` ≈ (.186 .012 293)、chip `#232229` ≈ (.256 .013 293)。与本仓 dark 的差别几乎只在色相（262 → ~293）；明度与 web 梯子已重合，mobile 比它亮一档（.17）。

### 决策

1. **色相 262 → 285**（`SURFACE_HUE`，原 `COOL_HUE`；`cool()` 改名 `tinted()`）。取在 262 与参照 293 之间：去掉蓝感，又不照抄参照的紫。web 四级面 / `--border` / `--chart-control-highlight` / `--muted-foreground` 换色相，明度不变。
2. **面梯子饱和度统一 .012**（`SURFACE_CHROMA`）：原 card / modal .015、popover / border .014 高于 bg .012，近黑处人眼对色度不敏感（Hunt 效应），同色相下亮面反而更显紫，侧栏（bg）与主面板（card）看着像两种颜色。拉平后两壳每一级面同 C。
3. **mobile dark 梯子并回 web 明度**，撤掉 Addendum 2「mobile 比 web 亮一档」的 `L = .17 + n × .035` 公式：n0 / n1 / n2 = web 的 bg / card / modal（.13 / .18 / .22），`n4`（chip）.29（= n2 + .07，同旧口径，须亮过 elevated 下 fill 叠 card，`ladder.test.ts`），`border` = n1 + .02 = .20。mobile-dark 依附槽（`primary-foreground` / `muted-foreground` / `text-3` / `disabled-text` / `chart-axis-text` / `chart-grid` / `switch-track-on`）同步换算到 hue 285。
4. TradingView chrome 镜像（`chartSurface.ts`）按新 oklch 重算 hex。

### 不变

light 档全部；`MOBILE_FILLS` / `WEB_FILLS`（半透明，不随底色重调，对比度闸全绿）；涨跌色、状态色、海港青。

### 闸

- `pnpm --filter @sigla/design-tokens test`（对比度 / 梯子）全绿
- `palette.test.ts`：`float` `#1b1f27` → `#1a1a20`；`toThemeVars` `--color-background` `"12 15 22"` → `"7 7 12"`、`--color-chip` `"44 48 57"` → `"42 43 49"`、`--color-on-accent` `"13 15 20"` → `"15 15 20"`
- `chartSurface.test.ts` 对账 `theme.css`
