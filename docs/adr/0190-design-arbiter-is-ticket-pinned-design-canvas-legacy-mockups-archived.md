---
status: accepted
date: 2026-10-25
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0191-single-design-canvas-by-feature-area-and-artboard-sha-pinning
  - 0192-mobile-legacy-mockup-as-screenshot-baseline-rewrite-on-demand
  - 0193-mobile-design-full-migration-editable-artboards-per-screen
  - 0194-design-canvas-read-only-mirror-in-repo
codified_in: []
---

# 0190. 设计稿判官改为交接票钉住的 Design canvas 版本，仓库内旧稿归档出工作区

Date: 2026-10-25

## Status

Accepted（2026-10-25，大佬拍板）。

🟠 **部分 superseded by [ADR-0191](0191-single-design-canvas-by-feature-area-and-artboard-sha-pinning.md)**（2026-10-25）：决策 1 判官改为四元组（加 artboard 文件 sha256，漂移只比 sha256）；决策 4 改为一个「Sigla Design」canvas、按功能区分页两壳并排；决策 6 的落点随之改为 Sigla Design。其余决策不变。

🟠 **部分 superseded by [ADR-0192](0192-mobile-legacy-mockup-as-screenshot-baseline-rewrite-on-demand.md)**（2026-10-25）：决策 2「不回填旧稿」改为 mobile 旧稿以截图底图进 Sigla Design（仅作参考，不是判官），要改版的屏再重写为可编辑 artboard；「已上线的屏判官是现行代码」不变。

🟠 **部分 superseded by [ADR-0193](0193-mobile-design-full-migration-editable-artboards-per-screen.md)**（2026-10-25，同时取代 0192）：mobile 旧稿全量迁为可编辑 artboard；迁移并完成现状对齐的功能区，判官改为票面钉住的 artboard，未对齐前仍以代码为准。

🟠 **部分 superseded by [ADR-0194](0194-design-canvas-read-only-mirror-in-repo.md)**（2026-10-25）：决策 3「仓库不存 `.dc.html`」改为仓库根 `design/` 保留 canvas `project/` 的只读镜像（单向拉取、lock 记 sha256、闸防手改）；`.dc.html` 不再挂 Linear 附件，截图照挂。

Supersede（部分）：

- [ADR-0117](0117-mobile-trade-surface-shape-arbiter-is-the-design-mockup.md) 中判官的**载体**——「mobile 设计稿 = 仓库里的 `screen-trade.jsx`」→ 决策 1 / 2。0117 的主结论（**判官是设计稿**、现货是 perps 能力子集、缺席而非禁用）不动，只换「设计稿」指向的东西。0117 已被 [ADR-0136](0136-mobile-input-primitive-floating-label-steppers-retired-blur-quantization.md) 部分取代的那一面同样不受影响。

延续：mockup 还原契约——token / 组件优先于像素、两轴分治、验收禁 pixel-diff（[ADR-0061](0061-mockup-restoration-contract-tokens-over-pixels.md)，载体换了，契约照旧）· 设计 token 单一真相源与设计系统 artifact 由生成器产出（[ADR-0184](0184-design-tokens-single-source-generated-per-shell.md) 决策 6）· ADR 编号与旧文件不改（[`README.md`](README.md)）。

## 背景

### 设计工具的形态变了

设计稿一直在独立版 Claude Design（claude.ai/design）里画，定稿后由 agent 手工同步进 `docs/design-system/`。独立版 **2026-12-14 关闭**，设计功能并入 Claude，以 Design 类型 Artifact（canvas）的形式存在。canvas 的 artboard 是 `.dc.html`（标记 + `DCLogic` 类），不是旧稿的浏览器内编译 JSX。新稿只能在 canvas 里画——这件事不由本仓库选择，本 ADR 只决定仓库怎么接。

### 仓库里有四份手工同步的设计快照

| 路径 | 内容 | 形态 | 最后同步 |
| --- | --- | --- | --- |
| `docs/design-system/Sigla/` | mobile + pc 主稿，~140 屏，含 `shots/` `scraps/` | JSX 原型（React 18 + Babel standalone），569 文件 21M | 2026-10-20 |
| `docs/design-system/jojo/` | web 交易页稿 | `.dc.html` + 旧版 DS bundle，260 文件 17M | 2026-10-05 |
| `docs/design-system/Mobile.html` / `Web.html` | standalone 打包导出 | 单文件 bundle | — |

问题是同一份「设计意图」同时存在于三处：设计工具里的活稿、仓库里的快照、已实现的代码。快照靠人记得同步，漂移只在出问题后才被发现（0117 本身就记录了一次：注释里的判官路径 `docs/design-system/mockups/Sigla/src/screen-trade.jsx` 已不存在）。

### 判官在两壳都在被引用

