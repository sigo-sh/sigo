<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · 跳转搜索（IOSSearch）

- 源码：[IOSSearch.dc.html](../IOSSearch.dc.html)
- 源码哈希：`sha256:6b305cd642c4d069`
- 页面标题：Sigo iOS 跳转搜索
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
| — | ios | not-started | 0 |
| — | ipad | partial | 0 |

状态截图（`docs/design/export/IOSSearch/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | `IOSSearch/default.dark.png` |
| 默认 | light | `IOSSearch/default.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--fg`、`--fg-muted`、`--fg-on-tile-`、`--fg-subtle`、`--fill-key`、`--line-glass`、`--line-glass-highlight`、`--line-hair`、`--status-active`、`--status-attention`、`--surface-canvas`、`--surface-card`、`--surface-glass`、`--tile-`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--fg`、`--fg-muted`、`--fg-on-tile-1`、`--fg-on-tile-2`、`--fg-subtle`、`--fill-key`、`--line-glass`、`--line-glass-highlight`、`--line-hair`、`--status-active`、`--status-attention`、`--status-done`、`--surface-canvas`、`--surface-card`、`--surface-glass`、`--tile-1`、`--tile-2`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 逐项 `{{sections}}` 为 `sec`
  - section
    - “{{sec.label}}”
    - 逐项 `{{sec.rows}}` 为 `r`
      - a
        - “{{r.lead}}”
        - “{{r.pre}}”
        - mark “{{r.hit}}”
        - “{{r.post}}”
        - “{{r.meta}}”
- svg
- label “跳转到终端、Space 或操作”
- input type=“search”
- button aria-label=“清除” type=“button”
  - svg
- button aria-label=“关闭搜索” type=“button”
  - svg

## 文案

### 模板

- “跳转到终端、Space 或操作”
- “清除”
- “关闭搜索”

### 脚本（默认数据与按状态切换的文案）

- “终端”
- “H”
- “SIGO”
- “-13 收尾”
- “等你回复 · sigo / sigo-13 · MacBook Pro”
- “zsh —”
- “空闲 · sigo / sigo-13”
- “E”
- “pnpm dev —”
- “进行中 · edgex-web / 安全优化”
- “Space 与 worktree”
- “MacBook Pro · 2 个 worktree”
- “操作”
- “在”
- “beat 新建终端”
- “默认进入 sigo-13 worktree”
- “下一个等你处理”
- “电脑卡顿排查 · 12 分钟”
