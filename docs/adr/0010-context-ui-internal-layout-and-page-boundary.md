---
status: accepted
date: 2026-06-07
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0049-pure-headless-kernel-jsx-in-shells
codified_in: []
---

# context 包 `ui/` 内部分层约定 + 整页/路由边界澄清

## Status

accepted（2026-06-07，`/grill-with-docs` 会话产出）。**修正 ADR-0007** 中「UI（组件/hooks/pages）随 context 进包」的含糊措辞。

## 决策

### (i) context 包 `ui/` 内部统一分层

每个 context 包的 `ui/` 内按以下子目录组织，**全 context 统一**（spot/vaults/staking/funds/portfolio 新建 `ui/` 时照此）：

- `components/` — 本 context 的复合 React 组件（`*View.tsx`、面板）
- `hooks/` — 消费 hook（订阅 / 状态 / 调下层 application+infrastructure）
- `stores/` — 本 context 的 Zustand store（如 `OrderDraft`），UI 状态，按 ADR-0009「store 按 context 隔离」
- `providers/` — DI / runtime 注入入口（如 `perpsRuntime`）+ React Context Provider；**React Context 对象与其 Provider 同文件，不另设 `context/`**
- `types/` — 跨多个 ui 文件共享、又不属于 domain 的 UI 类型（组件 props / view-model 类型就近 colocate，不强制进此）

**按需建，空目录不强建**：只有 `stores/` 因 `OrderDraft` 已在 CONTEXT.md 立项、且为下单面板必出，允许「蓝图前置」占位；`utils/` 不预建（YAGNI——UI 真正该算的东西按 ADR-0009 归 domain calculator / application service，UI 不裸算）。

### (ii) 整页 / 路由不进 context 包

`ui/` **不含 `pages/`**。整页 = 跨 context 拼装（交易页 = perps 面板 + portfolio 摘要 + account 按钮），归 `apps/web` 薄 shell；这是它「唯一职责」（路由 / 全局 layout / providers 组合）的一部分。

## 为什么（real trade-off）

- **跨 context 铁律（ADR-0007）**：跨 context 只能 import 对方 `index.ts`，物理够不到 internals。一个「页」天然要同时碰多个 context 的内部，因此**不可能**住进任一 context 包——它只能在 `apps/web`。ADR-0007 那句「pages 随 context 进包」与此自相矛盾，本 ADR 改判：context 的 `ui/` 只拥有**自包含子视图**，整页留 app。
- **命名一致性 > 同义词审美**：`ui` vs `presentation` 是纯审美平局，且「React 只准进 ui/」的铁律已用 `ui` 措辞、`account/` 已落地 `ui/`——不为换同义词推翻全仓约定。
- **`context/` 与 `providers/` 合并**：React 的 Context 对象与 Provider 几乎总成对同文件出现，拆两个文件夹徒增跳转，无收益。
- **`utils/` 不预建**：无语义边界的「杂物抽屉」会吸垃圾；且金融算术按 ADR-0009 本就不许待在 `ui/`，合法 UI util 空间窄，按 YAGNI 用到再建。

考虑过的备选：

1. **本约定（采纳）**：`components/hooks/stores/providers/types`，按需建，pages 留 app。
2. **平铺 `ui/`**：文件少时可行，但 perps 已有 7 View + 8 hook + runtime 混在一层，可读性塌方。
3. **照搬旧 `apps/web/modules/perpetuals` 全套**（含 `pages/` `context/` `utils/`）：把 app 层模块范式硬塞进 context 包，与跨 context 铁律冲突（pages）、且带进空抽屉（utils/context）。

## Consequences

- `@sigla/perps/src/ui` 立即按此重构：`components/`（7 View）+ `hooks/`（8 use）+ `providers/`（perpsRuntime）+ `stores/`（待 OrderDraft）+ `types/`。验证：check-types / lint / 177 test 全绿；消费方 `apps/web` 零改动（全走 index barrel）。
- `account/ui`（现平铺、内容少）**不强制回头重构**，待其 ui 长大到该分时照此分。
- 新建 context 的 `ui/` 直接套用本约定。
