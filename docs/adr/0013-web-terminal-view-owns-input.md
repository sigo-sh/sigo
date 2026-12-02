---
status: accepted（「渲染器复用 CanvasRenderer」与 ghostty-web 部件 superseded by ADR-0017、ADR-0018；键鼠编码回到客户端见 ADR-0028）
---

# Web 终端视图用 Ghostty 部件组装，输入层由 Sigo 自有

> SIGO-187 起 ghostty-web 已从仓库删除：终端状态来自终端 Host 的屏幕镜像（[ADR-0017](./0017-terminal-host-owns-terminal-state.md)），画面由 Rust 渲染器画（[ADR-0018](./0018-rust-wgpu-terminal-renderer.md)），按键与鼠标由 Host 编码（ADR-0017「键鼠编码在 Host」）。本 ADR 的输入层决定（唯一焦点 textarea、预编辑、确认提交）不变。

ADR-0004 定了 Ghostty VT 是共同内核、视图持有正在组合的文字。Web 和桌面原先直接用 ghostty-web 0.4.0 的整包 `Terminal`：它把挂载容器设成 contenteditable，`focus()` 聚焦容器，隐藏 textarea 固定在左上角，组合期间不随光标移动，结果中文输入法的候选框和拼音掉到 pane 左下角。我们改为在 `packages/terminal-view` 里用 ghostty-web 公开导出的部件（`Ghostty`、`GhosttyTerminal`、`CanvasRenderer`、`KeyEncoder` 等）自己组装终端视图，不再使用整包 `Terminal`；输入层自己写：唯一焦点是跟随光标格的隐藏 textarea，预编辑串画在光标处，确认时同步提交一次。做法参考 xterm.js 的 `CompositionHelper` 和 Ovis（libghostty + 改写自 xterm.js 的输入层，MIT）。

## 考虑过的方案

- **在 `terminal-observer.tsx` 外壳里补**：要和整包 `Terminal` 的焦点模型长期争夺，预编辑串也没法画进它的渲染流程。
- **pnpm patch 或 fork ghostty-web**：只能补在打包后的 dist 上，每次升级都要重做；需要的部件它本来就公开导出了，fork 只多一份同步负担。
- **换成 xterm.js**：Web 和移动端（原生 libghostty）的终端引擎会分家；xterm.js 自身也有一串输入法问题，Ovis 正是只借它的输入逻辑、引擎换成 Ghostty。
- **EditContext**：Safari 和 Firefox 还不支持，CodeMirror 和 Monaco 的 EditContext 路径都出过输入法回归。输入层接口留出位置，等跨浏览器稳定后再加这个后端。

## 后果

- 输入法、粘贴、按键编码、输入即接管的入口都归 Sigo 维护，ghostty-web 升级时只需核对这些部件的 API。
- ~~渲染器暂时复用 `CanvasRenderer`。要不要像 Ovis 那样自己编译 wasm、自己写渲染器，看性能基线的数据再定。~~ 已由 [ADR-0018](./0018-rust-wgpu-terminal-renderer.md) 取代：Rust + wgpu 渲染器在 Worker 里用 WebGPU 绘制（SIGO-182）。本 ADR 的输入层决定不变。
- 移动端仍走 Expo + `expo-libghostty` 原生输入（`UITextInput`），遵守同一套输入约定：候选框贴光标格、预编辑串画在光标处、确认时只提交一次。Web 的输入层代码不复用到移动端。
- 读屏层也归视图（SIGO-188）：画面在 canvas / Worker 里，读屏软件看不到，视图根节点里放一份视觉隐藏的「终端输出」列表（每个可见行一项，回看时跟视口）和 `aria-live="polite"` 播报区。更新不进绘制：内容、滚动、尺寸变化只标记，节流 100ms 后统一读文字、只改变了的行；新输出按屏幕差分（历史增长量或行对齐推出上移量）取续写部分，安静 150ms 或最长 1 秒合并成一条，超过 10 行或 500 字改报「新增 N 行输出，最后一行：…」；用户打的字回显不重复播报；隐藏窗格不播报，显示和改尺寸时静默重建基线。列表与播报区不加 Tab 停靠点，键盘导航不变：工作台视口（「终端画面」）Enter 进输入、Shift+Esc 回输出，回到视口后用读屏的浏览键逐行读列表。
