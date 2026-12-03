---
component: apps/web/src/ui/segmented-toggle-group.tsx#SegmentedToggleGroup
---

# SegmentedToggleGroup 分段切换

单选分段控件：设置行右侧的「舒适 / 紧凑」、窗格标题栏「终端 / 对话」、行内 `$` / `%` 小切换。按设计决策 [0055](../../../../docs/design/decisions/0055-desktop-macos-native-style.md) 改成浅底胶囊里套一个白色滑块，画板见 [PaneCard](../../../../docs/design/PaneCard.dc.html) 标题栏「终端 / 对话」和 [DeskShell](../../../../docs/design/DeskShell.dc.html) 顶栏标签页。

## 结构

- 根（`SegmentedToggleGroup`）：`ToggleGroup` 单选，`rounded-capsule` 胶囊轨道，`fill-regular` 浅底，内边距 2，项间距 2。
- 项（`SegmentedToggleGroupItem`）：`rounded-capsule`，常态 `fg-muted` 文字、透明底；选中是滑块：`surface-popover` 底（web 的 `surface-float`，浅色白、深色抬起一档）加 `elevation-rest` 细环，文字 `fg`。

## 变体

- `segmentSize="xs"`（默认）：项高 18，字号 label，选中 `font-medium`。
- `segmentSize="sm"`：项高 26，字号 body-sm，选中 `font-semibold`。

## 状态

- `value`：当前选中项

选中项是白色滑块；未选中项只有文字。禁用项沿用 `ToggleGroupItem` 的禁用样式。

## Props 对应

| 画板            | 代码          | 说明                                       |
| --------------- | ------------- | ------------------------------------------ |
| `aria-selected` | `value`       | 画板写在每个 tab 上；代码由根的 `value` 定 |
| —               | `segmentSize` | 画板 28 / 22 高的两档分别近似 sm / xs      |

## Token

- `fill-regular`：胶囊轨道底（画板里的胶囊底本地变量即它）
- `surface-popover`：选中滑块底
- `elevation-rest`：选中滑块细环
- `fg`：选中文字
- `fg-muted`：未选中文字

## 可访问语义

Radix `ToggleGroup type="single"`：项是 `role="radio"`，`aria-checked` 表示选中，方向键在项间移动。调用方给根 `aria-label`。

## 禁止

- 选中态不用强调色底（决策 0055：滑块是中性白）。
- 不在调用处改项的圆角或底色。

## 偏差

画板的分段是 `role="tablist"` / `role="tab"`；代码沿用 ToggleGroup 的单选语义，不改成 tab（它切的是同一块内容的视图，不是面板）。
