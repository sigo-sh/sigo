---
status: accepted
date: 2026-10-25
supersedes:
  - 0192-mobile-legacy-mockup-as-screenshot-baseline-rewrite-on-demand
amends:
  - 0190-design-arbiter-is-ticket-pinned-design-canvas-legacy-mockups-archived
superseded_by: []
amended_by: []
codified_in: []
---

# 0193. mobile 设计稿全量迁为可编辑 artboard：一屏一文件、共用 Mobile kit、对齐现行 App 后删底图

Date: 2026-10-25

## Status

Accepted（2026-10-25，大佬拍板）。

Supersede：

- [ADR-0192](0192-mobile-legacy-mockup-as-screenshot-baseline-rewrite-on-demand.md) **全部**：「截图底图 + 按需重写」→ 全量迁为可编辑 artboard（决策 1），迁完删除底图（决策 5）。0192 的交易页试点是本 ADR 的起点。
- [ADR-0190](0190-design-arbiter-is-ticket-pinned-design-canvas-legacy-mockups-archived.md) 决策 2 中「已上线的屏，判官是现行代码」对 mobile 的适用范围：迁移并完成现状对齐（决策 4）的屏，判官改为票面钉住的 artboard；未对齐前仍以代码为准。

延续：一个 canvas、按功能区分页、上 web 下 mobile（[ADR-0191](0191-single-design-canvas-by-feature-area-and-artboard-sha-pinning.md) 决策 1）· 判官四元组与 sha256 漂移判据（0191 决策 2）· token 单一真相源，canvas 只用设计系统 token（[ADR-0184](0184-design-tokens-single-source-generated-per-shell.md)）· mockup 还原契约（ADR-0061）· 旧稿归档在 tag `design-legacy-final`（0190 决策 5）。

## 背景

0192 把 mobile 旧稿以截图底图铺进 canvas，只在改版时重写。落地后暴露两点：

- **截图不是设计稿。** 底图能看不能改、不能交接；jojo 改 mobile 时仍要从零画，旧稿的结构没有被继承。
- **按需重写会长期并存两种表示。** 同一屏在 canvas 里既有截图又有可编辑版，或只有截图，读稿的人每次都要判断「这屏现在以哪份为准」——这正是要消除的技术债。

交易页试点（`mobile-trade-perp.dc.html`）证明：旧原型的结构能高度还原为 `.dc.html`，样式换成设计系统 mobile token 后与现行 App 一致，屏内状态（Long / Short、市场切换）可交互。剩下的问题是规模（约 52 屏）与一致性（多人多次手写容易走样），以及旧稿停在 2026-10-20、之后的实现裁决没有回写。

## 决策

### 1. 全部 mobile 屏迁为可编辑 artboard，一屏一文件

- 范围：tag `design-legacy-final` 里 mobile 原型的全部主屏、弹层与流程屏（0192 截图清单的 52 屏）。
- **一屏（或一个弹层）一个 artboard**，文件名 `mobile-<屏>.dc.html`、弹层 `mobile-<屏>-sheet-<名>.dc.html`，402×874，放在对应功能区页的 mobile 行。
- 不按流程合并成多屏大文件：判官钉的是 artboard 文件的 sha256（0191 决策 2），一个文件装多屏会让改其中一屏误报整组漂移。
- 屏内状态（标签切换、开关、多空）写在本屏 `DCLogic` 里；**屏与屏之间用 `<a href="mobile-<目标>.dc.html">` 串联**，在 canvas 的 Play 模式里构成完整可点的原型。跨功能区页的跳转同样用链接（同一 canvas 内有效）。
- 每屏根元素写 `data-theme`，并声明一个 `theme` 调节项（`mobile-dark` / `mobile-light`），两档都要能看。

### 2. 共用部件做成 Mobile kit，命名对齐 `apps/mobile/src/ui`

- canvas 新增「Mobile kit」页，每个共用部件一个 artboard，各屏用 `<dc-import>` 引用，不在屏里手抄。
- 部件**名称与 `apps/mobile/src/ui` 的原语一一对应**（如 `Button`、`IconButton`、`Input` / `Field`、`Segmented`、`LineTabs`、`PillTabs`、`Toggle`、`Checkbox`、`Tag`、`Chip`、`Row`、`SettingsRow`、`Header`、`BackButton`、`SheetHeader`、`BottomActionBar`、`SideToggle`、`PercentSlider`、底部导航），尺寸档、圆角派生（`radiusForHeight`）与 `apps/mobile` 一致。设计稿里叫什么，代码里就找什么，交接零翻译。
- 页面级与业务级布局（盘口、下单表单、持仓卡）留在屏 artboard 的标记里，不进 kit——kit 只收跨屏复用的原语。

