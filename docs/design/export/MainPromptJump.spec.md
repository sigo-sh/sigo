<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 工作台 · 命令跳转（MainPromptJump）

- 源码：[MainPromptJump.dc.html](../MainPromptJump.dc.html)
- 源码哈希：`sha256:7aa0127b5711e4ed`
- 页面标题：Sigo 工作台 · 命令跳转
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `marks` | 枚举 | jump / unavailable | "jump" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| marks=jump / unavailable | desktop | not-started | 0 |
| marks=jump / unavailable | web | not-started | 0 |

状态截图（运行 `pnpm design:render MainPromptJump` 生成到 `docs/design/export/MainPromptJump/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| marks=jump | dark | `MainPromptJump/marks-jump.dark.png` |
| marks=jump | light | `MainPromptJump/marks-jump.light.png` |
| marks=unavailable | dark | `MainPromptJump/marks-unavailable.dark.png` |
| marks=unavailable | light | `MainPromptJump/marks-unavailable.light.png` |

## 共享组件

- **DeskShell**（theme={{theme}}，focus=zsh，claude-view=terminal，pane-props={{paneProps}}，grid={{grid}}）

## Token

不引用 token。

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**

## 文案

### 模板

模板里没有文案。

### 脚本（默认数据与按状态切换的文案）

- “git:(feat/sigo-13) pnpm check”
- “lint ✓ types ✓ boundaries ✓”
- “tests 412 passed · 0 failed”
- “git:(feat/sigo-13) pnpm test:e2e --grep pane”
- “Running 18 tests using 4 workers”
- “✘ pane-chrome.spec.ts:41 窗格标题栏显示状态”
- “Expected: "等你回复"”
- “Received: ""”
- “git:(feat/sigo-13) git log --oneline -3”
- “Merge SIGO-22 into integration”
- “feat(design-system): audit”
- “git:(feat/sigo-13)”
- “第 4 / 6 条命令”
- “这个 shell 没有上报命令位置”
- “minmax(0, 1fr) minmax(0, 1.4fr)”
