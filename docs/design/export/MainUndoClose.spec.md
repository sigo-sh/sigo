<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 工作台 · 撤销关闭（MainUndoClose）

- 源码：[MainUndoClose.dc.html](../MainUndoClose.dc.html)
- 源码哈希：`sha256:0c913d81807d2466`
- 页面标题：Sigo 工作台 · 撤销关闭
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `undo` | 枚举 | offer / fallback / failed | "offer" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| undo=offer / fallback / failed | desktop | not-started | 0 |
| undo=offer / fallback / failed | web | not-started | 0 |

状态截图（运行 `pnpm design:render MainUndoClose` 生成到 `docs/design/export/MainUndoClose/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| undo=offer | dark | `MainUndoClose/undo-offer.dark.png` |
| undo=offer | light | `MainUndoClose/undo-offer.light.png` |
| undo=fallback | dark | `MainUndoClose/undo-fallback.dark.png` |
| undo=fallback | light | `MainUndoClose/undo-fallback.light.png` |
| undo=failed | dark | `MainUndoClose/undo-failed.dark.png` |
| undo=failed | light | `MainUndoClose/undo-failed.light.png` |

## 共享组件

- **DeskShell**（theme={{theme}}，focus=claude，claude-view=terminal，panes={{panes}}，toast={{toast}}）

## Token

不引用 token。

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**

## 文案

### 模板

模板里没有文案。

### 脚本（默认数据与按状态切换的文案）

- “已关闭窗格「zsh」，终端仍在运行”
- “撤销”
- “⌘⇧T”
- “已在新标签放回「zsh」”
- “原来的标签布局已被 iPhone 改过，没有挤进原位置”
- “没能放回「zsh」”
- “这个终端已经退出，当前布局保持不变”
- “SIGO-13 收尾”
- “claude · sigo-13 · feat/sigo-13”
- “等你回复 · 4 分钟”
- “pnpm dev:web”
- “VITE”
- “v7.1.3 ready in 412 ms”
- “➜ Local: http://127.0.0.1:5173/”
- “hmr update”
- “sigo-13 · 新标签”
- “git:(feat/sigo-13)”
