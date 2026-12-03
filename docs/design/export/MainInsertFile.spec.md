<!-- 生成产物，勿手改：改画板或 manifest 后运行 pnpm design:generate -->

# Desktop · 工作台 · 插入文件（MainInsertFile）

- 源码：[MainInsertFile.dc.html](../MainInsertFile.dc.html)
- 源码哈希：`sha256:97d31753b7f5ab8b`
- 页面标题：Sigo 工作台 · 插入文件
- 分组：Desktop / Web
- 预览尺寸：1440 × 900
- 主题：dark / light

## 状态表

画板属性（画布属性编辑器里的 `data-props`）：

| 属性 | 类型 | 取值 | 默认 |
| --- | --- | --- | --- |
| `theme` | 枚举 | dark / light | "dark" |
| `step` | 枚举 | menu / drop / uploading / done / failed / unknown | "menu" |

manifest 记录（`docs/design/manifest.json`）：

| 状态 | 平台 | 实现 | 偏差 |
| --- | --- | --- | --- |
| step=menu / drop / uploading / done / failed / unknown | desktop | not-started | 0 |
| step=menu / drop / uploading / done / failed / unknown | web | not-started | 0 |

状态截图（运行 `pnpm design:render MainInsertFile` 生成到 `docs/design/export/MainInsertFile/`，2×，不提交）：

| 状态 | 主题 | 文件 |
| --- | --- | --- |
| step=menu | dark | `MainInsertFile/step-menu.dark.png` |
| step=menu | light | `MainInsertFile/step-menu.light.png` |
| step=drop | dark | `MainInsertFile/step-drop.dark.png` |
| step=drop | light | `MainInsertFile/step-drop.light.png` |
| step=uploading | dark | `MainInsertFile/step-uploading.dark.png` |
| step=uploading | light | `MainInsertFile/step-uploading.light.png` |
| step=done | dark | `MainInsertFile/step-done.dark.png` |
| step=done | light | `MainInsertFile/step-done.light.png` |
| step=failed | dark | `MainInsertFile/step-failed.dark.png` |
| step=failed | light | `MainInsertFile/step-failed.light.png` |
| step=unknown | dark | `MainInsertFile/step-unknown.dark.png` |
| step=unknown | light | `MainInsertFile/step-unknown.light.png` |

## 共享组件

- **DeskShell**（theme={{theme}}，focus=zsh，claude-view=terminal，pane-props={{paneProps}}）

## Token

不引用 token。

## 结构

只保留语义元素、控制流（若 / 逐项）和组件引用；纯布局的 div、span 展开省略，图标只记 svg。

- 组件 **DeskShell**

## 文案

### 模板

模板里没有文案。

### 脚本（默认数据与按状态切换的文案）

- “松手把 crash report.log 送到 vps-tokyo”
- “放在终端旁边的目录，完成后插入路径，不会自动回车”
- “正在送出 crash report.log”
- “已插入路径”
- “crash report.log · 4.2 MB”
- “~/.local/state/herdr/files/t7/'crash report.log' 已写在命令行，回车前可以继续编辑”
- “没能送出 crash report.log”
- “到 vps-tokyo 的连接中断了，文件没有落盘，也没有写入路径。超过目标机允许的大小时，也在这里说明上限”
- “路径可能已写入”
- “crash report.log”
- “连接在确认前断开了。先看一眼终端命令行，再决定要不要重新插入”
- “git:(feat/sigo-13) gst”
- “nothing to commit, working tree clean”
- “git:(feat/sigo-13) tail -n 200 ~/.local/state/herdr/files/t7/'crash report.log'”
