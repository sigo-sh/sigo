<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 逐个处理（DeskQueue）

- 源码：[DeskQueue.dc.html](../DeskQueue.dc.html)
- 源码哈希：`sha256:65c7fc09e863238d`
- 页面标题：Sigo 逐个处理
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `step` | 枚举 | chat / terminal / done | "chat" |
| `requestMode` | 枚举 | options / terminal | "options" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| step=chat / terminal / done，requestMode=options / terminal | desktop | not-started | 0 |
| step=chat / terminal / done，requestMode=options / terminal | web | not-started | 0 |

状态截图（运行 `pnpm design:render DeskQueue` 生成到 `docs/design/export/DeskQueue/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| step=chat，requestMode=options | dark | `DeskQueue/step-chat__requestMode-options.dark.png` |
| step=chat，requestMode=options | light | `DeskQueue/step-chat__requestMode-options.light.png` |
| step=chat，requestMode=terminal | dark | `DeskQueue/step-chat__requestMode-terminal.dark.png` |
| step=chat，requestMode=terminal | light | `DeskQueue/step-chat__requestMode-terminal.light.png` |
| step=terminal，requestMode=options | dark | `DeskQueue/step-terminal__requestMode-options.dark.png` |
| step=terminal，requestMode=options | light | `DeskQueue/step-terminal__requestMode-options.light.png` |
| step=terminal，requestMode=terminal | dark | `DeskQueue/step-terminal__requestMode-terminal.dark.png` |
| step=terminal，requestMode=terminal | light | `DeskQueue/step-terminal__requestMode-terminal.light.png` |
| step=done，requestMode=options | dark | `DeskQueue/step-done__requestMode-options.dark.png` |
| step=done，requestMode=options | light | `DeskQueue/step-done__requestMode-options.light.png` |
| step=done，requestMode=terminal | dark | `DeskQueue/step-done__requestMode-terminal.dark.png` |
| step=done，requestMode=terminal | light | `DeskQueue/step-done__requestMode-terminal.light.png` |

## 共享组件

- **DeskShell**（theme={{theme}}）
- **PaneCard**（theme={{theme}}，title=SIGO-13 收尾，meta=claude · sigo-13 · feat/sigo-13，status=attention，focused={{ true }}，view=chat，chat-available={{ true }}，request-mode={{requestMode}}）
- **PaneCard**（theme={{theme}}，title=数据库迁移，meta=zsh · service-api · vps-tokyo，status=attention，focused={{ true }}，view=terminal，chat-available={{ false }}，lines={{migrateLines}}，footer=等你回复 · 2 分钟，footer-more=，note=按原 PTY 尺寸等比缩放，pty-size=120×36）

## Token

`--accent`、`--elevation-modal`、`--elevation-rest`、`--fg`、`--fg-muted`、`--fg-on-accent`、`--fg-subtle`、`--fill-regular`、`--fill-scrim`、`--fill-strong`、`--font-sans`、`--line-hair`、`--radius-capsule`、`--radius-panel`、`--status-attention`、`--status-done`、`--status-done-dim`、`--surface-card`、`--surface-float`、`--surface-ground`

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**
- section role=“dialog” aria-label=“逐个处理等你处理的终端” aria-modal=“true”
  - header
    - “逐个处理”
    - div role=“progressbar” aria-label=“处理进度”
      - 逐项 `{{segs}}` 为 `g`
    - “{{progressText}}”
    - button type=“button”
      - “退出”
      - kbd “esc”
  - 若 `{{isChat}}`
    - 组件 **PaneCard**
  - 若 `{{isTerminal}}`
    - 组件 **PaneCard**
  - 若 `{{isDone}}`
    - div role=“status”
      - svg
      - h2 “都处理完了”
      - p “回复了 3 个请求，用时 2 分钟。agent 们已经接着跑了。”
      - button type=“button”
        - “回到工作台”
        - kbd “esc”
  - 若 `{{hasNext}}`
    - footer
      - “下一个”
      - svg
      - “{{nextTitle}}”
      - “{{nextAsk}}”
      - “{{nextElapsed}}”
      - button type=“button”
        - “跳过”
        - kbd “⌘→”
  - 若 `{{isLast}}`
    - footer “这是最后一个，回复后回到工作台”

## 文案

### 模板

- “逐个处理等你处理的终端”
- “逐个处理”
- “处理进度”
- “退出”
- “esc”
- “SIGO-13 收尾”
- “数据库迁移”
- “都处理完了”
- “回复了 3 个请求，用时 2 分钟。agent 们已经接着跑了。”
- “回到工作台”
- “下一个”
- “跳过”
- “⌘→”
- “这是最后一个，回复后回到工作台”

### 脚本（默认数据与按状态切换的文案）

- “$ pnpm db:migrate --env production”
- “Apply 3 migrations to production? (y/N)”
- “3 / 3 已处理”
- “电脑卡顿排查”
- “读取 powermetrics 需要 sudo，要继续吗？”
- “12 分钟”
