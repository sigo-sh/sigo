---
status: accepted
---

# 不采用 macOS 原生画布，桌面终端继续用 Worker 里的 WebGPU 渲染器

SIGO-175 的 P5 要回答：在 Electron 窗口里嵌一块原生 Metal 画布，用同一份 Rust 渲染器（[ADR-0018](./0018-rust-wgpu-terminal-renderer.md)）的原生形态画终端、原生收键，能不能比 Worker 里的 WebGPU 版明显更跟手，值不值得作为桌面的「极限档」。父票定的判据是：按键到像素比 WebGPU 版快至少一帧，且网页浮层与原生画布的层级问题有可行解，才采用；P5 的退出标准是追平 Ghostty。SIGO-190 做了原型，用 SIGO-177 的按键到像素工具同机测了 60Hz 与 120Hz。原生画布没有比 WebGPU 版快，在两种刷新率下都更慢或持平；WebGPU 版在同一工具下已经不慢于 Ghostty。我们决定不采用原生画布，桌面终端继续用 Worker + OffscreenCanvas + WebGPU。

## 原型

原型代码已整包删除（SIGO-175 审查修复 S5）。它在集成分支 `feat/sigo-175` 上的首个提交是 `9c799e33`（原型入口与原生模块），最后一个提交是 `8f27c97d`（跟随共享 GPU 设备 API、原生构建改为 opt-in）；两者都是当前分支的祖先。需要复测时从 git 历史取回：

```sh
git checkout 8f27c97d -- packages/terminal-native-canvas
```

下面记录原型当时的样子。

- `packages/terminal-native-canvas`：Rust 原生模块（napi-rs）。AppKit / Metal 部分在 cargo feature `native` 里，只有 `SIGO_NATIVE_CANVAS_BUILD=1 pnpm build` 且在装了 cargo 的 macOS 上才编，其余情况跳过。核心是一个 NSView 子类：layer 是 CAMetalLayer，wgpu Metal 后端的 Surface 画在上面。`grid`、`scene`、`atlas`、`font`、`gpu` 直接复用渲染器 crate，平台相关的只有三样：Surface、CoreText 光栅器、视图本身。中日韩与 emoji 交给 CoreText 的系统回退，不读系统字体文件，所以不用处理 .ttc 的字体索引。`NSView.displayLink`（macOS 14 起的 CADisplayLink）每个显示帧回调一次，有变化才画。NSTextInputClient 收按键与输入法，预编辑串画进渲染器的交互图层。
- 原型入口 `node packages/terminal-native-canvas/scripts/prototype.ts`：在隔离 core 里开一个干净的 shell，再起一个独立的 Electron 窗口，窗口里有工具栏、网页菜单、网页浮层、可拖动的小块和原生画布。终端 Host 原生模块在主进程里直接订阅终端，差分帧交给画布，画布收到的按键编码后经同一个订阅写回 core。这个窗口不进桌面工作台，默认路径不加载它。
- 两种层级都能切：画布在网页之上（`--layer above`），或在网页之下、网页对应区域透明（`--layer below`）。绘制节奏也能切：CADisplayLink 回调里画（`display-link`），或差分帧一到就画（`immediate`）。

## 测量

同一台 Mac（Mac14,10，macOS 26.7.3），同一个隔离 core 里同一个 `zsh -f` 终端，JetBrains Mono 14，窗口 1200×800 pt。120Hz 是内建 ProMotion 屏（2x），60Hz 是外接 1x 屏。延迟从合成按键注入算到 ScreenCaptureKit 报告该帧上屏，单位 ms，格式为 p50 / p95 / p99（有效样本数）。原始数据和报告在 SIGO-190 证据目录的 `key-to-pixel/` 下。

| 终端                                    | 60Hz                       | 120Hz                       |
| --------------------------------------- | -------------------------- | --------------------------- |
| Ghostty 1.4.0                           | 46.7 / 65.9 / 79.4（104）  | 52.6 / 81.1 / 106.6（120）  |
| Sigo WebGPU（Worker + OffscreenCanvas） | 35.5 / 49.4 / 57.1（88）   | 38.8 / 117.2 / 202.8（120） |
| 原生画布，CADisplayLink 节奏            | 48.5 / 89.7 / 134.6（106） | 61.6 / 99.0 / 156.9（120）  |
| 原生画布，帧到即画                      | 40.9 / 59.1 / 81.3（118）  | 55.6 / 121.3 / 207.8（119） |