0117 写的是 mobile 交易页，但「稿口径不报」已经是两壳通用做法：parity-audit 按 `docs/design-system/Sigla/pc/*.jsx` 判定 web 偏离是否算 bug（ADR-0061 Axis I）。仓库外有 22 处引用（代码注释 ~12、skill 2、`.scratch` PRD 若干），ADR 内 9 处。

## 决策

### 1. 「设计稿」的定义：交接票钉住的 canvas artboard 版本

一张实现票的设计判官 = 票面写明的三元组：

```
canvas：https://claude.ai/artifact/<id>
artboard：project/<path>.dc.html
version：<发布版本 id>
```

两壳同一规则（取代 0117 只说 mobile 的范围）。票面没有三元组的，不存在「设计稿判官」——见决策 2。

实现时 agent 用 Artifact `read` 读该 artboard，比对当前版本 id 与票面钉住的 id：**相同**照稿实现；**不同**说明设计在交接后又改过，停下来问大佬是否纳入本票，不自行择一。

### 2. 已上线的屏：判官是现行代码，不回填旧稿

~140 屏旧稿绝大部分已实现。对它们，真相源就是代码本身加其 ADR / 票的裁决记录，**不**把旧稿重写成 canvas——那会在代码、旧稿之外造出第三份副本。

某屏要改版时，在 canvas 上**重新设计**该屏（以现行代码的截图为起点，而不是以旧稿为起点），交接时按决策 1 钉版本。

例外：**已是 `.dc.html` 的旧稿**（`jojo/trade/`，web 交易页）是可编辑的分层稿，作起点优于截图，迁入 Sigla Web canvas 作为该页基线，见决策 6。JSX 旧稿（`Sigla/`）没有这条路，仍按上一段。

### 3. 仓库不存 `.dc.html`；交接时冻结导出附在票上

canvas 是活稿的唯一位置。仓库不收 canvas 的拷贝：收了就是两份，又回到手工同步。

交接（票进 `ready-for-agent`）时，把钉住版本的 artboard `.dc.html` 与一张渲染截图**作为 Linear 附件**挂到票上。附件是冻结证据，不是可编辑源，不构成第二份真相：

- Artifact `read` 只返回当前版本，历史版本能否按 id 取回尚未验证（见「未决」）；附件保证票关掉多年后仍能复现「当时照的是哪份稿」。
- claude.ai 的设计产品形态半年内已变过一次；附件让判官不依赖单一外部服务的存续。

### 4. canvas 的组织：按壳分两块，按功能区分页

- **Sigla Mobile**、**Sigla Web** 两个 canvas，各自用 `pages` 分功能区（交易 / 预测 / 钱包与账户 / onboarding / explore ……，上限 40 页）。单 canvas 上限 512 文件 / 256 MB，接近上限时按功能区拆出新 canvas，不做一张总图。
- 两个 canvas 都安装 **Sigla design system**（https://claude.ai/artifact/EFqhyUJ6KFvzGNdtxp7KX8）。它按 0184 决策 6 由 `tooling/design-system` 从 `packages/design-tokens` 生成，canvas 里不手改 token。mobile 屏用 token 写标记（RN 组件无法在网页渲染）；web 屏挂载 DS bundle 里的真组件，缺的组件补进生成器，不在 canvas 里手搓。
- **Sigla UI Kit** artifact（9-18 从独立版迁来的 `@sigla/uikit@0.0.3` 快照，web-only、主色仍是 0118 已去掉的海港青）退役，避免新稿误装。

因为 canvas 直接消费 DS token，0061 §1「把 `T.*` / hex 翻译成语义类」的工作量大幅缩小，但契约本身（token 赢、两轴分治、禁 pixel-diff）照旧适用。

### 5. 仓库内旧稿：打 tag 归档，移出工作区

1. 在移除前的最后一个 commit 打 tag `design-legacy-final`。
2. 删除 `docs/design-system/Sigla/`、`docs/design-system/jojo/`、`docs/design-system/Mobile.html`、`docs/design-system/Web.html`（共 ~40 MB）。`docs/design-system/token-migration-map.md` 是文档不是稿，保留。`jojo/trade/` 须等决策 6 迁完再删。
3. 引用的处理：
   - 代码注释、skill：改为指向 tag 的 GitHub permalink（`…/blob/design-legacy-final/docs/design-system/…`）。
   - ADR：**不改**（历史记录，README 约定）。tag 保证其中的路径永远可查。
   - `.scratch/` 冻结 PRD：不改，同理。

### 6. `jojo/trade/` 换装新设计系统后迁入 Sigla Web canvas

`Trade.dc.html`（web 交易页，2026-10-04 版）与 `Input Options.dc.html`（输入框形态探索）迁为 Sigla Web canvas「交易」页的 artboard，作为 web 交易页后续改版的基线。