### 3. 样式只用设计系统 token

- 颜色、圆角、字号全部取 Sigla design system 的 token（`var(--background)`、`var(--card)`、`var(--surface-2)`、`var(--long-fill)`、`var(--on-fill)`、`var(--rad-*)` 等），不写死色值，不沿用旧原型的 `T.*` / 写死 hex。
- 旧原型与设计系统取值不同（如旧品牌青色涨色）时，**以设计系统为准**——它与现行 App 同源（ADR-0184）。

### 4. 结构照旧原型，内容对齐现行 App

- 每屏迁移时，用模拟器截取现行 mobile App 对应屏（`verify-mobile` / agent-device），与旧原型逐项对照。
- 一致：照迁。不一致：记入该功能区的差异清单（屏 · 差异 · 旧稿 · 现行 App），由大佬 / jojo 裁决：
  - 设计意图对 → 稿保持，开一张 Linear 票改代码；
  - 代码对 → 改稿。
- 一个功能区的差异全部裁决完，该区的 artboard 才可作为判官钉进票里；之前仍以代码为准（0190 决策 2）。

### 5. 迁完即删底图，不留两份

- 某功能区迁移并对齐完成后，删除该区全部 `mobile-*-legacy.dc.html` 及其截图 asset；交易页试点文件由正式的 `mobile-trade-perp.dc.html` 取代（同名覆盖，不另留）。
- 全部功能区完成后，canvas 的 mobile 行只剩可编辑 artboard。旧稿的历史版本只在 tag `design-legacy-final` 里查。

## 被否的替代

**维持 0192（底图 + 按需重写）。** 同一屏长期并存截图与可编辑两种表示，读稿要先判断以哪份为准；没有被重写的屏永远不能交接。正是本 ADR 要消除的状态。

**按流程合并为多屏大 artboard（如 web-trade 那样一个文件一整页）。** 与 sha256 钉稿冲突：改一屏，整组的票误报漂移；单文件过大（web-trade 586 KB）也拖慢编辑器。

**只照旧原型迁，不对齐现行 App。** 等于把 2026-10-20 之后已被实现推翻的设计重新立为判官，是新的技术债。

**把原 React 原型原样发成普通 Artifact 作「可交互稿」。** 能点不能改、样式是旧 UI Kit、不能钉进票里，替代不了设计稿；迁移完成后 canvas 里的链接串联已提供可点的原型。

**共用部件不抽、各屏手写。** 52 屏各抄一份按钮 / 输入框，必然走样，改一处要改 52 处。

## 后果

- canvas 的 mobile 行成为可编辑、可交互、可交接的唯一 mobile 设计稿；jojo 改 mobile 在 canvas 上直接改。
- Mobile kit 与 `apps/mobile/src/ui` 同名对照，设计与实现之间不再需要翻译表。
- 迁移期间产生一份 mobile「稿 vs 现行 App」差异清单与若干改代码的票；裁决成本落在大佬 / jojo。
- canvas 文件数约 web 2 + mobile 52 + kit ~20 + 设计系统 7 ≈ 80，远低于 512 上限。
- 迁完删除 52 个底图 artboard 与其 asset；0192 的产物不留残余。

## 迁移

1. **Mobile kit**：约 20 个部件 artboard，大佬 / jojo 过目。
2. **交易功能区**（13 屏，含弹层）：用 kit 迁移、串链接、对照现行 App、出差异清单。**完成后停下来由大佬 / jojo 验收整套方法**，再继续。
3. **其余功能区**：钱包与账户（26）、Explore（9）、新手引导（3）、Bot（1）。各区互相独立，可并行（多 agent 并行需大佬明确同意）。
4. **差异裁决**：逐区裁决，改代码的开 Linear 票。
5. **清理**：逐区删除底图 artboard 与 asset；`docs/agents/issue-tracker.md`「设计稿交接与读取」补 mobile 说明（对齐完成的区才可钉）。

每屏完成标准：Play 模式实际看过渲染与两档主题、点过屏内交互与链接、与现行 App 截图对过。

## 相关

- ADR-0061、ADR-0117、ADR-0184、ADR-0190、ADR-0191、ADR-0192
- Sigla Design canvas：https://claude.ai/artifact/JiFvo67iRhEWjLa6GUh17X
- `apps/mobile/src/ui`（Mobile kit 的命名与尺寸来源）
