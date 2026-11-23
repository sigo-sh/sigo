---
status: accepted
date: 2026-09-20
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0366-light-trade-tones-drop-aa-derivation
codified_in: []
---

# ADR-0139: 涨跌配色收敛为三档 × `upTone` 冷暖轴，色值单一真值源，mobile 接入

状态：Accepted（2026-09-20，`/grill-with-docs` 会话产出）。大佬裁决：不考虑历史负担、按最佳实践、不留技术债，实现细节由我决策。

本决策管**涨跌语义色这一个用户偏好的取值域、命名、色值载体与两壳辖域**，以及 mobile 壳从零接入。不管主题明暗（`ThemePreference`，ADR-0114）、不管强调色（`accent`，ADR-0118 决策② 已判「无主色」）、不管分享卡恒定色板（ADR-0099）。

落地票：SIGLA-797。

## 背景

### web 已有这个能力，mobile 零实现

`packages/trade-settings` 是平台中立的跨壳偏好包，mobile 已经在消费它（`hideBalances` 走同一个 store，`apps/mobile/src/boot/RootLayout.tsx:63` 注入 kv-store adapter）。包里有两个字段管涨跌配色：

| 字段 | 取值 | 默认 |
| --- | --- | --- |
| `colorPreference` | `popularity` / `high-contrast` / `classic` / `caring-model` | `popularity` |
| `redGreenReverse` | boolean | `false` |

web 全线吃这两个字段：页面文字色走 CSS `--long`/`--short` 继承（`apps/web/src/style/global.css` 的 8 个 `.theme-*` class），TradingView 蜡烛色走 `resolveCandleColors()` 解出的字面 hex。

mobile 侧 `grep colorPreference|redGreenReverse apps/mobile/src` **零命中**。`apps/mobile/src/platform/theme/palette.ts` 的 `long`/`short` 是写死的单档绿红，K 线 `useKlineChartHost.ts:155-156` 直接吃 `colors.long/short`。**同一个账号在两壳看到的涨跌色可以不一致，且 mobile 侧用户无从调整。**

### 四档配色是无法解释给用户的取值域

`popularity` / `high-contrast` / `caring-model` 都不是用户语言——它们描述的是选择该档的**人群**或**动机**，不是颜色。而 `classic` 档（`#74a700` 橄榄绿 / `#ea0070` 玫红）与「classic」这个词通常指代的标准绿红毫无关系。

设计稿 `docs/design-system/Sigla/src/screen-colors.jsx` 给的是三档 + 每档一句人话描述，且每档配一张实时蜡烛预览——**颜色应该被看见而不是被命名**。

### `redGreenReverse` 是一个在四分之一取值域上不成立的名字

`caring-model` 档是蓝 `#1f8df9` / 橙 `#ec8d42`，既无红也无绿。`redGreenReverse: true` 在这一档下描述的是「蓝橙互换」。设计稿提出的 `upColor: "green" | "red"` 有同样的病。

### 色值有一对孪生，且已经跑偏

`packages/trade-settings/src/colors.ts:13` 的文件头自述与 `global.css` 的 `.theme-*` 是「声明同步的孪生，改一处须改两处」。实际状态：

| 档 | `colors.ts` | `global.css` | 一致 |
| --- | --- | --- | --- |
| `popularity`（默认档） | `#2ebd85` / `#f6465d` | `#18ba86` / `#e85760` | ❌ |
| 其余三档 | — | — | ✅ |

即 web 默认档下，TradingView 蜡烛和页面 `text-long`/`text-short` 是**两个不同的绿、两个不同的红**。ADR-0118 改 `global.css` 那一侧时漏了孪生的另一半——这正是孪生这种结构注定会发生的事。

### 设计稿的色值是填充口径，不能直接当文字色用

设计稿 `ui.jsx:15-22` 每档给 dark + light 两套值。但 mobile 把 `long`/`short` 大量当**正文与图标色**用（63 个文件的 `text-long/short` + 24 处 imperative），`palette.ts` 为此立了双口径：`long` 是文字口径（light 档压过 L 保 AA），`longFill` 是填充口径（取设计稿原值）。`palette.test.ts:156-157` 的闸钉死文字口径对 `bg` ≥3:1、对 `surface` ≥4.5:1。

把设计稿 dark 值直接铺到 light 档，实测对白画布对比度：

| 档 | 色 | 对白 | 闸 4.5:1 |
| --- | --- | --- | --- |
| classic | `#2ebd85` | 2.40 | ❌ |
| classic | `#f6465d` | 3.53 | ❌ |
| brand | `#32D3D6` | ~1.9 | ❌ |
| colorblind | `#3B9EFF` | ~3.2 | ❌ |
| colorblind | `#FFA53B` | ~1.9 | ❌ |

六个值全红，`#FFA53B` 对白 1.9:1 在白底上约等于浅灰字。

