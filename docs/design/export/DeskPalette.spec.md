<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · ⌘K 命令面板（DeskPalette）

- 源码：[DeskPalette.dc.html](../DeskPalette.dc.html)
- 源码哈希：`sha256:d3248eb1adea66f4`
- 页面标题：Sigo 命令面板
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| — | desktop | implemented | 7 |
| — | web | implemented | 6 |

状态截图（运行 `pnpm design:render DeskPalette` 生成到 `docs/design/export/DeskPalette/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | `DeskPalette/default.dark.png` |
| 默认 | light | `DeskPalette/default.light.png` |

## 共享组件

- **DeskShell**（theme={{theme}}）

## Token

`--accent`、`--elevation-modal`、`--fg`、`--fg-muted`、`--fg-on-tile-`、`--fg-subtle`、`--fill-regular`、`--fill-scrim`、`--fill-selected`、`--font-sans`、`--line-hair`、`--radius-capsule`、`--radius-panel`、`--radius-row`、`--radius-tile`、`--status-active`、`--status-attention`、`--surface-ground`、`--surface-popover`、`--tile-`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**
- div role=“dialog” aria-label=“命令面板”
  - svg
  - label “搜索终端、Space 或命令”
  - input type=“text”
  - “全部机器”
  - div role=“listbox” aria-label=“结果”
    - 逐项 `{{groups}}` 为 `g`
      - “{{g.label}}”
      - 逐项 `{{g.rows}}` 为 `r`
        - div role=“option” aria-selected=“{{r.selected}}”
          - “{{r.lead}}”
          - “{{r.pre}}”
          - “{{r.hit}}”
          - “{{r.post}}”
          - “{{r.meta}}”
          - kbd “{{r.kbd}}”
  - “↑↓ 选择”
  - “↵ 打开”
  - “⌘↵ 在右侧窗格打开”
  - “esc 关闭”

## 文案

### 模板

- “命令面板”
- “搜索终端、Space 或命令”
- “全部机器”
- “结果”
- “↑↓ 选择”
- “↵ 打开”
- “⌘↵ 在右侧窗格打开”
- “esc 关闭”

### 脚本（默认数据与按状态切换的文案）

- “终端”
- “H”
- “SIGO”
- “-13 收尾”
- “等你回复 · sigo / sigo-13”
- “zsh —”
- “sigo / sigo-13”
- “E”
- “pnpm dev —”
- “edgex-web / 安全优化”
- “Space 与 worktree”
- “MacBook Pro · 2 个 worktree”
- “命令”
- “在”
- “beat 新建终端”
- “⌘T”
- “下一个等你处理”
- “电脑卡顿排查 · 12m”
- “⌘J”
