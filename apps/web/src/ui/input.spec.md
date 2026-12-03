---
component: apps/web/src/ui/input.tsx#Input
---

# Input 输入框

单行文本输入：侧栏搜索、设置表单、对话框里的字段。按设计决策 [0055](../../../../docs/design/decisions/0055-desktop-macos-native-style.md) 改成胶囊形，试样见画板 [DeskShellMac](../../../../docs/design/DeskShellMac.dc.html) 侧栏搜索框。

## 结构

- 包装（有 `label` / `hint` / `error` 时）：纵向 flex，标签、输入井、提示或错误。
- 输入井：`rounded-full` 胶囊，`fill-regular` 底加 `line-well` 细边；聚焦只把边提亮到 `line-well-focus`，不画彩色 ring。左图标（`leftIcon`，`fg-muted`）、`input`、右侧附加（`suffix`）。
- 尺寸：`xs` 高 16、`sm` 高 26、`md` 高 40、`lg` 高 44；胶囊形左右内边距 10 / 16 / 20。

## 变体

- `variant`：default / inside / order（同一口凹井）/ bare（无底无边、方角，嵌在别的容器里用）。
- `align`：left / center。

## 状态

- `disabled`：true / false
- `error`：有 / 无

出错时边变 `danger`，`inside` 变体底叠 `danger` 10% 淡染，错误文字 `role="alert"`。禁用时井 50% 不透明。

## Props 对应

| 画板 | 代码      | 说明                                |
| ---- | --------- | ----------------------------------- |
| —    | `variant` | 无画板；画板搜索框对应 default + md |

## Token

- `fill-regular`：井底、自动填充底
- `line-well`：井边
- `line-well-focus`：聚焦边
- `danger`：出错边、错误文字
- `fg`：输入文字
- `fg-muted`：占位、标签、提示、左图标

## 可访问语义

`label` 用 `htmlFor` 关联；提示或错误经 `aria-describedby` 关联，出错时 `aria-invalid`。无可见标签时调用方传 `aria-label`。

## 禁止

- 聚焦不画彩色 ring。
- 不在调用处用 `rounded-*` 改回方角；多行输入用 `Textarea`，不拿 Input 撑高。

## 偏差

画板搜索框圆角 9（`fill-regular` 底、无描边）；代码统一胶囊形并保留 `line-well` 细边，跟决策 0055「输入框统一胶囊形」一致，画板随后续画板改造段对齐。
