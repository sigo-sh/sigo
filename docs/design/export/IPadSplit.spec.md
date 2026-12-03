<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# iPad · 双栏（IPadSplit）

- 源码：[IPadSplit.dc.html](../IPadSplit.dc.html)
- 源码哈希：`sha256:f290903d3971f7b8`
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
| — | ipad | partial | 10 |

状态截图（运行 `pnpm design:render IPadSplit` 生成到 `docs/design/export/IPadSplit/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| 默认 | dark | `IPadSplit/default.dark.png` |
| 默认 | light | `IPadSplit/default.light.png` |

## 共享组件

不引用共享组件。

## Token

`--accent`、`--accent-dim`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-on-tile-`、`--fg-subtle`、`--fg-terminal`、`--fg-terminal-dim`、`--fill-key`、`--line-glass`、`--line-hair`、`--status-active`、`--status-attention`、`--status-attention-ring`、`--status-done`、`--surface-canvas`、`--surface-card`、`--surface-glass`、`--surface-sidebar`、`--surface-terminal`、`--tile-`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- aside
  - h2 “Spaces”
  - button aria-label=“跳转到终端或 Space” type=“button”
    - svg
  - 逐项 `{{spaces}}` 为 `s`
    - a
      - “{{s.letter}}”
      - “{{s.name}}”
      - “{{s.meta}}”
  - h2 “Inbox”
  - 逐项 `{{groups}}` 为 `g`
    - button aria-expanded=“{{g.expanded}}” type=“button”
      - “{{g.label}}”
      - svg
    - 逐项 `{{g.items}}` 为 `a`
      - article aria-label=“{{a.label}}” aria-current=“{{a.current}}”
        - a
          - “{{a.letter}}”
          - “{{a.title}}”
          - “{{a.meta}}”
          - “{{a.elapsed}}”
          - 若 `{{a.isNeeds}}` “?”
          - “{{a.text}}”
        - 若 `{{a.showKeys}}`
          - div role=“group” aria-label=“回复按键”
            - 逐项 `{{replyKeys}}` 为 `k`
              - button aria-label=“{{k.label}}” type=“button” “{{k.t}}”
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

- “Spaces”
- “跳转到终端或 Space”
- “Inbox”
- “?”
- “回复按键”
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
- “把它们记为「未验证项」并推进 done 吗？”
- “❯ 1 记为未验证，推进 done”
- “2 先等我在 Android 上测完 3 其他回复…”
- “终端按键”
- “回复”
- “回复，⏎ 发送”
- “发送”

### 脚本（默认数据与按状态切换的文案）

- “等你处理”
- “已完成”
- “空闲”
- “进行中”
- “等你处理 2”
- “H”
- “SIGO-13 收尾”
- “claude · sigo-13 · MacBook Pro”
- “4 分钟”
- “把 Android 只读、接管、输入记为「未验证项」，并推进 done 吗？”
- “电脑卡顿排查”
- “claude · sigo · MacBook Pro”
- “12 分钟”
- “读取 powermetrics 需要 sudo，要继续吗？”
- “已完成 1”
- “S”
- “盘点终端快捷键”
- “sigo · MacBook Pro”
- “1 小时”
- “已整理常用快捷键。”
- “进行中 3”
- “E”
- “审查 MR 769”
- “codex · edgex-web · MacBook Pro”
- “6 分钟”
- “正在看 src/auth/session.ts 的过期判断，已经发现 2 处可疑写法。”
- “空闲 1”
- “检查 GitHub Runner”
- “sigla · MacBook Pro”
- “等待下一项任务。”
- “发送 1”
- “发送 2”
- “发送 3”
- “发送回车”
- “发送 esc”
- “MacBook Pro · sigo-13, desktop-fix”
- “MacBook Pro · 2 个 worktree · ↓4”
- “vps-tokyo · metrics”
