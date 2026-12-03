<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 工作台 · 摘要卡（MainOverview）

- 源码：[MainOverview.dc.html](../MainOverview.dc.html)
- 源码哈希：`sha256:c9b4deb3de394cf9`
- 页面标题：Sigo 工作台 · 摘要卡
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `mode` | 枚举 | auto / overview | "auto" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| mode=auto / overview | desktop | not-started | 0 |
| mode=auto / overview | web | not-started | 0 |

状态截图（运行 `pnpm design:render MainOverview` 生成到 `docs/design/export/MainOverview/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| mode=auto | dark | `MainOverview/mode-auto.dark.png` |
| mode=auto | light | `MainOverview/mode-auto.light.png` |
| mode=overview | dark | `MainOverview/mode-overview.dark.png` |
| mode=overview | light | `MainOverview/mode-overview.light.png` |

## 共享组件

- **DeskShell**（theme={{theme}}，focus=claude，panes={{panes}}，grid={{grid}}，viewer=）

## Token

`--elevation-lift`、`--fg`、`--fg-muted`、`--fill-regular`、`--font-sans`、`--line-hair`、`--radius-capsule`、`--status-attention`、`--surface-float`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**
- 若 `{{isOverview}}`
  - div role=“status”
    - “概览”
    - “9 个终端 ·”
    - “2 个等你处理”
    - kbd “⌘−”
    - “或”
    - kbd “esc”
    - “回到工作台”

## 文案

### 模板

- “概览”
- “9 个终端 ·”
- “2 个等你处理”
- “⌘−”
- “或”
- “esc”
- “回到工作台”

### 脚本（默认数据与按状态切换的文案）

- “电脑卡顿排查”
- “读取 powermetrics 需要 sudo 权限，要我继续吗？”
- “等你回复 · 12 分钟”
- “审查 MR 769”
- “正在看 src/auth/session.ts 的过期判断，已经发现 2 处可疑写法。”
- “进行中 · 6 分钟”
- “指标接口”
- “go test ./metrics/... 通过，正在给 /v1/metrics 补分页参数。”
- “进行中 · 23 分钟”
- “跑 e2e 回归”
- “24 个用例跑完 19 个，takeover 那组还在等 core 启动。”
- “进行中 · 2 分钟”
- “pnpm dev:web”
- “hmr update /src/ui/sidebar.tsx”
- “空闲 · 1 小时”
- “pnpm test:e2e”
- “已退出 · 代码 1”
- “SIGO-13 收尾”
- “把它们记为「未验证项」并推进 done 吗？”
- “等你回复 · 4 分钟”
- “claude · sigo-13 · feat/sigo-13”
- “对比接口文档”
- “文档和实现有 3 处字段名不一致，已列在 notes/api-diff.md。”
- “完成 · 5 分钟”
- “审查 MR 770”
- “在跑 pnpm typecheck，等结果再看 diff。”
- “进行中 · 1 分钟”
- “repeat(3, minmax(0, 1fr))”
- “minmax(0, 1.3fr) repeat(2, minmax(0, 1fr))”
