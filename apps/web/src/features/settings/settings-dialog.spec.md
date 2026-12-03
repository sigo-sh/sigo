---
board: DeskSettingsNav
component: apps/web/src/features/settings/settings-dialog.tsx#DeskSettingsNav
---

# DeskSettingsNav 设置导航

设置弹窗左栏的分区导航。画板 [DeskSettingsNav](../../../../../docs/design/DeskSettingsNav.dc.html)，被 DeskAppearance、DeskDevices 复用；代码由 `SettingsDialog` 放在弹窗左栏、标题「设置」下面。

## 设置弹窗

- 设置叠在工作台上，不是整页。地址里的 `?settings=<分区>` 决定开没开、开哪个分区；路径和其余 search 不变，关掉回到打开前的页面（终端页仍是那个终端）。
- 桌面和 Web 是同一个弹窗（决策 0039）：宽 960、高 680（不超过视口高减 64），圆角 `radius-panel`（决策 0055），内容区 `surface-card` 底、左栏 `surface-card-dim` 底，`elevation-modal` 加 0.5px `line-hair` 细环，背后 `fill-scrim`。内容区按 macOS 系统设置写成 inset grouped：分组是 `fill-regular` 底、圆角 `radius-group`、无阴影，组内行间 0.5px `line-hair`（左缩进 16），组标题 12 / 600 `fg-subtle` 在组上方；按钮、下拉、分段都是胶囊形。
- 左栏宽 208：顶部标题「设置」（body-lg 600），下面是导航；不画分隔线，靠 `surface-card-dim` 底色和内容区分开。
- 右栏：顶部一行分区名（15 / 700）加圆形关闭按钮，不画下边线；下面内容区单独滚动，最大宽 720，内边距 16 / 32 / 32，分组间距 22。
- 窄屏（< sm）撑满视口，左栏改成顶部一行：标题在上，导航横排可横向滚动。
- 改动即时生效，没有保存按钮。Esc、点遮罩、关闭按钮都关掉弹窗，浏览器后退也关掉。
- 入口：侧栏底栏齿轮（默认分区）、人像按钮（账号与设备）、⌘K「设置」、桌面 ⌘,。

## 结构

- 导航：`nav aria-label="设置"`，每项一行（高 30），圆角 `radius-row`（决策 0055），选中项 `fill-selected` 底、`fg` 字、500；其余 `fg-muted`，悬停 `fill-hover`。
- 切分区时保留弹窗和蒙层，只更新分区内容。切换替换当前历史记录，后退直接关掉弹窗。

## 变体

- 有本机环境连接（桌面、本机浏览器）：通用、外观、账号与设备。
- 托管 Web：外观、账号与设备。地址里请求「通用」时回落到「外观」。
- 默认分区：桌面「通用」，浏览器「外观」。

## 状态

- `page`：general / appearance / account / plan
- `platform`：desktop / web

`page`（代码 `section`）选中当前分区。`plan`（套餐与用量，决策 0054）还没实现（SIGO-309）。

## Props 对应

| 画板       | 代码       | 说明                                                               |
| ---------- | ---------- | ------------------------------------------------------------------ |
| `page`     | `section`  | 同义改名：分区由地址里的 `?settings=` 给出                         |
| `platform` | `sections` | 代码直接传这个壳能看到的分区列表（`settingsSections`），不传平台名 |

## Token

- `surface-card`：弹窗内容区底色
- `surface-card-dim`：左栏底色
- `fill-regular`：inset grouped 分组底、胶囊控件底
- `radius-panel`：弹窗圆角 16
- `radius-group`：分组圆角 12
- `elevation-modal`：弹窗阴影
- `fill-scrim`：遮罩
- `fill-selected`：选中项
- `fill-hover`：悬停项
- `fg`：选中项文字、标题
- `fg-muted`：其余项
- `line-hair`：弹窗细环、组内行间线
- `radius-row`：行圆角 10
- `text-body`：行文字 13

## 可访问语义

- 弹窗 `role="dialog"`，可访问名「设置」；关闭按钮「关闭设置」。
- `nav aria-label="设置"`，当前分区 `aria-current="page"`，其余不写 `aria-current`。
- 右栏分区名是 `h2`。

## 禁止

- 不加分组标题或图标；不写字面色值。
- 不在托管 Web 显示「通用」。
- 不在弹窗里再开弹窗；二级内容在右栏里展开。

## 偏差

记在 manifest 的 DeskSettingsNav 条目：

- 画板已按决策 [0055](../../../../../docs/design/decisions/0055-desktop-macos-native-style.md) 改成 macOS 原生风格（行圆角 10、系统字体；设置弹窗圆角 16、inset grouped 分组、胶囊控件），代码仍是旧外观；记在 manifest 偏差「0055 新外观未实现」（SIGO-309）。
- 画板导航还有「快捷键」「通知」两项占位，代码没有这两页（SIGO-143）。
