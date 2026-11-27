<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# 组件 · PaneCard 窗格卡片（PaneCard）

- 源码：[PaneCard.dc.html](../PaneCard.dc.html)
- 源码哈希：`sha256:9563ff71b9f1f966`
- 页面标题：组件 · 窗格卡片
- 分组：共享组件
- 预览尺寸：720 × 240
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `status` | 枚举 | attention / active / idle / exited | "attention" |
| `focused` | 开关 | true / false | true |
| `view` | 枚举 | terminal / chat / summary / changes | "terminal" |
| `chatAvailable` | 开关 | true / false | true |
| `requestMode` | 枚举 | keys / options | "keys" |
| `title` | 数据 | — | — |
| `meta` | 数据 | — | — |
| `lines` | 数据 | — | — |
| `footer` | 数据 | — | — |
| `note` | 数据 | — | — |
| `ptySize` | 数据 | — | — |
| `notice` | 数据 | — | — |
| `fitCols` | 数据 | — | — |
| `exit` | 数据 | — | — |
| `offline` | 数据 | — | — |
| `summary` | 数据 | — | — |
| `footerMore` | 数据 | — | — |
| `diffStat` | 数据 | — | — |
| `changes` | 数据 | — | — |
| `onFocus` | 数据 | — | — |
| `onView` | 数据 | — | — |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| status=attention / active / idle / exited，focused=true / false，view=terminal，chatAvailable=false | desktop | partial | 3 |
| view=chat，chatAvailable=true，requestMode=keys / options | desktop | implemented | 0 |
| status=attention / active / idle / exited，focused=true / false，view=terminal，chatAvailable=false | web | partial | 3 |
| view=chat，chatAvailable=true，requestMode=keys / options | web | implemented | 0 |
| status=attention / active / idle / exited，focused=true / false，view=summary | desktop | not-started | 0 |
| status=attention / active / idle / exited，focused=true / false，view=summary | web | not-started | 0 |
| view=changes | desktop | not-started | 0 |
| view=changes | web | not-started | 0 |