## 决策

### 1. 语义轴只有一根：`long` / `short` 统管涨跌、多空、盈亏

不拆分 `price-direction` / `pnl-sign` / `position-side`。红涨用户的心智模型是「红 = 涨 = 好」，把盈亏单独钉死成绿盈红亏会在同一屏制造两套互相冲突的红绿。现有 `signedTone.ts`、`pnlColorClass`、`dailyChange.ts` 三处映射保持共用同一对 token。

### 2. 配色档收敛为三档，标识符自解释

```ts
type ColorPreference = "classic" | "brand" | "colorblind";
```

`high-contrast` 与旧 `classic`（橄榄/玫红）**删除，不保留、不标 deprecated、不做别名**（同 ADR-0137 的处置口径：重建比保管便宜）。`high-contrast` 的无障碍职责由 `colorblind` 承担——红绿色盲的覆盖面远大于「更饱和的绿红」；对比度需求由主题档的 AA 闸解决，不由配色档解决。

不用设计稿的缩写 `cb`：持久化标识符会在用户机器上活很久，要自解释。

### 3. 冷暖轴取代红绿轴：`upTone: "cool" | "warm"`

三档全部是**冷色 / 暖色有序对**（绿·红 / teal·红 / 蓝·橙），故档无关的正确命名是冷暖，不是红绿：

```ts
type UpTone = "cool" | "warm";   // cool = 冷色涨（默认）；warm = 暖色涨
```

`redGreenReverse: boolean` 删除。UI 文案仍照设计稿写人话，且**随档变**——`classic` 档显示 "Green up · Red down" / "Red up · Green down"，`colorblind` 档显示 "Blue up · Orange down" / "Orange up · Blue down"。设计稿未覆盖这点。

两轴严格正交，`colorblind` 档不做「反转无意义」的特例：色盲用户中同样有红涨习惯的人群，橙色就是他们的红。

### 4. 默认值 `classic` + `cool`，不按 locale 推断

**不采用**设计稿截图里选中的 `brand`。默认值该是最少惊讶的那个，标准绿红是全球交易所共识；`brand` 是给喜欢它的人选的。且 `classic` 与迁移后的存量默认一致，升级零视觉回归。

locale 不参与推断：locale 是语言不是市场习惯（大量华语用户在美股 / 新加坡市场用绿涨），猜错的代价是用户打开 App 看到血红的盈利面板，比手动改两下贵得多。

### 5. 迁移表（zustand persist `version` + `migrate`）

| 旧 `colorPreference` | 新 | 备注 |
| --- | --- | --- |
| `popularity` | `classic` | `#18ba86`→`#2ebd85`，肉眼几乎同色 |
| `high-contrast` | `classic` | 档删除，并回标准绿红 |
| `classic`（橄榄/玫红） | `classic` | **同名换色**：这一档的用户会看到颜色变 |
| `caring-model` | `colorblind` | 同为蓝/橙，语义一致 |

`redGreenReverse: true` → `upTone: "warm"`；`false` / 缺省 → `"cool"`。

### 6. 色值单一真值源在 `colors.ts`，取设计稿 dark 值

```ts
// packages/trade-settings/src/colors.ts —— 全仓唯一的涨跌 hex 出处
const PALETTES = {
  classic:    { cool: "#2ebd85", warm: "#f6465d" },
  brand:      { cool: "#32D3D6", warm: "#F75B6D" },
  colorblind: { cool: "#3B9EFF", warm: "#FFA53B" },
};
```

### 7. light 档文字口径是**派生**，不是第二套手填值

新增纯函数（`packages/trade-settings`，零依赖，两壳共用）：

```ts
deriveReadableTone(hex, { on: bgHex, minRatio: 4.5 }): string
```

保 OKLCh 的 H / C，二分压 L 至达标。仓库无 color 库（`culori`/`colord`/`chroma-js` 全无），sRGB↔OKLab↔OKLCh 转换自写约 60 行，纯函数、单测钉死。

**实现修正（SIGLA-800 落地时实测）**：「保 C」这条在本 ADR 的 6 个色值上**不成立**——固定彩度时 `#2ebd85`（绿）对白底最高 2.98:1、`#32D3D6`（teal）2.22:1、`#FFA53B`（橙）2.78:1、`#3B9EFF`（蓝）4.39:1，四个色根本够不到 4.5:1（高彩度亮色在低明度处出 sRGB 色域，压不下去）。故 `deriveReadableTone` 改为**保 H、彩度尽量保满、装不下才按 gamut 上限让步**——色相不动意味着用户仍认得出那是绿 / teal / 橙。派生结果（底色取 light 档最暗的面 `--background` #e6e6e6，不是白 `--card`——白底达标的色放到灰底会掉到 3.x）：light 档 `#00764f` / `#cd103d` / `#007375` / `#c42845` / `#0069bb` / `#965900`，均 ≥4.5:1。本决策的实质（单套手填 hex、light 值派生而来）不变。

