---
board: DeskSettingsNav
component: apps/web/src/features/settings/settings-shell.tsx#DeskSettingsNav
---

# DeskSettingsNav 设置导航

设置页左侧的导航：返回链接和各设置分区。画板 [DeskSettingsNav](../../../../../docs/design/DeskSettingsNav.dc.html)，被 DeskAppearance、DeskDevices 复用；代码由 `SettingsShell` 放在设置整页左侧。

## 结构

- 根：`aside`，宽 220–240，内边距左右 8，`surface-ground` 底，右边一条 `line-hair`。
- 顶部 44：桌面画窗口按钮位（拖动区），Web 留空。
- 返回链接：图标加「返回工作台」（Web 写「全部终端」），`fg-muted`，下方留 10。
- 导航：`nav aria-label="设置"`，每项一行，圆角 `radius-control`，选中项 `fill-selected` 底、`fg` 字、500；其余 `fg-muted`，悬停 `fill-hover`。

## 变体

- `platform=desktop`：通用、外观、账号与设备。
- `platform=web`：没有「通用」（core 选择只属于桌面）。

## 状态

- `page`：general / appearance / account
- `platform`：desktop / web

`page`（代码 `section`）选中当前分区。

## Props 对应

| 画板       | 代码       | 说明                                               |
| ---------- | ---------- | -------------------------------------------------- |
| `page`     | `section`  | 同义改名：设置分区由路由 `/settings/$section` 给出 |
| `platform` | `platform` | 同名同义                                           |

## Token

- `surface-ground`：导航底色
- `fill-selected`：选中项
- `fill-hover`：悬停项
- `fg`：选中项文字
- `fg-muted`：其余项、返回链接
- `line-hair`：右边线
- `radius-control`：行圆角 6
- `text-body`：行文字 13

## 可访问语义

- `nav aria-label="设置"`，当前页 `aria-current="page"`，其余不写 `aria-current`。
- 返回链接是普通链接，图标 `aria-hidden`。

## 禁止

- 不加分组标题或图标；不写字面色值。
- 不在 Web 显示「通用」。

## 偏差

记在 manifest 的 DeskSettingsNav 条目（SIGO-137）：

- 画板导航还有「快捷键」「通知」两项占位，代码没有这两页。
- 代码底色是 `surface-sidebar`、行高 30，画板是 `surface-ground`、返回链接高 26；`surface-sidebar` 在基础规范里已标废弃。
