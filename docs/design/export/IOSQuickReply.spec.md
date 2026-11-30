<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · 快速回复（IOSQuickReply）

- 源码：[IOSQuickReply.dc.html](../IOSQuickReply.dc.html)
- 源码哈希：`sha256:4ad4b637b5a14336`
- 页面标题：Sigo iOS 快速回复
- 分组：iOS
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

状态截图（`docs/design/export/IOSQuickReply/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | `IOSQuickReply/default.dark.png` |
| 默认 | light | `IOSQuickReply/default.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--fg`、`--fg-on-accent`、`--fg-subtle`、`--fg-terminal`、`--fg-terminal-dim`、`--fill-key`、`--line-glass`、`--line-hair`、`--status-attention`、`--surface-canvas`、`--surface-card`、`--surface-menu`、`--surface-terminal`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-subtle`、`--fg-terminal`、`--fg-terminal-dim`、`--fill-key`、`--fill-key-active`、`--line-glass`、`--line-hair`、`--status-attention`、`--status-done`、`--surface-canvas`、`--surface-card`、`--surface-menu`、`--surface-terminal`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- “Inbox”
- section aria-label=“快速回复 SIGO-13 收尾”
  - header
    - “SIGO-13 收尾”
    - “MacBook Pro · 等了 4 分钟”
    - a → IOSTerminal “完整终端”
  - pre
    - “准备在 Multica 勾选 SIGO-13 验收。Android 只验到配对页，只读 / 接管 / 输入未在真机实测。”
    - “?”
    - “把它们记为「未验证项」并推进 done 吗？”
    - “❯ 1 记为未验证，推进 done”
    - “2 先等我在 Android 上测完”
    - “3 其他回复…”
  - div role=“toolbar” aria-label=“发送按键”
    - 逐项 `{{keys}}` 为 `k`
      - button aria-label=“{{k.label}}” type=“button” “{{k.glyph}}”
  - label “回复”
  - input type=“text” placeholder=“或者写一句回复…”
  - button aria-label=“发送” type=“button”
    - svg
  - p “按下即从这台 iPhone 送达。MacBook Pro 上会显示是谁回复的。”
- nav aria-label=“更多操作”
  - 逐项 `{{menu}}` 为 `m`
    - button type=“button”
      - “{{m.label}}”
      - svg

## 文案

### 模板

- “Inbox”
- “快速回复 SIGO-13 收尾”
- “SIGO-13 收尾”
- “MacBook Pro · 等了 4 分钟”
- “完整终端”
- “准备在 Multica 勾选 SIGO-13 验收。Android 只验到配对页，只读 / 接管 / 输入未在真机实测。”
- “?”
- “把它们记为「未验证项」并推进 done 吗？”
- “❯ 1 记为未验证，推进 done”
- “2 先等我在 Android 上测完”
- “3 其他回复…”
- “发送按键”
- “回复”
- “或者写一句回复…”
- “发送”
- “按下即从这台 iPhone 送达。MacBook Pro 上会显示是谁回复的。”
- “更多操作”

### 脚本（默认数据与按状态切换的文案）

- “按 1”
- “按 2”
- “按 3”
- “回车”
- “Esc”
- “标记已读”
- “M4 12.5l5 5L20 6.5”
- “1 小时后提醒”
- “M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z”
- “在 Space 中显示”
- “M3.5 4.5h17v15h-17zM12 4.5v15M12 12h8.5”
- “静音这个终端”
- “M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM4 4l16 16”
