---
status: accepted
date: 2026-10-22
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0186. mobile 字号阶梯进 `packages/design-tokens`，任意值字号与 rem 字号类清零

Date: 2026-10-22

## Status

Accepted（2026-10-22，大佬拍板，grill-with-docs 会话产出）。落地父票 [SIGLA-1582](https://linear.app/forsigner/issue/SIGLA-1582)。档位由调研票 [SIGLA-1583](https://linear.app/forsigner/issue/SIGLA-1583) 盘点、对稿后回填（2026-10-22）。

延续：[ADR-0184](0184-design-tokens-single-source-generated-per-shell.md)（token 单一真相源、按壳生成）· `inlineRem = 14` 不改（[ADR-0121](0121-mobile-component-layer-rn-primitives-as-behavior-source-no-rnr-registry.md) 决策 4）· mockup 是视觉意图参考、token 优先于像素（[ADR-0061](0061-mockup-restoration-contract-tokens-over-pixels.md)）。配套 [ADR-0185](0185-mobile-component-library-layers-api-contract-and-gallery.md)。

## 背景

`packages/design-tokens` 的 `FONT_SCALE` 是 web 的 rem 阶梯，mobile 不消费。mobile 现状（2026-10-22 实测）：

- 字号全靠任意值 `text-[Npx]`，共 15 种；半像素（10.5 / 11.5 / 12.5 / 13.5 等）出现 94 次。同一「标签」角色在不同屏是 11 / 12 / 13 / 13.5。
- rem 字号类（`text-xs` / `text-sm` / `text-base` / `text-lg`）在 49 个文件出现 117 次。`inlineRem = 14` 下它们渲染成设计意图的 0.875 倍——`ui/Btn.tsx` 注释早已明令改写 px，但没有闸。

字号是这次一致性问题的根：组件抽取时若各自沿用旧值，抽出来的组件之间照样不齐。

## 决策

1. **mobile 字号阶梯定义在 `packages/design-tokens`**，与 web `FONT_SCALE` 并列为 mobile 专属一组，单位 px，按**角色**命名（如 caption / label / body / value / title / display），每档带 `lineHeight` 与英文 `usage`。生成器产出 mobile tailwind 的 `fontSize` 扩展，两壳不共档（触屏与桌面的密度不同，与 ADR-0118「两条梯子」同构）。
2. **只用阶梯档**：ESLint error 级禁 `text-[Npx]` 任意值字号与 rem 字号类（`text-xs` … `text-9xl`），**零白名单、不设基线冻结**——存量一次迁完。
3. **档位由归并得出**：现有 15 种字号按角色聚类、半像素就近吸附，对照设计稿定档；迁移逐屏截图对稿验收。视觉轻微位移是有意的统一，不是回归。
4. **排在组件抽取之前**：ADR-0185 的新组件直接用阶梯档，免二次改写。

## 档位

调研票 SIGLA-1583 定稿。盘点脚本与快照：[`docs/spikes/mobile-type-ramp/`](../spikes/mobile-type-ramp/)（`node docs/spikes/mobile-type-ramp/inventory.mjs`，`--sites` 出逐处清单）。

**盘点更正**（背景一节的数字是会前估算）：生产代码里任意值字号 **23 种 / 1075 处**、rem 字号类 **5 种 / 121 处**、RN style 数字 `fontSize` **7 种 / 22 处**；另有测试 22 处。去重后的实际 px 共 28 个值（10 – 64）。

### 定档原则

- **字号只区分信息密度层，层内层级由字重与颜色承担**（设计稿 `Type Scale - Trade.html` 的原则：0.5 – 1px 的相邻级差在界面上分不出职责）。故「标签」与「正文」不是靠 13 vs 14 区分，而是同档换 `text-muted-foreground` / 字重。
- **数值不另立档**：数值与同密度层文字同档，等宽由 `font-mono*` 轴承担，与字号正交。
- **取值 = 设计稿 handoff 的整数阶梯**（`docs/design-system/Sigla/handoff/type-scale.md`：11 / 12 / 14 / 16 / 18 / 20 / 24 / 30 / 36，取整规则即下方映射）。半像素全部消失。
- **lineHeight**：文字档（≤ 20）取字体自然行高（Hanken Grotesk hhea 比 1.303，JetBrains Mono 1.32）就近取整——单行文字相对今天「不设 lineHeight」几乎零垂直位移，并顺带统一 iOS / Android 的行高；展示档（≥ 24）收紧到 ≈ 1.2 – 1.25 取偶数，大数字不留多余上下空白。金额输入是 `TextInput`，iOS 上给 `TextInput` 设 lineHeight 可能让单行文字基线偏移，迁移时这几处须截图核对。多行段落仍可在调用点用 `leading-*` 放宽（不属本闸）。

### 阶梯

| 档名 | size | lineHeight | usage |
|---|---:|---:|---|
| `caption` | 11 | 14 | Footnotes, table column headers, badges and tags, chart axis ticks, order book rows. |
| `label` | 12 | 16 | Secondary labels: field and key-value labels, chips and filter pills, meta lines, xs buttons. |
| `body` | 14 | 18 | Default UI text: list rows, key-value values, inputs, tabs, sm / md buttons, paragraphs. |
| `title` | 16 | 21 | Sheet, dialog, card and section titles; lg / xl buttons; emphasized list primaries. |
| `title-lg` | 18 | 23 | Screen-header titles and prominent in-card figures. |
| `headline` | 20 | 26 | Page headlines (wallet / backup flows, account identity), secondary hero figures. |
| `display-sm` | 24 | 30 | Amount inputs, leverage stepper, chart and vault header price. |
| `display` | 30 | 36 | Overview hero numbers: total equity, earn / staking / vault overview. |
| `display-lg` | 36 | 44 | The single primary figure of a screen: account value, outcome price. |

生成到 mobile tailwind 后类名即 `text-caption` … `text-display-lg`（fontSize 带 lineHeight）。RN style 里需要数字字号的地方（`Field` 尺寸表、盘口自适应字号的基准、分享卡）读生成器同源产出的 TS 常量，不再写数字。

### 映射（旧值 → 新档）

只看字号、不看角色，迁移可机械执行；有意的视觉位移逐屏截图对稿验收（决策 3）。rem 类按 `inlineRem = 14` 折算实际 px。

| 旧值（实际 px） | 新档 | 最大位移 |
|---|---|---:|
| `text-[10px]`（10）· `text-[10.5px]`（10.5）· `text-xs`（10.5）· `text-[11px]` | `caption` 11 | +1 |
| `text-[11.5px]` · `text-[12px]` / `fontSize: 12` · `text-sm`（12.25）· `text-[12.5px]` | `label` 12 | ±0.5 |
| `text-[13px]` / `fontSize: 13` · `text-[13.5px]` · `text-[14px]` / `fontSize: 14` · `text-base`（14）· `text-[14.5px]` | `body` 14 | +1 |
| `text-[15px]` / `fontSize: 15` · `text-lg`（15.75）· `text-[16px]` / `fontSize: 16` · `text-[17px]` | `title` 16 | ±1 |
| `text-[18px]` · `text-[19px]` | `title-lg` 18 | −1 |
| `text-[20px]` · `text-2xl`（21）· `text-[22px]` | `headline` 20 | −2 |
| `text-[24px]` · `text-[26px]` | `display-sm` 24 | −2 |
| `text-[28px]` · `text-[30px]` | `display` 30 | +2 |
| `text-[34px]` · `text-[36px]` | `display-lg` 36 | +2 |
| `fontSize: 40` · `fontSize: 64`（分享卡） | 不进阶梯，见「例外」 | — |

`text-xl`（17.5）与 `text-3xl` 及以上当前零使用；若迁移前新冒出，按同一取整规则落档（17.5 → `title`）。

### 位移 > 1px 的角色（共 18 处，均可接受）

- **页面级 headline 22 → 20（5 处：首页汇总标题、邀请落地页、建钱包 sheet 标题、推荐页大数、配色页示例数）**：同一「页面 headline」角色今天分裂成 19 / 20 / 21 / 22 四个值（钱包备份流 11 处已是 20），−2 是把少数派并回多数派。
- **金额输入与头部价 26 → 24（8 处：六个金额输入框（入金 / 出金 / Core 转账 / Core 发送）、杠杆步进器、行情头部价）**：同一「金额输入」角色与 Vault 头部价（已是 24）对齐；字号变小只会让长金额更不易溢出，不会截断。
- **概览大数 28 → 30（4 处：Earn / Staking / Vault 概览、预测详情图表卡）**：与首页 Total Equity（30）同角色，+2 后最长约 13 位等宽数字（JetBrains Mono 0.6em 步进 ≈ 234pt）仍在 390pt 屏卡片内宽之内。
- **单屏主数字 34 → 36（1 处：outcome 详情价格）**：与 Portfolio 账户价值（36）同角色。

### 例外（具名，不进阶梯）

- **分享卡 artwork**：`PositionShareCard` 的 ROE 主视觉（40）与 `ReceiveAddressShareCard` 的 TESTNET 水印（64）——导出成位图的构图元素，不是界面文字（同设计稿 Type Scale 对图表 SVG 刻度的处理）。原地保留为分享卡内的具名常量并注明原因；分享卡其余文字照常走阶梯。
- **计算字号**：盘口按列宽自适应降字号（`resolveBookFontSize`）、`ProbGauge` 按表盘尺寸等比缩放——算出来的结果不入档，但**基准**取阶梯（盘口行 `caption`、中缝价 `title`、bps `label`）。

## Considered Options

- **只禁 rem 类、任意值照写** — 否。治不了 15 种字号与半像素漂移，一致性问题原样留着。
- **任意值设基线冻结、逐步收敛** — 否。94 + 117 处一次可清，冻结等于把债定成合法。
- **复用 web 的 `FONT_SCALE`** — 否。web 是 rem 档、按桌面密度定，mobile 在 `inlineRem = 14` 下换算出来全是非整数；两壳梯子分开是既有设计决定。
- **改 `inlineRem` 为 16 再用 rem 档** — 否。全仓 rem 派生工具类一次 +14.3%（ADR-0121 决策 1 第 2 条），且与 px 档相比没有收益。
