<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · 变更视图（IOSChanges）

- 源码：[IOSChanges.dc.html](../IOSChanges.dc.html)
- 源码哈希：`sha256:404aa886afaf9057`
- 页面标题：Sigo iOS 变更视图
- 分组：iOS
- 预览尺寸：390 × 844
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `screen` | 枚举 | files / file | "files" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| screen=files / file | ios | not-started | 0 |

状态截图（`docs/design/export/IOSChanges/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| screen=files | dark | `IOSChanges/screen-files.dark.png` |
| screen=files | light | `IOSChanges/screen-files.light.png` |
| screen=file | dark | `IOSChanges/screen-file.dark.png` |
| screen=file | light | `IOSChanges/screen-file.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--fg`、`--fg-diff-added`、`--fg-diff-removed`、`--fg-muted`、`--fg-subtle`、`--fg-terminal`、`--fill-diff-added`、`--fill-diff-removed`、`--fill-faint`、`--fill-selected`、`--line-glass`、`--line-glass-highlight`、`--line-hair`、`--surface-card`、`--surface-glass`、`--surface-grouped`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- a aria-label=“{{backLabel}}”
  - svg
- “{{navTitle}}”
- “{{navSub}}”
- 若 `{{isList}}`
  - div role=“group” aria-label=“视图”
    - a → IOSTerminal “终端”
    - a → IOSChat “对话”
    - “变更”
- 若 `{{isList}}`
  - “4 个文件”
  - “+46”
  - “−12”
  - “相对 HEAD 未提交”
  - nav aria-label=“改动的文件”
    - 逐项 `{{files}}` 为 `f`
      - a
        - svg
        - “{{f.name}}”
        - “{{f.dir}}”
        - “{{f.add}}”
        - “{{f.del}}”
        - svg
  - p “只读。改代码交给 agent，或切到终端。”
- 若 `{{isFile}}`
  - “apps/web/src/features/workbench/workspace-layout.tsx”
  - “+18”
  - “−4”
  - div role=“table” aria-label=“统一 diff”
    - 逐项 `{{diffLines}}` 为 `d`
      - div role=“row”
        - “{{d.no}}”
        - “{{d.mark}}”
        - “{{d.text}}”
  - button type=“button”
    - svg
    - “上一个文件”
  - button type=“button”
    - “下一个文件”
    - svg

## 文案

### 模板

- “视图”
- “终端”
- “对话”
- “变更”
- “4 个文件”
- “+46”
- “−12”
- “相对 HEAD 未提交”
- “改动的文件”
- “只读。改代码交给 agent，或切到终端。”
- “apps/web/src/features/workbench/workspace-layout.tsx”
- “+18”
- “−4”
- “统一 diff”
- “上一个文件”
- “下一个文件”

### 脚本（默认数据与按状态切换的文案）

- “const compact = useCompactPanes(panes,”
- “return (”
- “<div className="pane-grid" style={{ gap }}>”
- “<div className="pane-grid"”
- “data-overview={overview} style={{ gap }}>”
- “{panes.map((pane) => (”
- “compact.has(pane.id)”
- “? <PaneSummary pane={pane} />”
- “: <PaneCard pane={pane} />”
- “<PaneCard pane={pane} />”
- “SIGO-13 收尾”
- “claude · sigo-13”
- “返回 Inbox”
- “返回文件列表”