填充口径（`longFill`/`shortFill`）light 档直接用原值——沿用 `palette.ts` 既有的双口径架构，那套架构本就是为这个问题而生。

这样「单套手填真值、以 dark 为准」成立（手填的 hex 只有上面 6 个），同时 `palette.test.ts` 的 AA 闸**一行不改**。

**拒绝的替代**：把 `long`/`short` 从 AA 闸里摘掉（当时援引的「先例」是填充面上的字低于 AA，但那只是默认接受的现状，并无 ADR 拍板；SIGLA-1573 裁定 `onFill` 改为 两主题同为深字，填充面上的字也 ≥ 4.5:1）。摘闸等于推翻 ADR-0114 立的对比度约束，换来的只是省掉 60 行纯函数；且 light 档橙色涨跌数字会以「浅灰字」的形态进缺陷报告。

**拒绝的替代**：构建期生成 light 值落盘。生成物与源是另一种孪生，正是本 ADR 要消灭的结构。

### 8. 消灭 `colors.ts` ↔ `global.css` 孪生：web 改运行期写 CSS 变量

删除 `apps/web/src/style/global.css:391-442` 的全部 8 个 `.theme-*` / `.theme-*-reverse` class。`useApplyTradeTheme` 从「贴 class」改为「`setProperty` 写 `--long` / `--short` / `--long-rgb` / `--short-rgb` / `--long-wash` / `--short-wash`」，值由 `colors.ts` 解析。首屏防闪的内联脚本同步改为写变量。

真值降到一处后，`popularity` 档那个 `#2ebd85` vs `#18ba86` 不一致自动消失——它是孪生的症状，不是独立缺陷，故不单独开票。

`@sigla/uikit` `theme.css` 的 `--long`/`--short` 保留为无偏好时的兜底底值。

### 9. mobile 接入：六槽改为解析，K 线同源

`palette.ts` 的 `long` / `short` / `longFill` / `shortFill` / `upDim` / `downDim` 六槽从常量改为 `(preference, upTone, resolvedTheme)` 解析；其余槽（中性阶梯、`accent`、`info`、`warning`、chart 槽）不动。`themeVars.ts` 的 `vars()` 路径天然支持运行时换值，无需重建 runtime / QueryClient / WS（同 ADR-0114 对 theme 的处置）。

`useKlineChartHost.ts` 改吃同一解析结果，与页面文字色同源同义。**mobile 图表必须与设置屏同批落地**——设计稿的预览卡画的就是蜡烛图，设置改了 K 线不动会被直接当作缺陷。

### 10. Polymarket：Yes/No 不跟翻，PnL 与价格变动跟翻

`contexts/prediction` 的 Yes/No 是二元结果不是价格方向，没有对应的文化习惯可翻。但该 context 的持仓盈亏与价格变动是真实的涨跌，跟随偏好。

### 11. 已知取舍（不修，留观察）

`colorblind` 档的涨色 `#3B9EFF` 与 `palette.ts` 的 `info: #51c7f1` 同为蓝色系，而色盲用户恰是最依赖色相区分的人群。

不特殊处理。让配色档去改非交易语义色（`info`）会引入「配色偏好能改主题中性色」这条新耦合，代价远大于收益；改 `colorblind` 的涨色需要先回设计。有真实反馈再单独开票。

## 后果

**收益**：两壳同一套词汇、同一套色值、同一个 store；涨跌 hex 全仓唯一出处；mobile 首次获得该能力且图表同步；取值域和字段名对用户和后来者都自解释。

**代价**：
- 选了 `high-contrast` 或旧 `classic` 的存量 web 用户配色被迁走，属预期内的一次性视觉变更。
- web 的 preset 应用路径从 CSS class 改为 JS 写变量，首屏防闪脚本随之改动——`apps/web` 有回归面。
- 新增一段自写的 OKLCh 转换代码需长期维护（以单测锁定行为）。

**顺带清理**（在改动半径内，追溯得到本需求）：`pnlColorClass` 在 `apps/mobile/src/platform/format/usd.ts:57-60` 与 `apps/mobile/src/screens/portfolio/format.ts:47` 的两份重复实现合并为一处。

## 相关

- ADR-0099 分享卡恒定色板——**不接入**本偏好，对外发布物刻意脱离 App 主题
- ADR-0114 mobile 主题偏好与单一 token 源（AA 对比度闸的出处）
- ADR-0118 dark 主题重铸、「无主色」强调色（故 `brand` 档的 teal 不与主按钮撞色）
- ADR-0137 隐私遮罩收敛（同一 store、同一处置口径的先例）
- ADR-0049 横向 packages 不受 feature-context headless 收敛约束
