<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 新建终端（DeskNewTerminal）

- 源码：[DeskNewTerminal.dc.html](../DeskNewTerminal.dc.html)
- 源码哈希：`sha256:e0fdc66045fec771`
- 页面标题：Sigo 新建终端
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
| — | desktop | implemented | 3 |
| — | web | implemented | 3 |

状态截图（运行 `pnpm design:render DeskNewTerminal` 生成到 `docs/design/export/DeskNewTerminal/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | `DeskNewTerminal/default.dark.png` |
| 默认 | light | `DeskNewTerminal/default.light.png` |

## 共享组件

- **DeskShell**（theme={{theme}}）

## Token

`--accent`、`--elevation-modal`、`--elevation-rest`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-on-tile-1`、`--fg-subtle`、`--fill-regular`、`--fill-scrim`、`--fill-selected`、`--font-mono`、`--font-sans`、`--line-hair`、`--radius-capsule`、`--radius-card`、`--radius-panel`、`--radius-tile`、`--surface-card`、`--surface-float`、`--surface-ground`、`--tile-1`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**
- div role=“dialog” aria-label=“新建终端”
  - h2 “新建终端”
  - button aria-label=“关闭” type=“button”
    - svg
  - “在哪里”
  - button type=“button”
    - “MacBook Pro”
    - “/”
    - “H”
    - “sigo”
    - “/”
    - “sigo-13”
    - “feat/sigo-13-component-library”
    - svg
  - “或”
  - a “新建 worktree”
  - “，给这个任务单独一个分支”
  - “运行”
  - div role=“radiogroup” aria-label=“运行什么”
    - 逐项 `{{runs}}` 为 `r`
      - button role=“radio” aria-checked=“{{r.checked}}” type=“button”
        - “{{r.name}}”
        - “{{r.sub}}”
  - label “命令”
  - input type=“text”
  - label
    - “任务名”
    - “可选，agent 会自己更新”
  - input type=“text” placeholder=“例如：SIGO-23 实现”
  - “放在”
  - div role=“radiogroup” aria-label=“放在哪里”
    - button role=“radio” aria-checked=“true” type=“button” “新标签”
    - button role=“radio” aria-checked=“false” type=“button” “右侧拆分”
    - button role=“radio” aria-checked=“false” type=“button” “下方拆分”
  - “终端跑在 core 里，关掉窗口也不会停”
  - button type=“button” “取消”
  - button type=“button”
    - “创建”
    - kbd “⌘↵”

## 文案

### 模板

- “新建终端”
- “关闭”
- “在哪里”
- “MacBook Pro”
- “/”
- “H”
- “sigo”
- “sigo-13”
- “feat/sigo-13-component-library”
- “或”
- “新建 worktree”
- “，给这个任务单独一个分支”
- “运行”
- “运行什么”
- “命令”
- “任务名”
- “可选，agent 会自己更新”
- “例如：SIGO-23 实现”
- “放在”
- “放在哪里”
- “新标签”
- “右侧拆分”
- “下方拆分”
- “终端跑在 core 里，关掉窗口也不会停”
- “取消”
- “创建”
- “⌘↵”

### 脚本（默认数据与按状态切换的文案）

- “上次用过”
