<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# 状态 · 等待批准（IOSStateApproval）

- 源码：[IOSStateApproval.dc.html](../IOSStateApproval.dc.html)
- 源码哈希：`sha256:e0672161d5a9254b`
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

状态截图（`docs/design/export/IOSStateApproval/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | [default.dark.png](./IOSStateApproval/default.dark.png) |
| 默认 | light | [default.light.png](./IOSStateApproval/default.light.png) |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--background`、`--card`、`--foreground`、`--hair`、`--key`、`--muted-foreground`、`--status-attention`、`--status-attention-dim`、`--text-3`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--background`、`--card`、`--foreground`、`--hair`、`--key`、`--muted-foreground`、`--status-attention`、`--status-attention-dim`、`--text-3`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- a aria-label=“返回” → IOSInbox
  - svg
- svg
- h1 “等待 studio-linux 批准”
- p “这台电脑开了「新设备需批准」。在电脑或任意已连接的设备上核对下面的码。”
- “核对码”
- “K7QM-2XFD”
- “9 分钟后失效，过期会自动换一个”
- ol
  - li
    - “1”
    - “电脑上 Sigo 会弹出「iPhone 17 Pro 请求访问」”
  - li
    - “2”
    - “码一致就点「批准」，这里会自动打开”
- span role=“status”
  - svg
  - “等待批准…”
- button type=“button” “取消”

## 文案

### 模板

- “返回”
- “等待 studio-linux 批准”
- “这台电脑开了「新设备需批准」。在电脑或任意已连接的设备上核对下面的码。”
- “核对码”
- “K7QM-2XFD”
- “9 分钟后失效，过期会自动换一个”
- “1”
- “电脑上 Sigo 会弹出「iPhone 17 Pro 请求访问」”
- “2”
- “码一致就点「批准」，这里会自动打开”
- “等待批准…”
- “取消”

### 脚本（默认数据与按状态切换的文案）

脚本里没有文案。
