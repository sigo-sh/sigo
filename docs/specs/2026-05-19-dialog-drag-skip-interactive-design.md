# uikit Dialog 拖拽避让交互元素设计

- 日期：2026-05-19
- 分支：feature/uikit
- 状态：Draft（待用户评审）

## 1. 目标与边界

### 目标

修复 `@sigla-fe/uikit` `<Dialog>` 在桌面端开启拖拽时，**头部区域内嵌套的交互元素（Checkbox / Button / Label / Input 等）无法点击**的问题。让用户拖拽弹窗的"非交互区域"时窗口跟随移动，但在交互元素上的 pointer 事件正常落到控件本身。

### 背景

当前 uikit Dialog 桌面端默认 `draggable = true`。`useDraggable` 把 `[data-slot="dialog-header"]`（或 `[data-drag-trigger]`）整块当作 drag handle，`onPointerDown` 中无条件 `e.preventDefault()`，导致：

- header 内的任意 checkbox / label / button / input 都收不到原生 click（被 preventDefault 吞掉）
- 即使内容塞在 `DialogDescription`（asChild）里，只要其祖先是 `DialogHeader`，同样失效

实际触发现场：`apps/web/src/modules/perpetuals/components/Settings/PreMatchDialog.tsx`（"盘口提示"弹窗）把订单类型与展示位置的 Checkbox 列表整体塞在 `DialogHeader > DialogDescription` 内，因此**所有 Checkbox 都点不动**（图见用户截图）。

### 边界（不做的事）

- 不改 PreMatchDialog 的布局/语义（内容仍可挂在 DialogHeader / DialogDescription 下）
- 不改 uikit Dialog 的视觉、动画、portal、modal 栈逻辑
- 不引入新的拖拽库（如 react-rnd / @dnd-kit）
- 不改移动端行为（移动端本就 `isDraggable = false`）
- 不调整 `DialogTitle` / `DialogHeader` 的拖拽视觉（保留 `cursor-move select-none`，但仅作"提示"，实际是否能拖由 hit-test 决定）
- 不限制业务侧自定义控件命名 —— 通过黑名单选择器 + 显式 `data-no-drag` 兜底

### 成功标准

1. PreMatchDialog 中 LIMIT / MARKET Checkbox、左/内/不显示 单选 Checkbox 全部可点击切换
2. PreMatchDialog 关闭按钮（DialogDescription 外的 X 按钮）继续可点
3. 在 PreMatchDialog 标题文字 / 标题旁空白处按下并拖动，弹窗可被拖拽（手感与原来一致）
4. 仓库内其它使用 `<Dialog>` 的弹窗拖拽体验无回归（拖动手感不变）
5. uikit 单元测试与 dialog.stories 视觉态无回归

## 2. 关键决策

| # | 决策点 | 选择 | 理由 |
|---|---|---|---|
| 1 | 修在哪一层 | 改 `packages/uikit`（基础组件） | 系统性修复，避免每个调用方都写防御代码；PreMatchDialog 的写法在语义上并非违规 |
| 2 | 拖拽 handle 形态 | 保留 header 整块为 handle（不改），新增**交互元素豁免** | 维持现有拖拽手感（拖标题区两侧空白也能拖），最小回归面 |
| 3 | 豁免机制 | `onPointerDown` 第一步做 hit-test，`closest()` 命中交互元素则 `return`（不开始拖拽、不 preventDefault） | 让原生事件正常冒泡到控件 |
| 4 | 交互元素识别 | 标签名黑名单 + ARIA role 黑名单 + `[data-no-drag]` 显式标注 | 标签名兜常见 HTML 控件，role 兜自研控件（uikit Checkbox 是 Radix 实现，原生是 `<button role="checkbox">`），`data-no-drag` 是逃生舱 |
| 5 | 是否仍调用 `e.preventDefault()` | 仅在确认进入拖拽路径后调用 | 命中豁免时不能再吞事件 |

## 3. 实现方案

### 3.1 修改文件清单

| 文件 | 修改内容 |
|---|---|
| `packages/uikit/src/hooks/use-draggable.ts` | `onPointerDown` 内新增 hit-test 守卫 |

