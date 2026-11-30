---
component: apps/mobile/src/ui/primitives/unread-title/UnreadTitle.tsx#UnreadTitle
---

# UnreadTitle 未读标题

Inbox 行按已读状态渲染标题，沿用 iOS、Android Inbox 画板的未读规则。

## 结构

原生 Text 容纳标题，由调用方设置字号、布局和截断行数。

## 变体

无。

## 状态

- `unread`：true / false

未读使用 700 字重和 `fg`。已读使用 500 字重和 `fg-muted`。

## Props 对应

| 代码                 | 说明                       |
| -------------------- | -------------------------- |
| `unread`             | 控制字重和颜色。           |
| `children`           | 标题内容。                 |
| `className`、`style` | 调用方的布局与字号。       |
| `numberOfLines`      | 传给原生 Text 的截断行数。 |

## Token

- `fg`：未读标题颜色。
- `fg-muted`：已读标题颜色。

## 可访问语义

调用方用 `unreadLabel(unread)` 将「未读」合并进所在行的读屏文案。

## 禁止

- 不用圆点或徽章表达未读。
- 调用方不覆盖标题的字重和颜色。

## 偏差

无独立组件画板。
