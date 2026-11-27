<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# 状态 · 欢迎与登录（IOSStateEmpty）

- 源码：[IOSStateEmpty.dc.html](../IOSStateEmpty.dc.html)
- 源码哈希：`sha256:d9c62aef9c1f7058`
- 页面标题：Sigo iOS 首次启动
- 分组：iOS 状态
- 预览尺寸：390 × 844
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "light" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| — | ios | implemented | 0 |

状态截图（`docs/design/export/IOSStateEmpty/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | `IOSStateEmpty/default.dark.png` |
| 默认 | light | `IOSStateEmpty/default.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--fg`、`--fg-muted`、`--fg-on-apple`、`--fg-subtle`、`--fill-apple`、`--fill-key`、`--line-hair`、`--status-active`、`--status-attention`、`--surface-canvas`、`--surface-card`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--fg`、`--fg-muted`、`--fg-on-apple`、`--fg-subtle`、`--fill-apple`、`--fill-key`、`--line-hair`、`--status-active`、`--status-attention`、`--status-done`、`--surface-canvas`、`--surface-card`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- svg
- h1
  - “离开电脑，”
  - “也能接着干活”
- p “看哪个 agent 在等你，打开它的真实终端回复。”
- “claude · sigo”
- “推进 done 吗？”
- “MacBook Pro”
- “codex · edgex-web”
- “跑测试中 · 3 分钟”
- “vps-tokyo”
- button type=“button”
  - svg
  - “通过 Apple 登录”
- button type=“button”
  - svg
  - “GitHub”
- button type=“button”
  - svg
  - “Google”
- a → IOSPair
  - svg
  - “扫描电脑上的二维码”
- a “先看演示”
- “服务器 · 官方”

## 文案

### 模板

- “离开电脑，”
- “也能接着干活”
- “看哪个 agent 在等你，打开它的真实终端回复。”
- “claude · sigo”
- “推进 done 吗？”
- “MacBook Pro”
- “codex · edgex-web”
- “跑测试中 · 3 分钟”
- “vps-tokyo”
- “通过 Apple 登录”
- “GitHub”
- “Google”
- “扫描电脑上的二维码”
- “先看演示”
- “服务器 · 官方”

### 脚本（默认数据与按状态切换的文案）

脚本里没有文案。
