<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 工作台 · 卡片（深色）（MainCards）

- 源码：[MainCards.dc.html](../MainCards.dc.html)
- 源码哈希：`sha256:1ea633b8b85dcd68`
- 页面标题：Sigo 工作台 · 卡片
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `focus` | 枚举 | claude / zsh / dev | "claude" |
| `claudeView` | 枚举 | terminal / chat | "terminal" |
| `requestMode` | 枚举 | keys / options | "keys" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options | desktop | partial | 2 |
| focus=claude / zsh / dev，claudeView=terminal，requestMode=keys / options | web | partial | 2 |
| claudeView=chat | desktop | not-started | 0 |
| claudeView=chat | web | not-started | 0 |

状态截图（`docs/design/export/MainCards/`，登记在 `shots.json`，按 docs/design/export/README.md 截图）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| focus=claude，claudeView=terminal，requestMode=keys | dark | `MainCards/focus-claude__claudeView-terminal__requestMode-keys.dark.png` |
| focus=claude，claudeView=terminal，requestMode=keys | light | `MainCards/focus-claude__claudeView-terminal__requestMode-keys.light.png` |
| focus=claude，claudeView=terminal，requestMode=options | dark | `MainCards/focus-claude__claudeView-terminal__requestMode-options.dark.png` |
| focus=claude，claudeView=terminal，requestMode=options | light | `MainCards/focus-claude__claudeView-terminal__requestMode-options.light.png` |
| focus=zsh，claudeView=terminal，requestMode=keys | dark | `MainCards/focus-zsh__claudeView-terminal__requestMode-keys.dark.png` |
| focus=zsh，claudeView=terminal，requestMode=keys | light | `MainCards/focus-zsh__claudeView-terminal__requestMode-keys.light.png` |
| focus=zsh，claudeView=terminal，requestMode=options | dark | `MainCards/focus-zsh__claudeView-terminal__requestMode-options.dark.png` |
| focus=zsh，claudeView=terminal，requestMode=options | light | `MainCards/focus-zsh__claudeView-terminal__requestMode-options.light.png` |
| focus=dev，claudeView=terminal，requestMode=keys | dark | `MainCards/focus-dev__claudeView-terminal__requestMode-keys.dark.png` |
| focus=dev，claudeView=terminal，requestMode=keys | light | `MainCards/focus-dev__claudeView-terminal__requestMode-keys.light.png` |
| focus=dev，claudeView=terminal，requestMode=options | dark | `MainCards/focus-dev__claudeView-terminal__requestMode-options.dark.png` |
| focus=dev，claudeView=terminal，requestMode=options | light | `MainCards/focus-dev__claudeView-terminal__requestMode-options.light.png` |
| claudeView=chat | dark | `MainCards/claudeView-chat.dark.png` |
| claudeView=chat | light | `MainCards/claudeView-chat.light.png` |

## 共享组件

- **DeskShell**（theme={{theme}}，focus={{focus}}，claude-view={{claudeView}}，request-mode={{requestMode}}）

## Token

不引用 token。

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**

## 文案

### 模板

模板里没有文案。

### 脚本（默认数据与按状态切换的文案）

脚本里没有文案。
