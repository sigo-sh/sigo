<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# 状态 · 过期提醒（IOSStateStale）

- 源码：[IOSStateStale.dc.html](../IOSStateStale.dc.html)
- 源码哈希：`sha256:a7890bd910507f16`
- 页面标题：Sigo iOS 过期提醒
- 分组：iOS 状态
- 预览尺寸：390 × 844
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| — | ios | implemented | 0 |

状态截图（`docs/design/export/IOSStateStale/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | `IOSStateStale/default.dark.png` |
| 默认 | light | `IOSStateStale/default.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-subtle`、`--fill-key`、`--line-glass`、`--line-glass-highlight`、`--line-hair`、`--status-done`、`--status-done-dim`、`--surface-canvas`、`--surface-card`、`--surface-glass`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-subtle`、`--fill-key`、`--line-glass`、`--line-glass-highlight`、`--line-hair`、`--status-done`、`--status-done-dim`、`--surface-canvas`、`--surface-card`、`--surface-glass`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- a aria-label=“返回 Inbox” → IOSInbox
  - svg
- svg
- h1 “这个问题已经处理过了”
- p “通知发出后，有人在 MacBook Pro 上答复了。为了不重复执行，这里不再提供回复。”
- section
  - “提醒内容 · 18 分钟前”
  - “把 Android 只读、接管、输入记为未验证项，并推进 done 吗？”
  - “已答复 · MacBook Pro · 6 分钟前”
  - “2 先等我在 Android 上测完”
  - “agent 现在空闲”
  - “sigo · sigo-13”
- a → IOSTerminal “打开终端看最新画面”
- a → IOSInbox “回到 Inbox”

## 文案

### 模板

- “返回 Inbox”
- “这个问题已经处理过了”
- “通知发出后，有人在 MacBook Pro 上答复了。为了不重复执行，这里不再提供回复。”
- “提醒内容 · 18 分钟前”
- “把 Android 只读、接管、输入记为未验证项，并推进 done 吗？”
- “已答复 · MacBook Pro · 6 分钟前”
- “2 先等我在 Android 上测完”
- “agent 现在空闲”
- “sigo · sigo-13”
- “打开终端看最新画面”
- “回到 Inbox”

### 脚本（默认数据与按状态切换的文案）

脚本里没有文案。
