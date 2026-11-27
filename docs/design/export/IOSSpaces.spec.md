<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · Spaces（IOSSpaces）

- 源码：[IOSSpaces.dc.html](../IOSSpaces.dc.html)
- 源码哈希：`sha256:bfd13c5b51e89a26`
- 页面标题：Sigo iOS Spaces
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
| — | ios | partial | 0 |

状态截图（`docs/design/export/IOSSpaces/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | `IOSSpaces/default.dark.png` |
| 默认 | light | `IOSSpaces/default.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--fg`、`--fg-muted`、`--fg-on-tile-`、`--fg-subtle`、`--fill-badge`、`--fill-map-cell`、`--fill-selected`、`--line-glass`、`--line-glass-highlight`、`--line-hair`、`--status-active`、`--status-attention`、`--status-done`、`--surface-canvas`、`--surface-card`、`--surface-glass`、`--tile-`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--fg`、`--fg-muted`、`--fg-on-tile-1`、`--fg-on-tile-2`、`--fg-on-tile-3`、`--fg-on-tile-4`、`--fg-subtle`、`--fill-badge`、`--fill-map-cell`、`--fill-selected`、`--line-glass`、`--line-glass-highlight`、`--line-hair`、`--status-active`、`--status-attention`、`--status-done`、`--surface-canvas`、`--surface-card`、`--surface-glass`、`--tile-1`、`--tile-2`、`--tile-3`、`--tile-4`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- button aria-label=“新建 Space” type=“button”
  - svg
- button aria-label=“设置” type=“button”
  - svg
- h1 “Spaces”
- 逐项 `{{machines}}` 为 `m`
  - section
    - svg
    - “{{m.name}}”
    - “{{m.via}}”
    - 逐项 `{{m.spaces}}` 为 `s`
      - a
        - “{{s.letter}}”
        - “{{s.name}}”
        - “{{s.branch}}”
        - 若 `{{s.hasSync}}` “{{s.sync}}”
      - 逐项 `{{s.worktrees}}` 为 `w`
        - a
          - svg
          - “{{w.name}}”
          - “{{w.branch}}”
          - span role=“img” aria-label=“{{w.tabsLabel}}”
            - 逐项 `{{w.tabs}}` 为 `t`
              - 逐项 `{{t.cells}}` 为 `c`
- nav aria-label=“主导航”
  - a → IOSInbox
    - svg
    - “Inbox”
    - span aria-label=“2 个等你处理” “2”
  - a aria-current=“page”
    - svg
    - “Spaces”
  - button aria-label=“跳转到终端” type=“button”
    - svg

## 文案

### 模板

- “新建 Space”
- “设置”
- “Spaces”
- “主导航”
- “Inbox”
- “2 个等你处理”
- “2”
- “跳转到终端”

### 脚本（默认数据与按状态切换的文案）

- “个标签”
- “MacBook Pro”
- “本机直连”
- “H”
- “1fr 1fr”
- “E”
- “安全优化”
- “跟单”
- “跨网中继”
- “S”