原生链路逐段拆开（60Hz，各 40 次按键，p50，时间戳都取系统启动以来的秒数）：

| 段                                       | CADisplayLink | 帧到即画 |
| ---------------------------------------- | ------------- | -------- |
| 按键事件时间戳 → NSView 开始处理         | 6.0           | 6.2      |
| NSView → Electron 主进程 JS（napi 回调） | 2.6           | 2.5      |
| JS 写给 core → 回显的差分帧回到 JS       | 0.6           | 0.6      |
| 回显帧 → present                         | 6.4           | 0.5      |
| 同一轮的工具总延迟                       | 45.7          | 40.0     |

总延迟里约 30ms 落在 present 之后，也就是 WindowServer 合成、面板上屏与采集，大约两个 60Hz 帧。这一段 Ghostty、WebGPU 版、原生画布都要经过。原生画布能省掉的只有「渲染」和「等显示帧」两段，而 WebGPU 版在 Worker 里从转交差分帧到 GPU 画完的中位数本来就约 1.2ms（ADR-0018）。所以即使把 napi 那一跳（约 2.5ms）也挪进原生线程，离「快一帧」（60Hz 16.7ms、120Hz 8.3ms）仍差得远。CADisplayLink 节奏比帧到即画多出平均半帧，也印证了这一点。

## 层级

- **画布在网页之上**：网页菜单、对话框、提示这类浮层全被画布盖住（截图 `layer-above-overlays-hidden.png`）。要解决只能把每个浮层挪成原生窗口或单独的网页视图，不可行。
- **画布在网页之下、网页挖洞**：浮层自然盖在终端上（`layer-below-overlays-visible.png`）。不必开窗口级透明，`backgroundColor: #00000000` 加页面透明底就够；开 `transparent: true` 会丢标题栏和红绿灯（`layer-below-transparent-window.png`）。原生菜单（NSMenu、右键菜单）是独立窗口，两种层级都不受影响。
- 挖洞是可行解，但代价不小：
  - 鼠标事件落在网页上，选区、链接、拖放留在网页一侧（与现在的指针层归属一致）。按键却要交给原生视图当第一响应者，而网页视图是它的兄弟视图、不在响应链上，网页里的快捷键（⌘K 等）会收不到，要在原生侧重做或转发。
  - 读屏用的可见行 DOM 镜像（SIGO-188）和原生画布是两套坐标。
  - 窗格矩形经 IPC 同步，拖分隔条或改窗口尺寸时原生视图至少慢网页一跳。
  - 每一层盖在终端上的网页元素都必须保持透明底。
  - 拖放在两种层级下的表现没有实测（偏差记在 SIGO-190 证据），按 AppKit 的命中规则推断：挖洞时网页收得到 dragover/drop，画布在上时网页收不到。

## 决定

- 不采用原生画布。桌面终端继续由 Worker 里的 wasm + WebGPU 渲染器画（ADR-0018），SIGO-187 照计划把它设为默认。
- 不采用的理由按判据逐条：
  - 按键到像素：60Hz 与 120Hz 下原生画布都没有比 WebGPU 版快一帧，反而慢 5–23ms（p50）。
  - 层级：挖洞有可行解，但前提「快至少一帧」不成立，不值得承担焦点、快捷键、读屏、布局同步上的额外复杂度。
  - P5 退出标准「追平 Ghostty」：在同一工具下，WebGPU 版的 p50 已低于 Ghostty（60Hz 35.5 对 46.7，120Hz 38.8 对 52.6）。
- 原型代码已删除，不再随仓库构建，`rust:check` 也不再包含它。需要复测时按「原型」一节的命令从 git 历史取回；取回后仍是 opt-in：默认路径不加载，默认构建也不编原生部分（要用时 `SIGO_NATIVE_CANVAS_BUILD=1 pnpm build`），`rust:check` 只编平台无关的按键编码、布局换算、预编辑编码并跑单测。这样渲染器 crate 改接口不会挡住质量门（SIGO-187 拆出 `GpuShared` 时原型就被这样挡过一次）。

## 考虑过的方案

