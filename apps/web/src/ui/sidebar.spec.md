---
component: apps/web/src/ui/sidebar.tsx#Sidebar
---

# Sidebar 侧栏

导航侧栏组合件（shadcn sidebar 迁入）：`SidebarProvider` 管开合，`Sidebar` 是面板，内部是分组、菜单行、子菜单。按设计决策 [0055](../../../../docs/design/decisions/0055-desktop-macos-native-style.md) 增加浮起面板和两行行，试样见画板 [DeskShellMac](../../../../docs/design/DeskShellMac.dc.html) 左侧侧栏。

## 结构

- `Sidebar`：面板。`variant="floating"` 时是浮在窗口内的圆角面板：`radius-panel`（16），`elevation-sidebar`（0.5px 细描边 + 柔阴影），支持 `backdrop-filter` 时底换成 `surface-vibrancy` 并加背景模糊与饱和度，不支持时用 `surface-sidebar` 不透明底。`collapsible="none"` 也认 `variant`。
- `SidebarHeader` / `SidebarContent` / `SidebarFooter`：头、可滚动主体、底。
- `SidebarGroup` + `SidebarGroupLabel`：分组和分组标题。
- `SidebarMenuButton`：菜单行，`radius-row`（10）圆角；悬停 `fill-hover`，选中（`isActive`）`fill-selected` 浅灰底，不用强调色。
- `SidebarMenuLines`：两行行的文字块，放在 `size="two-line"` 的按钮最后：第一行名字（body、semibold、截断）+ 右侧时间（caption、`fg-subtle`），第二行最后一句话（label、`fg-muted`、截断）+ 右侧徽标。
- 其余（`SidebarMenuBadge`、`SidebarMenuSub*`、`SidebarRail`、`SidebarTrigger` …）同 shadcn。

## 变体

- `variant`：sidebar（贴边）/ floating（浮起面板，决策 0055）/ inset。
- `SidebarMenuButton size`：default（32）/ sm（28）/ lg（48）/ two-line（50，头像 32 + 两行文字）。

## 状态

- `isActive`：true / false
- `collapsible`：offcanvas / icon / none

选中行是 `fill-selected` 浅灰底加 `font-medium`；icon 折叠时行收成 32 的方块。

## Props 对应

| 画板           | 代码                                   | 说明                                    |
| -------------- | -------------------------------------- | --------------------------------------- |
| `b.current`    | `isActive`                             | 画板 `aria-current`，代码 `data-active` |
| 两行 Bot 行    | `size="two-line"` + `SidebarMenuLines` | 名字、最后一句话、时间、等你处理计数    |
| 浮起半透明侧栏 | `variant="floating"`                   | 材质与阴影见「结构」                    |

## Token

- `surface-sidebar`：贴边侧栏底、浮起面板的不透明退路
- `surface-vibrancy`：浮起面板的半透明材质
- `elevation-sidebar`：浮起面板细描边加柔阴影
- `radius-panel`：浮起面板圆角
- `radius-row`：菜单行圆角
- `fill-selected`：选中行底
- `fill-hover`：悬停行底
- `line-focus`：键盘焦点环
- `fg`：名字
- `fg-muted`：最后一句话
- `fg-subtle`：时间

## 可访问语义

菜单行是 `button`（或 `asChild` 的链接）；两行行的可读名按视觉顺序拼起名字、时间、最后一句话和徽标，徽标里的数字由调用方补读屏后缀（如「个等你处理」）。快捷键只在 `@sigo/keymap` 登记，组件不监听全局按键。

## 禁止

- 选中态不用强调色底（决策 0055）。
- 主区和窗格卡片不用 `surface-vibrancy`，它们保持不透明（决策 0021）。
- 不做液态玻璃折射；macOS 桌面的原生 vibrancy 由 apps/desktop 窗口负责，不在组件里模拟。

## 偏差

画板侧栏行的选中底用一个本地变量，代码直接用 `fill-selected`（决策 0055 定复用，不新增）。