仅一处改动，零调用方迁移。

### 3.2 核心改动（伪代码）

`packages/uikit/src/hooks/use-draggable.ts`：

```ts
// 选择器抽到模块顶部常量
const INTERACTIVE_SELECTOR = [
  "button",
  "input",
  "textarea",
  "select",
  "a[href]",
  "label",
  "[role='button']",
  "[role='checkbox']",
  "[role='switch']",
  "[role='radio']",
  "[role='tab']",
  "[role='menuitem']",
  "[role='option']",
  "[role='slider']",
  "[role='spinbutton']",
  "[role='textbox']",
  "[contenteditable='true']",
  "[data-no-drag]",
].join(",");

const onPointerDown = (e: PointerEvent) => {
  if (e.button !== 0) return;

  // 新增：命中交互元素则跳过拖拽，让事件正常落到控件
  const target = e.target as Element | null;
  if (target?.closest(INTERACTIVE_SELECTOR)) return;

  e.preventDefault();
  // ...原有逻辑
};
```

**说明**：

- `closest` 会沿祖先链一直找到 handle 本身，但 handle 不会匹配上述选择器，所以不会误伤
- `[role='checkbox']` 覆盖 uikit `Checkbox`（基于 Radix `CheckboxPrimitive.Root`，渲染为 `<button role="checkbox">`）
- 拖动空白区域（仅 header 自身或 title 文本节点）依然进入拖拽路径
- 黑名单未覆盖的极少数自研控件，业务侧加 `data-no-drag` 即可豁免

### 3.3 不需要改动的地方

- `DialogHeader` 的 `cursor-move select-none` 保留：拖动空白区时仍是 move 光标；按在 checkbox 上 hover 光标已被控件自身覆盖
- `DialogTitle` 的 `data-drag-trigger` 与 `cursor-move` 保留：title 文本仍是首选拖拽热区
- `PreMatchDialog.tsx` 不动

## 4. 验证

### 4.1 手动验证

1. `pnpm -F web dev` 起站点
2. 打开"设置 → Taker单预成交盘口提示" 旁的"盘口提示"弹窗
3. 点击 LIMIT / MARKET checkbox → 应能切换勾选状态
4. 点击 左 / 内 / 不显示 单选 checkbox → 应能切换
5. 点击右上角 X → 应能关闭弹窗
6. 在标题"盘口提示"文字处按住并拖动 → 弹窗跟随移动
7. 在标题与内容之间的空白处按住并拖动 → 弹窗跟随移动
8. 抽查其他使用 Dialog 的弹窗（例如订单确认、平仓弹窗）拖拽与点击均正常

### 4.2 自动化验证

- `pnpm -F @sigla-fe/uikit test`（如有相关单测）
- `pnpm -F web check-types`
- `pnpm lint-staged`（仅扫暂存）

### 4.3 不做的验证

- 不跑全仓库 `pnpm lint` / `pnpm format`（按项目约定）

## 5. 风险与回滚

### 5.1 风险

| 风险 | 影响 | 缓解 |
|---|---|---|
| 现有弹窗依赖"在 button/input 上按下也能拖动"的隐式行为 | 拖拽手感变化 | 黑名单仅豁免**确实是交互元素**的标签/role，正常用户不应在交互元素上发起拖拽。需通过手动回归覆盖主要弹窗 |
| 自研控件未带 ARIA role 又非 native 控件 | 仍然不能点 | 业务侧加 `data-no-drag`，文档同步说明 |
| `closest` 性能 | 单次 pointerdown 调用，可忽略 | 无需缓存 |

### 5.2 回滚

回滚只需 revert `use-draggable.ts` 的 hit-test 守卫，无 schema / 状态迁移。

## 6. 未来工作（不在本次范围）

- 评估是否在 `DialogHeader` 上提供 `dragHandle="title-only" | "header" | "none"` 显式开关（如果方案 2 暴露出更多 edge case 再做）
- 考虑把"按到内容区拖也能拖"作为可选行为（当前用户不需要）
