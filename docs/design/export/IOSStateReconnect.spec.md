<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# 状态 · 断线重连（IOSStateReconnect）

- 源码：[IOSStateReconnect.dc.html](../IOSStateReconnect.dc.html)
- 源码哈希：`sha256:5b2f3dfdb764bfc9`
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

状态截图（`docs/design/export/IOSStateReconnect/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | [default.dark.png](./IOSStateReconnect/default.dark.png) |
| 默认 | light | [default.light.png](./IOSStateReconnect/default.light.png) |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--foreground`、`--glass`、`--glass-edge`、`--glass-highlight`、`--key`、`--muted-foreground`、`--off`、`--status-attention`、`--status-attention-dim`、`--terminal-background`、`--terminal-foreground`、`--text-3`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--accent-foreground`、`--foreground`、`--glass`、`--glass-edge`、`--glass-highlight`、`--key`、`--muted-foreground`、`--off`、`--status-attention`、`--status-attention-dim`、`--status-done`、`--terminal-background`、`--terminal-dim`、`--terminal-foreground`、`--text-3`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- a aria-label=“返回 Inbox” → IOSInbox
  - svg
- “SIGO-13 收尾”
- “sigo · sigo-13”
- div role=“status”
  - svg
  - “连接中断，正在重连”
  - “显示的是 10:42 的最后画面”
  - button type=“button” “重连”
- pre “准备在 Multica 勾选 SIGO-13 验收。Android 只验到配对页，只读 / 接管 / 输入未在真机实测。 ? 把它们记为「未验证项」并推进 done 吗？ ❯ 1 记为未验证，推进 done 2 先等我在 Android 上测完 3 其他回复…”
- p “草稿已保留。重连后先看最新画面，确认后再按发送，没送达的按键不会自动重放。”
- label “回复草稿”
- input type=“text”
- “未发送”
- button aria-label=“发送，连接恢复前不可用” type=“button”
  - svg

## 文案

### 模板

- “返回 Inbox”
- “SIGO-13 收尾”
- “sigo · sigo-13”
- “连接中断，正在重连”
- “显示的是 10:42 的最后画面”
- “重连”
- “准备在 Multica 勾选 SIGO-13 验收。Android 只验到配对页，只读 / 接管 / 输入未在真机实测。 ? 把它们记为「未验证项」并推进 done 吗？ ❯ 1 记为未验证，推进 done 2 先等我在 Android 上测完 3 其他回复…”
- “草稿已保留。重连后先看最新画面，确认后再按发送，没送达的按键不会自动重放。”
- “回复草稿”
- “未发送”
- “发送，连接恢复前不可用”

### 脚本（默认数据与按状态切换的文案）

脚本里没有文案。
