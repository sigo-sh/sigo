---
status: accepted
date: 2026-10-25
supersedes: []
amends:
  - 0190-design-arbiter-is-ticket-pinned-design-canvas-legacy-mockups-archived
superseded_by: []
amended_by: []
codified_in: []
---

# 0191. 设计稿合为一个 canvas、按功能区分页两壳并排；票面钉 artboard 文件 sha256

Date: 2026-10-25

## Status

Accepted（2026-10-25，大佬拍板）。

Supersede（部分）[ADR-0190](0190-design-arbiter-is-ticket-pinned-design-canvas-legacy-mockups-archived.md)：

- 决策 1 的**判官三元组**：canvas / artboard / version → canvas / artboard / version / **sha256**，漂移判据从 version 换成 sha256（决策 2）。
- 决策 4 的**组织方式**：「Sigla Mobile、Sigla Web 两个 canvas」→ 一个「Sigla Design」canvas（决策 1）。
- 决策 6 的**落点**：`jojo/trade` 迁入的 canvas 由 Sigla Web 改为 Sigla Design（同一个 artifact 改名，内容不动）。
- 「被否的替代」里「一张总 canvas」一条：否决理由不成立，见下「背景」。

0190 其余决策（已上线屏判官是现行代码、仓库不存 `.dc.html`、交接附冻结导出、旧稿归档、Sigla design system、图表用截图）不动。

## 背景

### 按壳分开的理由站不住

0190 否掉「一张总 canvas」的三条理由，落地后逐条看：

| 0190 的理由 | 实际 |
| --- | --- |
| 两壳屏尺寸、设计系统用法不同 | 主题由每个 artboard 根元素的 `data-theme` 决定（`web-dark` / `mobile-dark`），组件挂载与否也是 artboard 自己的事，互不干扰 |
| 混在一起「这屏归哪个壳」要猜 | 每页固定两行：上 web、下 mobile；artboard 的 `title` 带壳名 |
| 512 文件上限会先撞到 | ~140 屏 + 设计系统 7 个文件，远不到上限；接近时按功能区拆出新 canvas（0190 已有此兜底） |

反过来，分开有实打实的代价：

- **设计的单位是功能，不是壳。** 两壳共用同一套内核、术语与交易口径（CLAUDE.md「两个可部署壳……共享同一套 React-free 业务内核」），同一功能要两壳一起设计、保持一致。分两个 canvas，两壳的同一功能只能隔着链接对照。
- **原型链接只在 canvas 内有效。** artboard 之间的 `<a href>` 跳转不跨 canvas，跨壳流程连不起来。
- **设计系统每次升级要装两遍。**

### 钉 version 会误报

canvas 的 version id 是**整个 canvas** 的：任一 artboard、任一页、甚至只挪一下位置，版本都会变。按 0190 决策 1「当前版本 ≠ 票面版本就停下来问」，改 Explore 页会让所有 Trade 票误报「稿改过了」；canvas 越大误报越多，合成一个 canvas 后更明显。判据要落到**单个 artboard 文件**上。

## 决策

### 1. 一个 canvas：「Sigla Design」，按功能区分页，两壳并排

- 页 = 功能区：`Trade` / `Wallet & Account` / `Explore` / `Onboarding` / `Bot`（Bot 只有 mobile 行，见「Sigla Bot 只在 mobile」）。上限 40 页。
- 每页两行：**上 web、下 mobile**，同一功能的两壳稿上下对齐。artboard `title` 以壳名开头（`Web · Trade`、`Mobile · Trade`），文件名同样带前缀（`web-trade.dc.html`、`mobile-trade.dc.html`）。
- 每个 artboard 根元素写 `data-theme`（web 屏 `web-dark` / `web-light`，mobile 屏 `mobile-dark` / `mobile-light`）。mobile 屏尺寸 390×844，web 屏为 PAGE（`expand: "fill"`，宽 1440）。
- 设计系统只装一次（Sigla design system，folder `sigla`）。
- 复用现有 Sigla Web artifact（https://claude.ai/artifact/JiFvo67iRhEWjLa6GUh17X）改名为 Sigla Design；空的 Sigla Mobile（https://claude.ai/artifact/U8USzERKmzFxkBPa7GQmws）删除。
- 接近 512 文件时，按功能区整页拆到新 canvas，仍是两壳并排，不按壳拆。

### 2. 票面钉 artboard 的 sha256，漂移只比这个文件

判官改为四元组：

```
canvas：https://claude.ai/artifact/<id>
artboard：project/<path>.dc.html
version：<交接时的发布版本 id>
sha256：<交接时该 artboard 文件的 sha256>
```

- `sha256` 取自 Artifact `read` 该文件时工具返回的值，交接时照抄进票面。
- 实现时读该 artboard，比对 sha256：**相同**照稿实现；**不同**才停下来问大佬是否纳入本票。version 不再作为漂移判据，只作冻结导出（0190 决策 3）的出处标注。
- artboard 被改名或删除（读不到）同样视为漂移，停下来问。

## 被否的替代

**维持两个 canvas。** 见「背景」：分开的理由在 artboard 级 `data-theme` 下不成立，代价（跨壳对照、原型链接、DS 装两遍）是实打实的。

**按功能区拆成多个 canvas。** 每个 canvas 都两壳并排，但现在 ~140 屏远未到上限，拆开只增加链接与 DS 安装的份数。保留为接近上限时的扩展方式（决策 1 末条）。

**继续钉 version，靠人判断是不是误报。** 误报率随 canvas 增大而上升，判断成本落在每张票上；sha256 由工具直接给出，零额外成本。

## 后果

- 同一功能的两壳稿永远在同一页上下对齐，跨壳不一致在设计阶段就能看见。
- 交接多抄一个 sha256；实现侧的漂移检查从「整个 canvas 有没有变」收窄到「这张稿有没有变」，误报消失。
- 设计系统升级只装一次。
- canvas 内文件数增长更快（两壳合计），以决策 1 末条兜底。

## 迁移

1. Sigla Web 改名为 Sigla Design：改 `canvas.json` 的 `title`，`pages` 加 `bot`；现有两个 artboard 改名为 `web-trade.dc.html`、`web-input-options.dc.html`，`title` 加 `Web · ` 前缀，留在 Trade 页 web 行。
2. 删除空的 Sigla Mobile canvas（大佬确认后执行）。
3. ADR-0190 文件头加「部分 superseded by ADR-0191」；0190 迁移步骤 4（交接模板）按本 ADR 的四元组写。

## 相关

- ADR-0190、ADR-0117
- Sigla Design canvas：https://claude.ai/artifact/JiFvo67iRhEWjLa6GUh17X
