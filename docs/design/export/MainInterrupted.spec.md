<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 工作台 · 已中断续接（MainInterrupted）

- 源码：[MainInterrupted.dc.html](../MainInterrupted.dc.html)
- 源码哈希：`sha256:bc502ad0401abe04`
- 页面标题：Sigo 工作台 · 已中断续接
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `resume` | 枚举 | agent / shellOnly | "agent" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| resume=agent / shellOnly | desktop | not-started | 0 |
| resume=agent / shellOnly | web | not-started | 0 |

状态截图（运行 `pnpm design:render MainInterrupted` 生成到 `docs/design/export/MainInterrupted/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| resume=agent | dark | `MainInterrupted/resume-agent.dark.png` |
| resume=agent | light | `MainInterrupted/resume-agent.light.png` |
| resume=shellOnly | dark | `MainInterrupted/resume-shellOnly.dark.png` |
| resume=shellOnly | light | `MainInterrupted/resume-shellOnly.light.png` |

## 共享组件

- **DeskShell**（theme={{theme}}，focus=claude，claude-view=terminal，pane-props={{paneProps}}）

## Token

不引用 token。

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**

## 文案

### 模板

模板里没有文案。

### 脚本（默认数据与按状态切换的文案）

- “已中断 · 电脑重启”
- “今天 09:12 · ~/repos/sigo/.worktrees/sigo-13”
- “对话记录还在，续接会让 Claude 接着上一轮”
- “续接 Claude 对话”
- “在原目录打开 shell”
- “已中断 · 宿主进程丢失”
- “没找到可续接的对话”
