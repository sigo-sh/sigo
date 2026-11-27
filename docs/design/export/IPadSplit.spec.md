<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iPad · 双栏（IPadSplit）

- 源码：[IPadSplit.dc.html](../IPadSplit.dc.html)
- 源码哈希：`sha256:978e470e9b7d6898`
- 页面标题：Sigo iPad 双栏
- 分组：iPad / Android
- 预览尺寸：1180 × 820
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| — | ipad | implemented | 7 |

状态截图（`docs/design/export/IPadSplit/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | `IPadSplit/default.dark.png` |
| 默认 | light | `IPadSplit/default.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-on-tile-`、`--fg-subtle`、`--fg-terminal`、`--fg-terminal-dim`、`--fill-key`、`--fill-selected`、`--line-glass`、`--line-hair`、`--status-active`、`--status-attention`、`--status-done`、`--surface-canvas`、`--surface-glass`、`--surface-sidebar`、`--surface-terminal`、`--tile-`

画板内自己定义的变量（应迁进 design-tokens）：`--accent`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-on-tile-1`、`--fg-on-tile-2`、`--fg-on-tile-4`、`--fg-subtle`、`--fg-terminal`、`--fg-terminal-dim`、`--fill-key`、`--fill-selected`、`--line-glass`、`--line-hair`、`--status-active`、`--status-attention`、`--status-done`、`--surface-canvas`、`--surface-card`、`--surface-glass`、`--surface-sidebar`、`--surface-terminal`、`--tile-1`、`--tile-2`、`--tile-4`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- aside
  - button type=“button”
    - svg
    - “跳转到终端或 Space”
  - h2 “Inbox”
  - 逐项 `{{groups}}` 为 `g`
    - “{{g.label}}”
    - 逐项 `{{g.items}}` 为 `a`
      - a
        - “{{a.letter}}”
        - “{{a.title}}”
        - “{{a.time}}”
        - 若 `{{a.hasAsk}}` “{{a.ask}}”
        - “{{a.meta}}”
  - button type=“button” “已完成 4 · 空闲 24”
  - h2 “Spaces”
  - 逐项 `{{spaces}}` 为 `s`
    - a
      - “{{s.letter}}”
      - “{{s.name}}”
      - “{{s.meta}}”
- main
  - header
    - “SIGO-13 收尾”
    - “sigo · sigo-13 · MacBook Pro”
    - div role=“tablist” aria-label=“窗格”
      - button role=“tab” aria-selected=“true” type=“button” “claude”
      - button role=“tab” aria-selected=“false” type=“button” “zsh”
      - button role=“tab” aria-selected=“false” type=“button” “dev:web”
    - “MacBook Pro 刚输入过”
  - pre
    - “SIGO-22 已合入集成分支”
    - “5a993123”
    - “，Standards 与 Spec 两路 review 并行中。”
    - “●”
    - “pnpm check”
    - “lint ✓ types ✓ boundaries ✓ tests 412 passed · 0 failed”
    - “●”
    - “子票状态”
    - “SIGO-19 mobile forms done merged 9ff0c9f7 SIGO-20 mobile overlays done merged bdadb3f1 SIGO-21 mobile display done merged abca62a0 SIGO-22 completeness done merged 5d1375e7”
    - “准备在 Multica 勾选 SIGO-13 验收。Android 只验到配对页，只读 / 接管 / 输入未在真机实测。”
    - “?”
    - “把它们记为「未验证项」并推进 done 吗？”
    - “❯ 1 记为未验证，推进 done”
    - “2 先等我在 Android 上测完 3 其他回复…”
  - div role=“toolbar” aria-label=“终端按键”
    - 逐项 `{{keys}}` 为 `k`
      - button type=“button” “{{k}}”
  - label “回复”
  - input type=“text” placeholder=“回复，⏎ 发送”
  - button aria-label=“发送” type=“button”
    - svg

## 文案

### 模板

- “跳转到终端或 Space”
- “Inbox”
- “已完成 4 · 空闲 24”
- “Spaces”
- “SIGO-13 收尾”
- “sigo · sigo-13 · MacBook Pro”
- “窗格”
- “claude”
- “zsh”
- “dev:web”
- “MacBook Pro 刚输入过”
- “SIGO-22 已合入集成分支”
- “5a993123”
- “，Standards 与 Spec 两路 review 并行中。”
- “●”
- “pnpm check”
- “lint ✓ types ✓ boundaries ✓ tests 412 passed · 0 failed”
- “子票状态”
- “SIGO-19 mobile forms done merged 9ff0c9f7 SIGO-20 mobile overlays done merged bdadb3f1 SIGO-21 mobile display done merged abca62a0 SIGO-22 completeness done merged 5d1375e7”
- “准备在 Multica 勾选 SIGO-13 验收。Android 只验到配对页，只读 / 接管 / 输入未在真机实测。”
- “?”
- “把它们记为「未验证项」并推进 done 吗？”
- “❯ 1 记为未验证，推进 done”
- “2 先等我在 Android 上测完 3 其他回复…”
- “终端按键”
- “回复”
- “回复，⏎ 发送”
- “发送”

### 脚本（默认数据与按状态切换的文案）

- “等你处理 2”
- “H”
- “SIGO-13 收尾”
- “sigo · MacBook Pro”
- “把 Android 只读、接管、输入记为未验证项，并推进 done 吗？”
- “电脑卡顿排查”
- “读取 powermetrics 需要 sudo，要继续吗？”
- “进行中 3”
- “E”
- “审查 MR 769”
- “edgex-web · 2 个 helper”
- “S”
- “指标接口”
- “service-api · vps-tokyo”
- “MacBook Pro · sigo-13, desktop-fix”
- “MacBook Pro · 2 个 worktree · ↓4”
- “vps-tokyo · metrics”
