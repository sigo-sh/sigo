<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iOS · 变更视图（IOSChanges）

- 源码：[IOSChanges.dc.html](../IOSChanges.dc.html)
- 源码哈希：`sha256:7c7691f92ce1645e`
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
| `changes` | 枚举 | ready / empty / noRepo / unpreviewable / failed | "ready" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| screen=files / file，changes=ready | ios | not-started | 0 |
| changes=empty / noRepo / failed | ios | not-started | 0 |
| screen=files / file，changes=unpreviewable | ios | not-started | 0 |

状态截图（运行 `pnpm design:render IOSChanges` 生成到 `docs/design/export/IOSChanges/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| screen=files，changes=ready | dark | `IOSChanges/screen-files__changes-ready.dark.png` |
| screen=files，changes=ready | light | `IOSChanges/screen-files__changes-ready.light.png` |
| screen=file，changes=ready | dark | `IOSChanges/screen-file__changes-ready.dark.png` |
| screen=file，changes=ready | light | `IOSChanges/screen-file__changes-ready.light.png` |
| changes=empty | dark | `IOSChanges/changes-empty.dark.png` |
| changes=empty | light | `IOSChanges/changes-empty.light.png` |
| changes=noRepo | dark | `IOSChanges/changes-noRepo.dark.png` |
| changes=noRepo | light | `IOSChanges/changes-noRepo.light.png` |
| changes=failed | dark | `IOSChanges/changes-failed.dark.png` |
| changes=failed | light | `IOSChanges/changes-failed.light.png` |
| screen=files，changes=unpreviewable | dark | `IOSChanges/screen-files__changes-unpreviewable.dark.png` |
| screen=files，changes=unpreviewable | light | `IOSChanges/screen-files__changes-unpreviewable.light.png` |
| screen=file，changes=unpreviewable | dark | `IOSChanges/screen-file__changes-unpreviewable.dark.png` |
| screen=file，changes=unpreviewable | light | `IOSChanges/screen-file__changes-unpreviewable.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--fg`、`--fg-diff-added`、`--fg-diff-removed`、`--fg-muted`、`--fg-subtle`、`--fg-terminal`、`--fill-chip`、`--fill-diff-added`、`--fill-diff-removed`、`--fill-faint`、`--fill-key`、`--fill-selected`、`--line-glass`、`--line-glass-highlight`、`--line-hair`、`--surface-card`、`--surface-glass`、`--surface-grouped`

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
  - 若 `{{hasFiles}}`
    - “{{fileCount}}”
    - “{{totalAdd}}”
    - “{{totalDel}}”
    - “相对 HEAD 未提交”
    - nav aria-label=“改动的文件”
      - 逐项 `{{files}}` 为 `f`
        - a
          - svg
          - “{{f.name}}”
          - “{{f.dir}}”
          - 若 `{{f.badge}}` “{{f.badge}}”
          - 若 `{{f.hasCounts}}`
            - “{{f.add}}”
            - “{{f.del}}”
          - svg
    - p “只读。改代码交给 agent，或切到终端。”
  - 若 `{{showState}}`
    - section role=“status” aria-label=“{{stateTitle}}”
      - svg
      - h2 “{{stateTitle}}”
      - “{{stateDetail}}”
      - 若 `{{showRetry}}`
        - button type=“button” “重试”
- 若 `{{isFile}}`
  - “{{filePath}}”
  - “{{fileAdd}}”
  - “{{fileDel}}”
  - 若 `{{unpreviewable}}`
    - div role=“status”
      - svg
      - “{{unpreviewableText}}”
  - 若 `{{showDiff}}`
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
- “相对 HEAD 未提交”
- “改动的文件”
- “只读。改代码交给 agent，或切到终端。”
- “重试”
- “统一 diff”
- “上一个文件”
- “下一个文件”

### 脚本（默认数据与按状态切换的文案）

- “没有未提交的改动”
- “相对 HEAD · sigo-13”
- “M5 12.5l4.5 4.5L19 7.5”
- “这个终端不在 git 仓库里”
- “当前目录 ~/Downloads”
- “M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z”
- “读取改动超时”
- “git 没有在时限内返回，画面未更新”
- “M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18zM12 7v5l3 2”
- “过大”
- “二进制”
- “仓库根目录”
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
- “个文件”
- “文件过大（超过 512 KB），不预览”
- “SIGO-13 收尾”
- “claude · sigo-13”
- “5 / 6 · 仓库根目录”
- “返回 Inbox”
- “返回文件列表”
