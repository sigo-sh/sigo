---
status: superseded
date: 2026-10-25
supersedes: []
amends:
  - 0190-design-arbiter-is-ticket-pinned-design-canvas-legacy-mockups-archived
superseded_by:
  - 0193-mobile-design-full-migration-editable-artboards-per-screen
amended_by: []
codified_in: []
---

# 0192. mobile 旧稿以截图底图进 Sigla Design，按需重写为可编辑 artboard

Date: 2026-10-25

## Status

Accepted（2026-10-25，大佬拍板）。

🔴 **Superseded by [ADR-0193](0193-mobile-design-full-migration-editable-artboards-per-screen.md)**（2026-10-25）：「截图底图 + 按需重写」改为全部 mobile 屏迁为可编辑 artboard（一屏一文件、共用 Mobile kit、对齐现行 App），迁完删除底图。本 ADR 的交易页试点是 0193 的起点。

Supersede（部分）[ADR-0190](0190-design-arbiter-is-ticket-pinned-design-canvas-legacy-mockups-archived.md) 决策 2 中「不回填旧稿」一句：mobile 旧稿改为以**截图底图**回填进 canvas（决策 1）。0190 决策 2 的主结论——**已上线的屏，判官是现行代码**——不变；底图不是判官（决策 2）。

延续：判官四元组与 sha256 漂移判据（[ADR-0191](0191-single-design-canvas-by-feature-area-and-artboard-sha-pinning.md) 决策 2）· 一个 canvas、按功能区分页、上 web 下 mobile（0191 决策 1）· mockup 还原契约（ADR-0061）· 旧稿归档在 tag `design-legacy-final`（0190 决策 5）。

## 背景

0190 只迁了 web 的 `jojo/trade`（本来就是 `.dc.html`），mobile 旧稿整体归档，Sigla Design 各页的 mobile 行是空的。

mobile 旧稿是一份完整的可点击原型：`docs/design-system/Sigla/App.html` + `src/` 68 个 JSX 文件（30 个 `screen-*` 主屏，其余为弹层、流程、数据与组件），2026-10-20 最后同步，之后**未再修改**（大佬确认），即 tag `design-legacy-final` 里那份就是最新版。

canvas 的 artboard 只认 `.dc.html`（标记 + `DCLogic`，不能 import、不能脚本生成 UI），JSX 原型不能原样搬，每屏都要重写。全量重写约五六十个 artboard，而多数屏短期不会改版，重写完即开始与代码一起漂移；完全不迁，则 mobile 在 canvas 上没有任何可视参照，两壳并排的对照（0191 的出发点）在 mobile 侧落空。

## 决策

### 1. 全部 mobile 屏以截图底图进 canvas

- 在本地起静态服务跑 tag 里的 `App.html` 原型，用 ego-browser 以原型自带的 402×874 设备尺寸（iPhone 17 Pro）逐屏截图：30 个主屏 + 主要弹层与流程（下单确认、转账、登录 / onboarding、钱包管理、备份恢复等）。
- 每张截图作为一个**图片 artboard** 放进 Sigla Design 对应功能区页的 **mobile 行**：artboard 只含一张上传的截图，`title` 为 `Mobile · <屏名> · 旧稿底图 2026-10-20`，文件名 `mobile-<屏>-legacy.dc.html`。
- 一次铺满，不挑屏。截图用原型自带的模拟数据，不连任何真实账户。

### 2. 底图是参考，不是判官

- 底图 artboard **不进交接**：票面四元组只钉可编辑的 artboard，不钉 `*-legacy.dc.html`。
- 已上线 mobile 屏的判官仍是现行代码 + 其 ADR / 票的裁决（0190 决策 2）。底图与代码不一致时，以代码为准，底图只说明「当时的设计意图」。

### 3. 按需重写：要改版的屏才重写为可编辑 artboard

- 某屏要改版时，把它重写为可编辑的 `.dc.html`（`mobile-<屏>.dc.html`，402×874（与原型同尺寸），根元素 `data-theme="mobile-dark"`，取值全部用 Sigla design system 的 token），放在同页 mobile 行、紧挨着它的底图；改版在可编辑版上做，交接时按四元组钉它。
- 重写完成并被钉住后，底图保留作对照，不删。
- **试点**：交易页（ADR-0117 的判官、最常改的屏）先重写一屏，记下工作量与还原度，再决定是否扩大重写范围（扩大另起票，不另起 ADR）。

## 被否的替代

**全量重写为可编辑 artboard。** 五六十屏的重写，对象大多已上线、短期不改版；重写产物是代码与归档之外的又一份副本，与代码的漂移从写完那刻开始。重写只在改版需要时做（决策 3）。

**维持不迁（0190 原决策）。** mobile 行空着，两壳并排在 mobile 侧没有任何参照；设计师改版 mobile 时要回去翻 tag 里的 JSX 原型跑起来看。截图底图成本低（一次性截图），换来完整的可视参照。

**把整个 React 原型塞进一个 artboard。** canvas 禁止脚本生成 UI、禁止自定义 `window.X` 组件；即便跑得起来，画布上也选不中、改不了任何元素，等于一张会动的截图。

## 后果

- Sigla Design 每页的 mobile 行都有内容，两壳同功能可以上下对照。
- canvas 文件数增加约 60（每屏一个 artboard 文件；截图是上传的 asset，不计入 512 文件上限）。
- 底图不随代码更新，会逐渐过时；它的作用是「改版起点 + 设计意图记录」，不承担判官职责，过时不造成误判。
- 交易页试点给出重写成本的实测数，作为是否扩大重写的依据。

## 迁移

1. 本地跑起 tag 里的原型，列出全部主屏与主要弹层的到达路径（原型用 state 切屏，不是 URL 路由）。
2. ego-browser 按 402×874 逐屏截图，上传为 Sigla Design 的 asset，生成图片 artboard，按功能区放进各页 mobile 行（Trade / Wallet & Account / Explore / Onboarding / Bot）。
3. 交易页试点重写一屏为可编辑 artboard，记录工作量与还原度，回报大佬。

## 相关

- ADR-0061、ADR-0117、ADR-0190、ADR-0191
- Sigla Design canvas：https://claude.ai/artifact/JiFvo67iRhEWjLa6GUh17X
- 旧稿：tag `design-legacy-final` 下 `docs/design-system/Sigla/`