状态截图（`docs/design/export/PaneCard/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| status=attention，focused=true，view=terminal，chatAvailable=false | dark | `PaneCard/status-attention__focused-true__view-terminal__chatAvailable-false.dark.png` |
| status=attention，focused=true，view=terminal，chatAvailable=false | light | `PaneCard/status-attention__focused-true__view-terminal__chatAvailable-false.light.png` |
| status=attention，focused=false，view=terminal，chatAvailable=false | dark | `PaneCard/status-attention__focused-false__view-terminal__chatAvailable-false.dark.png` |
| status=attention，focused=false，view=terminal，chatAvailable=false | light | `PaneCard/status-attention__focused-false__view-terminal__chatAvailable-false.light.png` |
| status=active，focused=true，view=terminal，chatAvailable=false | dark | `PaneCard/status-active__focused-true__view-terminal__chatAvailable-false.dark.png` |
| status=active，focused=true，view=terminal，chatAvailable=false | light | `PaneCard/status-active__focused-true__view-terminal__chatAvailable-false.light.png` |
| status=active，focused=false，view=terminal，chatAvailable=false | dark | `PaneCard/status-active__focused-false__view-terminal__chatAvailable-false.dark.png` |
| status=active，focused=false，view=terminal，chatAvailable=false | light | `PaneCard/status-active__focused-false__view-terminal__chatAvailable-false.light.png` |
| status=idle，focused=true，view=terminal，chatAvailable=false | dark | `PaneCard/status-idle__focused-true__view-terminal__chatAvailable-false.dark.png` |
| status=idle，focused=true，view=terminal，chatAvailable=false | light | `PaneCard/status-idle__focused-true__view-terminal__chatAvailable-false.light.png` |
| status=idle，focused=false，view=terminal，chatAvailable=false | dark | `PaneCard/status-idle__focused-false__view-terminal__chatAvailable-false.dark.png` |
| status=idle，focused=false，view=terminal，chatAvailable=false | light | `PaneCard/status-idle__focused-false__view-terminal__chatAvailable-false.light.png` |
| status=exited，focused=true，view=terminal，chatAvailable=false | dark | `PaneCard/status-exited__focused-true__view-terminal__chatAvailable-false.dark.png` |
| status=exited，focused=true，view=terminal，chatAvailable=false | light | `PaneCard/status-exited__focused-true__view-terminal__chatAvailable-false.light.png` |
| status=exited，focused=false，view=terminal，chatAvailable=false | dark | `PaneCard/status-exited__focused-false__view-terminal__chatAvailable-false.dark.png` |
| status=exited，focused=false，view=terminal，chatAvailable=false | light | `PaneCard/status-exited__focused-false__view-terminal__chatAvailable-false.light.png` |
| view=chat，chatAvailable=true，requestMode=keys | dark | `PaneCard/view-chat__chatAvailable-true__requestMode-keys.dark.png` |
| view=chat，chatAvailable=true，requestMode=keys | light | `PaneCard/view-chat__chatAvailable-true__requestMode-keys.light.png` |
| view=chat，chatAvailable=true，requestMode=options | dark | `PaneCard/view-chat__chatAvailable-true__requestMode-options.dark.png` |
| view=chat，chatAvailable=true，requestMode=options | light | `PaneCard/view-chat__chatAvailable-true__requestMode-options.light.png` |
| status=attention，focused=true，view=summary | dark | `PaneCard/status-attention__focused-true__view-summary.dark.png` |
| status=attention，focused=true，view=summary | light | `PaneCard/status-attention__focused-true__view-summary.light.png` |
| status=attention，focused=false，view=summary | dark | `PaneCard/status-attention__focused-false__view-summary.dark.png` |
| status=attention，focused=false，view=summary | light | `PaneCard/status-attention__focused-false__view-summary.light.png` |
| status=active，focused=true，view=summary | dark | `PaneCard/status-active__focused-true__view-summary.dark.png` |
| status=active，focused=true，view=summary | light | `PaneCard/status-active__focused-true__view-summary.light.png` |
| status=active，focused=false，view=summary | dark | `PaneCard/status-active__focused-false__view-summary.dark.png` |
| status=active，focused=false，view=summary | light | `PaneCard/status-active__focused-false__view-summary.light.png` |
| status=idle，focused=true，view=summary | dark | `PaneCard/status-idle__focused-true__view-summary.dark.png` |
| status=idle，focused=true，view=summary | light | `PaneCard/status-idle__focused-true__view-summary.light.png` |
| status=idle，focused=false，view=summary | dark | `PaneCard/status-idle__focused-false__view-summary.dark.png` |
| status=idle，focused=false，view=summary | light | `PaneCard/status-idle__focused-false__view-summary.light.png` |
| status=exited，focused=true，view=summary | dark | `PaneCard/status-exited__focused-true__view-summary.dark.png` |
| status=exited，focused=true，view=summary | light | `PaneCard/status-exited__focused-true__view-summary.light.png` |
| status=exited，focused=false，view=summary | dark | `PaneCard/status-exited__focused-false__view-summary.dark.png` |
| status=exited，focused=false，view=summary | light | `PaneCard/status-exited__focused-false__view-summary.light.png` |
| view=changes | dark | `PaneCard/view-changes.dark.png` |
| view=changes | light | `PaneCard/view-changes.light.png` |

## 共享组件

- **ChatThread**（bare={{ true }}，theme={{theme}}，request-mode={{requestMode}}，on-terminal={{toTerminal}}）

## Token

`--accent`、`--danger`、`--elevation-lift`、`--elevation-rest`、`--fg`、`--fg-diff-added`、`--fg-diff-removed`、`--fg-muted`、`--fg-subtle`、`--fg-terminal`、`--fg-terminal-dim`、`--fill-diff-added`、`--fill-diff-removed`、`--fill-hover`、`--fill-segment`、`--fill-segment-on`、`--fill-selected`、`--line`、`--line-hair`、`--status-active`、`--status-attention`、`--status-attention-dim`、`--status-attention-ring`、`--status-done`、`--surface-card`、`--surface-card-dim`、`--surface-ground`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- section aria-label=“{{ariaLabel}}”
  - 若 `{{isAttention}}`
    - svg
  - 若 `{{isActive}}`
    - svg
  - 若 `{{isIdle}}`
    - svg
  - 若 `{{isExited}}`
    - svg
  - button aria-pressed=“{{pressed}}” type=“button”
    - “{{title}}”
    - “{{meta}}”
    - 若 `{{hasDiffStat}}`
      - “+{{diffAdded}}”
      - “−{{diffRemoved}}”
  - 若 `{{hasPtySize}}` “{{ptySize}}”
  - 若 `{{hasNote}}` “{{note}}”
  - 若 `{{showSeg}}`
    - div role=“group” aria-label=“视图” title=“{{segTitle}}”
      - button aria-pressed=“{{termPressed}}” type=“button” “终端”
      - button aria-pressed=“{{chatPressed}}” type=“button” “对话”
      - 若 `{{hasChangesSeg}}`
        - button aria-pressed=“{{changesPressed}}” type=“button” “变更”
  - 若 `{{focused}}`
    - button aria-label=“向右拆分” type=“button”
      - svg
    - button aria-label=“向下拆分” type=“button”
      - svg
    - button aria-label=“放大” type=“button”
      - svg
    - button aria-label=“关闭窗格” type=“button”
      - svg
  - 若 `{{hasNotice}}`
    - div role=“alert”
      - svg
      - “{{noticeTitle}}”
      - 逐项 `{{noticeSegs}}` 为 `n` “{{n.t}}”
  - 若 `{{isSummary}}`
    - p
      - 若 `{{isAttention}}` “?”
      - “{{sumText}}”
    - “{{sumElapsed}}”
    - “·”
    - svg
    - “{{sumWorktree}}”
    - 若 `{{hasDiffStat}}`
      - “+{{diffAdded}}”
      - “−{{diffRemoved}}”
  - 若 `{{isChanges}}`
    - nav aria-label=“改动的文件”
      - “{{fileCount}} 个文件 · 相对 HEAD”
      - “+{{diffAdded}}”
      - “−{{diffRemoved}}”
      - 逐项 `{{files}}` 为 `f`
        - button aria-current=“{{f.current}}” type=“button”
          - “{{f.name}}”
          - “{{f.dir}}”
          - “{{f.add}}”
          - “{{f.del}}”
      - p “只读。改代码交给 agent 或终端。”
    - section aria-label=“{{diffPath}} 的改动”
      - “{{diffPath}}”
      - button type=“button” “在编辑器打开”
      - div role=“table” aria-label=“统一 diff”
        - 逐项 `{{diffLines}}` 为 `d`
          - div role=“row”
            - “{{d.old}}”
            - “{{d.new}}”
            - “{{d.mark}}”
            - “{{d.text}}”
  - 若 `{{isChat}}`
    - 组件 **ChatThread**
  - 若 `{{isTerminalView}}`
    - 逐项 `{{lines}}` 为 `l`
      - 逐项 `{{l.segs}}` 为 `g` “{{g.t}}”
    - 若 `{{hasFooter}}`
      - “{{footer}}”
      - 若 `{{hasFooterMore}}`
        - “{{footerMore}}”
        - kbd “⌘J 下一个”
  - 若 `{{hasExit}}`
    - “{{exit}}”
    - button type=“button” “重新运行”
    - button type=“button” “关闭窗格”
  - 若 `{{hasOffline}}`
    - div role=“status”
      - “{{offline}}”
      - button type=“button” “重试”

## 文案

### 模板

- “相对 HEAD 未提交的改动”
- “+{{diffAdded}}”
- “−{{diffRemoved}}”
- “PTY 现在的列×行”
- “视图”
- “终端”
- “对话”
- “变更”
- “向右拆分”
- “向下拆分”
- “放大”
- “关闭窗格”
- “?”
- “·”
- “改动的文件”
- “{{fileCount}} 个文件 · 相对 HEAD”
- “只读。改代码交给 agent 或终端。”
- “{{diffPath}} 的改动”
- “在编辑器打开”
- “统一 diff”
- “⌘J 下一个”
- “重新运行”
- “重试”

### 脚本（默认数据与按状态切换的文案）

- “@@ -42,9 +42,23 @@ export function Workspace({ layout }: WorkspaceProps) {”
- “return (”
- “<div className="pane-grid" style={{ gap }}>”
- “<div className="pane-grid" data-overview={overview} style={{ gap }}>”
- “{panes.map((pane) => (”
- “compact.has(pane.id)”
- “? <PaneSummary key={pane.id} pane={pane} />”
- “: <PaneCard key={pane.id} pane={pane} focused={pane.id === focused} />”
- “<PaneCard key={pane.id} pane={pane} focused={pane.id === focused} />”
- “把它们记为「未验证项」并推进 done 吗？”
- “等你回复 · 4 分钟”
- “SIGO-22 已合入集成分支”
- “Standards 与 Spec 两路 review 并行中。”
- “pnpm check”
- “lint ✓ types ✓ boundaries ✓”
- “❯ 1 记为未验证，推进 done”
- “2 先等我在 Android 上测完”
- “你最后按的”
- “没有送达。”
- “SIGO-13 收尾”
- “claude · sigo-13 · feat/sigo-13”
- “终端”
- “，进程已退出”
- “，电脑失联”
- “普通终端没有对话记录”
- “还有 1 个在等你”