- **把原生画布的绘制与显示帧挪到专用线程、Host 写入也在原生侧做**：能省掉 napi 一跳和主进程排队（约 2.5ms），渲染本身已经约 1ms，加起来到不了一帧，换来一套跨线程状态同步。
- **整窗原生、网页只做侧栏**：等于换掉 Electron 外壳的一大半，不在 SIGO-175 范围（桌面留 Electron 已定）。
- **用 `WebContentsView` 把网页浮层叠到原生画布之上**：每个浮层都要单独建网页视图、跨视图同步状态，比挖洞更重。

## 后果

- 这台机器上按键到像素的大头是系统事件投递（约 6ms）和 present 之后的合成上屏（约两帧），换渲染器形态改变不了。后续优化延迟应看输入投递与帧节奏（例如 Worker 帧到即画的门槛、Host 的出帧合并），不在原生画布上投入。
- 重新评估的条件：P0 的按键到像素在同一刷新率下显示 WebGPU 版比 Ghostty 慢至少一帧，或 Chromium / Electron 的合成路径变化让 Worker 画布多出一帧。复测直接用原型入口和 `key-to-pixel run --pid`。
- 原型的按键编码是自带的 xterm 传统编码；SIGO-186 起按键在 Host 编码（`observation.key()`，[ADR-0017](./0017-terminal-host-owns-terminal-state.md)「键鼠编码在 Host」），如果以后取回原型、重启原生路线，应改为发语义按键。
- 测量的限制：各轮在不同时间跑，机器上同时有其他 worktree 的构建和测试（load average 9–33）；ProMotion 屏的 p95/p99 波动大；Ghostty 120Hz 那轮的窗口被系统压到 1200×252；WebGPU 60Hz 有效样本 88 个，不足 100；没有手机慢动作校准。结论依据的是 p50 的方向和逐段拆解，没有依赖小于一帧的差值。

## 2026-12-03 修订说明（SIGO-318）

[ADR-0028](./0028-local-terminal-presentation.md) 已将终端架构由「终端 Host + Worker/OffscreenCanvas 提交」改为「解析 worker 跑 wasm `libghostty-vt` + 屏幕 SharedArrayBuffer + 主线程单画布 WebGPU 提交」。SIGO-318 在同机安静环境（Mac14,6，JetBrains Mono 14，1200×800 pt，每组 120/120 有效样本）下重新对比 Ghostty 1.4.0 与当前 Sigo 桌面，完整数据与分段瓶颈定位见 [当前架构下终端渲染与 Ghostty 同机对比](../research/terminal-renderer-vs-ghostty.md)：

- **120Hz 结论得到加强并消除原尾部缺陷**：当前 Sigo 桌面 120Hz 为 **30.8 / 39.6 / 40.8 ms**（p50 / p95 / p99），全面快于同机 Ghostty 1.4.0（**31.3 / 47.1 / 51.2 ms**），彻底解决了旧 Worker 版 120Hz p95/p99 117.2 / 202.8 ms 的尾部抖动。
- **60Hz 结论被部分推翻（触及原重评线）**：当前 Sigo 桌面 60Hz 为 **57.2 / 63.7 / 64.9 ms**，比同机 Ghostty 1.4.0（**40.9 / 48.0 / 57.0 ms**）慢约 **1 个 60Hz 显示帧（p50 +16.3 ms）**，也慢于旧 Worker 版（35.5 / 49.4 / 57.1 ms）。分段实测证实，主线程解析、提交与 GPU 完成总计仅 **10.74 ms**（与 120Hz 的 10.32 ms 一致），多出的整整一帧落在主线程 WebGPU 提交进入 Chromium `BeginMainFrame` → Commit → Viz → WindowServer 的合成路径。
- **决策维持**：仍**不重启 macOS 原生画布**——120Hz 已全面胜出、4+1 多窗格 60Hz 也不慢于 Ghostty（218.3 vs 256.3 ms），原生画布的网页浮层/焦点/快捷键/读屏代价依然不划算。60Hz 合成帧差距、50 MiB SGR+CJK 吞吐（37.4 vs 46.8 MiB/s）与刷屏 CPU 开销已按候选清单沉淀在 [SIGO-318 研究报告](../research/terminal-renderer-vs-ghostty.md) 中后续定向优化。
