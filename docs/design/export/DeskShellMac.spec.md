<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · macOS 风格试样（DeskShellMac）

- 源码：[DeskShellMac.dc.html](../DeskShellMac.dc.html)
- 源码哈希：`sha256:89b6a807ac63d6b0`
- 页面标题：Desktop · macOS 风格试样
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：light / dark

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | light / dark | "light" |
| `view` | 枚举 | bot / terminal | "bot" |
| `panel` | 枚举 | closed / tasks | "closed" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| view=bot，panel=closed / tasks | desktop | not-started | 0 |
| view=terminal | desktop | not-started | 0 |

状态截图（运行 `pnpm design:render DeskShellMac` 生成到 `docs/design/export/DeskShellMac/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| view=bot，panel=closed | light | `DeskShellMac/view-bot__panel-closed.light.png` |
| view=bot，panel=closed | dark | `DeskShellMac/view-bot__panel-closed.dark.png` |
| view=bot，panel=tasks | light | `DeskShellMac/view-bot__panel-tasks.light.png` |
| view=bot，panel=tasks | dark | `DeskShellMac/view-bot__panel-tasks.dark.png` |
| view=terminal | light | `DeskShellMac/view-terminal.light.png` |
| view=terminal | dark | `DeskShellMac/view-terminal.dark.png` |

## 共享组件

- **BotDecisionCard**（theme={{theme}}，platform=desk，kind=delivery，state=open，preview=ready）

## Token

`--accent`、`--elevation-lift`、`--elevation-rest`、`--elevation-sidebar`、`--fg`、`--fg-bot-1`、`--fg-bot-2`、`--fg-bot-3`、`--fg-bot-4`、`--fg-bot-5`、`--fg-muted`、`--fg-on-accent`、`--fg-on-tile-`、`--fg-on-tile-1`、`--fg-subtle`、`--fg-terminal`、`--fg-terminal-dim`、`--fill-pill`、`--fill-regular`、`--fill-selected`、`--fill-sidebar-selected`、`--fill-strong`、`--line`、`--line-hair`、`--status-active`、`--status-attention`、`--status-attention-ring`、`--status-done`、`--status-idle`、`--surface-canvas`、`--surface-card`、`--surface-float`、`--surface-sidebar`、`--surface-terminal`、`--surface-vibrancy`、`--tile-`、`--tile-1`

画板内自己定义的变量（应迁进 design-tokens）：`--elevation-sidebar`、`--fill-pill`、`--fill-sidebar-selected`、`--surface-vibrancy`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- aside aria-label=“导航”
  - button aria-label=“收起侧栏” type=“button”
    - svg
  - button aria-label=“新建” type=“button”
    - svg
  - label
    - svg
    - “搜索”
    - “⌘K”
  - nav
    - section aria-label=“Bots”
      - h2 “Bots”
      - 逐项 `{{bots}}` 为 `b`
        - a aria-current=“{{b.current}}”
          - svg
          - “{{b.name}}”
          - “{{b.time}}”
          - “{{b.last}}”
          - 若 `{{b.hasCount}}`
            - span aria-label=“{{b.countLabel}}” “{{b.count}}”
    - section aria-label=“Spaces”
      - h2 “Spaces”
      - 逐项 `{{spaces}}` 为 `s`
        - a aria-current=“{{s.current}}”
          - “{{s.letter}}”
          - “{{s.name}}”
          - “{{s.meta}}”
    - section aria-label=“Inbox”
      - h2 “Inbox”
      - a
        - svg
        - “等你处理”
        - “3”
      - a
        - svg
        - “进行中”
        - “4”
  - “Z”
  - “zio-314”
  - button aria-label=“设置” type=“button”
    - svg
- 若 `{{isBot}}`
  - main
    - section aria-label=“Iris 会话”
      - header
        - button aria-expanded=“{{panelOpen}}” type=“button”
          - svg
          - “Iris”
        - button aria-label=“主页” aria-pressed=“{{panelOpen}}” type=“button”
          - svg
      - “Safari 支付按钮点了没反应，查一下，修好给我看。”
      - p “复现了：Safari 17 下按钮被透明遮罩挡住。我在云环境改好了，测试全过，交付卡在下面。”
      - button aria-expanded=“false” type=“button”
        - “工作了 6m”
        - svg
      - 组件 **BotDecisionCard**
      - button aria-label=“添加附件” type=“button”
        - svg
      - “给 Iris 发消息”
      - button aria-label=“按住说话” type=“button”
        - svg
      - button aria-label=“发送” type=“button”
        - svg
    - 若 `{{hasPanel}}`
      - aside aria-label=“Iris 主页”
        - svg
        - “Iris”
        - “1 个任务进行中 · 云环境”
        - div role=“tablist” aria-label=“主页”
          - button role=“tab” aria-selected=“true” type=“button” “任务”
          - button role=“tab” aria-selected=“false” type=“button” “资料”
        - 逐项 `{{taskGroups}}` 为 `g`
          - section aria-label=“{{g.label}}”
            - h3
              - “{{g.label}}”
              - “{{g.count}}”
            - 逐项 `{{g.items}}` 为 `i`
              - a
                - “{{i.title}}”
                - 若 `{{i.hasTag}}` “{{i.tag}}”
- 若 `{{isTerminal}}`
  - main
    - header
      - “S”
      - “sigo”
      - “MacBook Pro · feat/sigo-13”
      - div role=“tablist” aria-label=“sigo 标签”
        - 逐项 `{{tabs}}` 为 `t`
          - button role=“tab” aria-selected=“{{t.selected}}” type=“button” “{{t.name}}”
      - button aria-label=“新建标签” type=“button”
        - svg
      - svg
      - “iPhone 在看”
    - 逐项 `{{panes}}` 为 `p`
      - article aria-label=“{{p.title}}”
        - header
          - “{{p.title}}”
          - “{{p.meta}}”
          - 若 `{{p.chat}}`
            - span role=“tablist” aria-label=“视图”
              - span role=“tab” aria-selected=“true” “终端”
              - span role=“tab” aria-selected=“false” “对话”
          - button aria-label=“更多” type=“button”
            - svg
        - pre
          - 逐项 `{{p.lines}}` 为 `l`
            - 逐项 `{{l}}` 为 `seg` “{{seg.text}}”
        - footer
          - “{{p.footer}}”
          - 若 `{{p.reply}}` “回复”

## 文案

### 模板

- “导航”
- “收起侧栏”
- “新建”
- “搜索”
- “⌘K”
- “Bots”
- “Spaces”
- “Inbox”
- “等你处理”
- “3”
- “进行中”
- “4”
- “Z”
- “zio-314”
- “设置”
- “Iris 会话”
- “Iris”
- “主页”
- “Safari 支付按钮点了没反应，查一下，修好给我看。”
- “复现了：Safari 17 下按钮被透明遮罩挡住。我在云环境改好了，测试全过，交付卡在下面。”
- “工作了 6m”
- “添加附件”
- “给 Iris 发消息”
- “按住说话”
- “发送”
- “Iris 主页”
- “1 个任务进行中 · 云环境”
- “任务”
- “资料”
- “S”
- “sigo”
- “MacBook Pro · feat/sigo-13”
- “sigo 标签”
- “新建标签”
- “iPhone 在看”
- “视图”
- “终端”
- “对话”
- “更多”
- “回复”

### 脚本（默认数据与按状态切换的文案）

- “M”
- “件等你处理”
- “SIGO-22 已合入集成分支”
- “Standards 与 Spec 两路 review 并行中。”
- “pnpm check”
- “lint ✓ types ✓ boundaries ✓”
- “tests 412 passed · 0 failed”
- “子票状态”
- “SIGO-19 mobile forms done”
- “SIGO-20 mobile overlays done”
- “SIGO-21 mobile display done”
- “SIGO-22 completeness done”
- “准备在 Multica 勾选 SIGO-13 验收。”
- “Android 只验到配对页，只读 / 接管 / 输入未在真机实测。”
- “把它们记为「未验证项」并推进 done 吗？”
- “❯ 1 记为未验证，推进 done”
- “2 先等我在 Android 上测完”
- “3 其他回复…”
- “git:(feat/sigo-13) gst”
- “On branch feat/sigo-13-component-library”
- “nothing to commit, working tree clean”
- “git:(feat/sigo-13) git log --oneline -3”
- “Merge SIGO-22 into integration”
- “feat(design-system): audit”
- “Merge SIGO-19 mobile forms”
- “git:(feat/sigo-13)”
- “VITE”
- “v7.1.3 ready in 412 ms”
- “➜ Local: http://127.0.0.1:5173/”
- “➜ Network: use --host to expose”
- “hmr update”
- “SIGO-13 收尾”
- “claude · feat/sigo-13”
- “等你回复 · 4 分钟”
- “空闲”
- “pnpm dev:web”
- “iPhone 刚输入过”
- “运行中 · 127.0.0.1:5173”
- “Iris”
- “#43 护栏等你批准”
- “刚刚”
- “Sentry 值班”
- “在查 Sentry #88213”
- “2 分钟”
- “PR 验收”
- “MacBook 离线 · 排队 2”
- “1 小时”
- “依赖巡检”
- “已暂停”
- “昨天”
- “S”
- “O”
- “W”
- “等你处理”
- “#41 Safari 支付按钮点击无响应”
- “待验收”
- “#43 给 orders 表补索引”
- “护栏”
- “进行中”
- “#45 结账页首屏慢 1.2s”
- “#40 优惠券叠加规则”
- “等 CI”
- “计划中”
- “#46 下线旧版支付 SDK”
