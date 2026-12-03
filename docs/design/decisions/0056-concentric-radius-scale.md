---
id: 0056
title: 桌面圆角收成同心档位
group: 视觉
date: 2026-12
---

# 0056 桌面圆角收成同心档位

> 2026-12-03 大佬定：按 Apple 风格系统性统一圆角，不保留旧档位。

## 背景

[0055](./0055-desktop-macos-native-style.md) 改成 macOS 风格后，web 圆角有 9 档（mark 5、control 6、overlay-item 7、row 10、container 10、group 12、surface 12、pane 14、panel 16），有几处不统一：

- 有重复档：row 和 container 都是 10，group 和 surface 都是 12。
- 同类元素圆角不同：弹窗在画板里是 16、在代码里是 12；卡片有 16、14、12、10 四种；侧栏是 16，旁边并排的终端卡片却是 14。
- 方块标记不分大小，都是 6：20px 和 32px 的方块用同一个圆角，大方块看起来偏方。
- 画板里 `999px`、`20px`、`24px` 等直接写数值，检查拦不住。代码里 `rounded-control`（6）同时用在按钮、输入框、行和方块上，0055 要求的胶囊控件只做了一部分。

## 决定

Desktop / Web 只保留下面 7 档，代码和画板都写 token：

| 档位      | 值    | 用在哪                                                                    |
| --------- | ----- | ------------------------------------------------------------------------- |
| `panel`   | 16    | 窗口里浮起的表面：侧栏、主页面板、终端卡片、弹窗、sheet、命令面板         |
| `card`    | 12    | 表面里的卡片和分组：内容卡片、inset grouped、菜单、下拉、浮层、toast      |
| `row`     | 10    | 面板里的行（panel − 6）：侧栏行、列表行、选中浅灰底                       |
| `inner`   | 6     | 卡片里的块（card − 6）：菜单行、代码块、缩略图、键帽、行内代码            |
| `bubble`  | 24    | 消息气泡和消息输入框：单行时浏览器把圆角限到 h/2，就是胶囊；换行后保持 24 |
| `tile`    | 22.5% | 方块标记：Space 方块、图标底、复选框、验证码格，按边长取比例              |
| `capsule` | h/2   | 固定高度的控件和圆形标记：按钮、分段、输入框、下拉、角标、头像、状态点    |

规则：

1. **同心**：从外层到内层，圆角减去内边距，统一取 6。菜单和列表分组的内边距也定为 6，菜单行的圆角就是 12 − 6 = 6。
2. **同级同档**：并排或叠在一起的同级表面用同一档，所以终端卡片改成 16，和侧栏一样。内容卡片（Bot 决策卡、暂停卡）是表面里的卡片，从 16 降到 12。
3. **固定高度就用胶囊**：按钮不再提供圆角变体（删掉 Button 的 `radius` 和 Badge 的 `rounded`），输入框、下拉、标签页、分段、开关、分页、日历日期格都用胶囊。只有多行文本框（Textarea）用 `card`。
4. **只用 token**：主题里先清空 Tailwind 默认的圆角档（`--radius-*: initial`），`rounded-lg`、`rounded`、`rounded-full` 都不生效，只能用上表的名字。`tokens.test.ts` 扫描 `apps/web/src`，出现不在表里的圆角类就报错。Desk 样式表的画板由 `design:check` 的 `literal-radii` 检查，写字面圆角就报错。

## 理由

- Apple 的圆角体系就是同心圆角加胶囊控件。macOS 和 iOS 的嵌套容器按「外圆角 − 内边距」逐层递减，控件高度固定就用胶囊。照这个规则，每档都能从结构推出来，不用每次凭感觉挑数值。
- 方块标记按 22.5% 取圆角，和 App 图标的比例一样，大小方块看起来是同一个形状。百分比圆角放在正方形上就是正圆角，一个 token 覆盖所有尺寸。
- 名字写的是层级（panel、card、row、inner），不是组件名，新组件对照层级就能选档。

## 影响

- token 源：`packages/design-tokens/src/rules.ts` 的 `WEB_RADIUS`、`TILE_RADIUS`、`CAPSULE_RADIUS`、`CONCENTRIC_INSET`。删掉 `OVERLAY_ROW_INSET`。
- 组件库：全部 `rounded-*` 按上表迁移；Button、Badge 删掉圆角变体；浮层 `panel` 变体改成 `card`。
- 画板：全部 Desk / Web 画板换成新 token。基础规范画板的圆角节和 Desktop / Web 规则同步更新。菜单内边距从 4 / 5 改为 6。TerminalViewport、TerminalKeyboardAccess 的终端区按 0055 修订改成贴边。
- iOS / Android 圆角（`RADIUS`、`IOS_METRICS`）不在本决策范围内。共享组件画板 RequestCard 的 iOS 分支暂时保留系统数值，登记在 `tooling/design/src/literal-radii.ts` 的 `IOS_BRANCH_LITERALS`，等 iOS 圆角 token 化后删除。

## 修订

（无）