- **组件**：稿挂载 58 种 `SiglaUikit.*` 组件（旧 UI Kit 命名空间），全部来自 `@sigla/uikit`。先把这 58 种加进 `tooling/design-system` 的打包清单，使 Sigla design system 的 `window.Sigla` 覆盖它们；迁移时 `SiglaUikit.X` → `Sigla.X`。UI Kit 是 `0.0.3` 快照，props 可能与现行源码有出入，替换后逐个核对，不装旧 UI Kit 兜底。
- **图表**：稿内嵌的 TradingView charting library（`chart_library/`，201 文件 12M）**不**进 canvas，图表区换成现行 web 图表的静态截图（上传为 asset）。理由：一是授权是否覆盖第三方平台托管、非员工可取库文件未经核实；二是 canvas 格式禁 `<iframe>` 与脚本生成 UI，而库正是脚本建 iframe 渲染；三是图表外观由代码配置，canvas 里本就不可编辑，设计要定的只是图表区的布局。
- **对齐现状**：稿是 10-04 版，其后实现中的裁决（parity 修正等）未回写进稿。迁入后由 jojo 对照现行页面校一遍，校完才作为基线；校之前不得作为任何票的判官。

## 被否的替代

**把旧稿逐屏重写成 canvas。** ~140 屏的重做，且对象大多已上线——产出的是代码与旧稿之外的第三份副本，还会和代码立即开始漂移。只有要改版的屏才值得在 canvas 上重画（决策 2）。

**旧原型原样发成普通 Artifact、继续作为活稿。** 零改动、原型照常可点，但 JSX 原型仍是仓库内的源、Artifact 只是它的展示壳，设计师（jojo）在新工具里改不了它——两套工具并存，债没消失只是换了地方。作为一次性存档也无必要：git tag 已经是存档。

**把 `.dc.html` 同步进仓库、仓库当真相源。** 设计在 canvas 里改，仓库要么双向同步（冲突无人裁决），要么单向同步（又是今天的手工快照，只是格式换了）。agent 能直接读 canvas，仓库这一跳没有消费者。

**用 Sigla UI Kit 作设计系统。** web-only，没有任何 mobile token；主色停在 0118 之前；token 大半是 Tailwind 内部变量。Sigla design system 源自现行源码、覆盖四个 mode，且已在 0184 里定为生成产物。

**一张总 canvas。** 两壳的屏尺寸、组件来源、设计系统用法都不同，混在一起分页只会让「这屏归哪个壳」变成要猜的事；512 文件上限也会先撞到。

## 后果

- 「照哪份稿」从「仓库里某个可能过期的文件」变成票面上一个可校验的版本号；设计交接后再改，实现侧能发现，不会静默照新稿或旧稿。
- 判官的读取依赖 agent 能访问 claude.ai（当前会话具备，子 Agent 中只有带 Artifact 工具的类型可读）。CI 不读设计稿，不受影响。
- 仓库瘦身 ~40 MB；`docs/design-system/` 只剩文档。
- 交接流程多一步「钉版本 + 挂附件」，落在 Linear 交接模板里，不靠记忆。
- jojo 在新工具里直接改 canvas，不再经过「导出 → agent 同步进仓库」这一跳。

## 迁移

每步可独立合入：

1. **建 canvas**：Sigla Mobile / Sigla Web 两个 canvas 就位并装好 Sigla design system（已有一个空 canvas https://claude.ai/artifact/U8USzERKmzFxkBPa7GQmws，改名为 Sigla Mobile 复用）。
2. **组件 bundle 扩容**：`tooling/design-system` 打包清单加入 `jojo/trade` 用到的 58 种 uikit 组件，重新发布 Sigla design system（决策 6 的前置）。
3. **迁 `jojo/trade`**：换命名空间、图表区换截图、迁入 Sigla Web canvas，jojo 对齐现状（决策 6）。
4. **交接模板**：Linear 票模板加「设计稿」字段（canvas / artboard / version + 附件），`docs/agents/issue-tracker.md` 写明交接与实现两侧各做什么。
5. **路由**：`CLAUDE.md`、各壳 `AGENTS.md`、parity-audit 等 skill 中「读设计稿」的指引改为决策 1 的读法。
6. **归档旧稿**：打 tag、删目录、修代码注释与 skill 引用（决策 5，在第 3 步之后）。ADR-0117 文件头加「部分 superseded by ADR-0190」。不急于 12-14：关闭的是独立版工具，仓库快照不受影响。
7. **退役 Sigla UI Kit**：由大佬在 claude.ai 删除或归档（在第 3 步之后，迁移期间核对 props 仍可参照）。

与 0184 迁移第 4 步（SIGLA-1578，tokens.json 接生成器）并行无依赖。

## 未决

- Artifact 历史版本能否按 version id 读回：能，则决策 3 的附件可降为可选；不能，则附件是复现的唯一途径。落地第 2 步时实测。

## 相关

- ADR-0061、ADR-0117、ADR-0118、ADR-0136、ADR-0184
- Sigla design system：https://claude.ai/artifact/EFqhyUJ6KFvzGNdtxp7KX8
- `tooling/design-system/`（DS artifact 生成器）
