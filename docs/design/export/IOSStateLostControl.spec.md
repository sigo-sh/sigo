<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# 状态 · 控制权被接走（IOSStateLostControl）

- 源码：[IOSStateLostControl.dc.html](../IOSStateLostControl.dc.html)
- 源码哈希：`sha256:aaa14d949cdefec0`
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

状态截图（`docs/design/export/IOSStateLostControl/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | [default.dark.png](./IOSStateLostControl/default.dark.png) |
| 默认 | light | [default.light.png](./IOSStateLostControl/default.light.png) |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--accent-foreground`、`--foreground`、`--glass`、`--glass-edge`、`--glass-highlight`、`--key`、`--muted-foreground`、`--status-attention`、`--status-done`、`--terminal-background`、`--terminal-dim`、`--terminal-foreground`、`--text-3`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--accent-foreground`、`--foreground`、`--glass`、`--glass-edge`、`--glass-highlight`、`--key`、`--muted-foreground`、`--status-attention`、`--status-done`、`--terminal-background`、`--terminal-dim`、`--terminal-foreground`、`--text-3`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- a aria-label=“返回 Inbox” → IOSInbox
  - svg
- “SIGO-13 收尾”
- “sigo · sigo-13”
- “按电脑尺寸 148×52”
- div role=“alert”
  - svg
  - “MacBook Pro 刚在这个终端输入”
  - “画面现在按电脑尺寸排版。没发出去的内容留在输入框里，发送即切回这台 iPhone。”
- pre
  - “?”
  - “把它们记为「未验证项」并推进 done 吗？”
  - “1 记为未验证，推进 done”
  - “❯ 2 先等我在 Android 上测完”
  - “3 其他回复…”
  - “●”
  - “好的，先不推进。等你在 Android 上补测只读 / 接管 / 输入后，把截图贴到 SIGO-13，我再按结果勾验收。”
  - “›”
- label “未发送的回复”
- input type=“text”
- button aria-label=“发送” type=“button”
  - svg

## 文案

### 模板

- “返回 Inbox”
- “SIGO-13 收尾”
- “sigo · sigo-13”
- “按电脑尺寸 148×52”
- “MacBook Pro 刚在这个终端输入”
- “画面现在按电脑尺寸排版。没发出去的内容留在输入框里，发送即切回这台 iPhone。”
- “?”
- “把它们记为「未验证项」并推进 done 吗？”
- “1 记为未验证，推进 done”
- “❯ 2 先等我在 Android 上测完”
- “3 其他回复…”
- “●”
- “好的，先不推进。等你在 Android 上补测只读 / 接管 / 输入后，把截图贴到 SIGO-13，我再按结果勾验收。”
- “›”
- “未发送的回复”
- “发送”

### 脚本（默认数据与按状态切换的文案）

脚本里没有文案。
