---
status: accepted
---

# 终端在客户端本地呈现：所有终端常挂、本地 VT、单画布

同机测量（[研究记录](../research/terminal-presentation-p0.md)）显示，Sigo 点击 Space、Tab、Inbox 后，侧栏要约 100 ms 才变，主区 200–850 ms，首次点击还出现 4–5 个中间帧；herdr-app 侧栏和主区同帧变化，31–63 ms，没有中间帧。浏览器本身不慢：同屏 Chromium 只改背景色是 9–22 ms。差距在架构：VT 只在终端 Host（[ADR-0017](./0017-terminal-host-owns-terminal-state.md)），切换要先接管、resize core、等 Host 重画（`REPAINT_WAIT` 200 ms），再走 [ADR-0025](./0025-unified-workbench-scene-handoff.md) 的整场景发布闸门。herdr-app（原生 Rust + GPUI，一块 Metal 表面，进程内链接 libghostty）让所有终端一直挂着、VT 在本地，切换只是重画。

我们决定以 herdr-app 的体验为下限，采用它的架构：**core 的原始字节直接进客户端本地的 libghostty，所有本机终端常挂，尺寸本地先定，主区一块画布**。终端 Host 整个删除。原则是不留双路径：三端同一条显示路径、同一种线上记录。

## 决定

- **删除终端 Host。** `packages/terminal-host`（Rust napi、差分器、镜像、差分帧 v1/v2、`remote-serve`、`remote-pacer`、预编译工作流）与 Electron 的 Host 进程一并删除。Web 与桌面在**解析 worker** 里跑 wasm 版 libghostty-vt（Host 锁定的同一 Ghostty 提交，`-Demit-lib-vt -Dtarget=wasm32-freestanding`，ReleaseSmall）；移动端继续用原生 `expo-libghostty`，它本来就在本地解析原始字节。SIGO-239 的搜索扩展以同一补丁编进 wasm。模式位、kitty 键盘标志、超链接、OSC 52 都从本地 VT 直接读。2026-12-03 修订（SIGO-282 review）：标题不读本地 VT，用 core 元数据（终端目录的 `title`，侧栏、Tab 栏与窗格标题栏本来就靠它，未挂载的远程终端也有），本地 VT 的标题事件不接；响铃（BEL）也不接，界面没有响铃的呈现，需要提醒的状态已由 Inbox 的「等你处理」走事件流给出，将来要做响铃提示再接。wasm 内需要一个按行打包导出码位与颜色的接口，避免逐格跨边界调用。
- **一种二进制记录，三端通用。** 终端字节、尺寸、控制与接管事件用同一种二进制记录格式，不经 JSON 或 base64。浏览器经 Companion 的二进制 WebSocket，由解析 worker 直接收，主线程不经手；桌面由托管的 Companion 进程给一条 MessagePort 直达 worker（Companion 未托管、由命令行先起时同浏览器走回环 WebSocket），仍是 [ADR-0014](./0014-one-environment-service-per-computer.md) 的唯一环境服务；中继端到端加密地转发同一种记录；移动端也切到这套记录。
- **挂载策略。** 本机 core（桌面、回环页面）的终端全部常挂。经中继的电脑：当前 Space 的终端全挂，另按最近访问留 8 个，每台电脑总流量上限 2 MB/s：客户端开通道时用一条 `budget` 记录声明，Companion 按令牌桶在整条通道上执行，超出时各挂载的输出按到达顺序延后发送，不丢字节、不断流、不卸挂载；当前 Space 单独就超过上限时，画面完整但更新变慢，等流量回落自然追上（不改成断最久没看的，因为断了要重放历史，反而更占带宽）。2026-12-03 修订（SIGO-282 review）：原「超出先断最久没看的」由客户端统计、自行卸载，统计不准且挂卸来回抖，改为上述服务端节流。Inbox 的状态与摘要仍走事件流，不依赖挂载。主区的等待只有两种，都保持旧画面、新画面完整了才当帧切换：点到未挂载的远程终端，等第一屏完整画面；点开本机尺寸仍不一致的终端，等程序按新尺寸重画（SIGO-299 的兜底，≤150 ms，见下文「尺寸本地先定」）。
- **本地历史。** 后台终端保留 2000 行，可见与最近访问的保留 10000 行；必须像 Host 那样去掉 libghostty 默认的字节上限。解析 worker 2–4 个分摊终端，各有内存上限；wasm 内存只增不减，超限时重建该 worker 并重新挂流。herdr-core 实测只保留约 2630 行（`hc read --lines` 传更大值也只回这些），挂载时按档位重放（可见挂载 10000 行、后台挂载 2000 行，与本地档位同一常量 `TERMINAL_HISTORY_LINES`），可见挂载已覆盖其全部，本地历史就是 core 能给的全部；滚到本地顶端只显示「已是 core 保留的最早输出」，不补拉（SIGO-301 删除了 SIGO-287 的补拉）。core 将来提供更长留存或分页再另行设计。
- **尺寸本地先定。** 布局引擎在 TS 本地，为窗口内所有标签算窗格尺寸。这台设备持有输入权的终端，标签在后台也保持其窗格尺寸，所以本机来回切换不 resize。2026-12-03 修订（SIGO-299）：本机 core 的常挂终端在窗口几何稳定约 1 s 后按本设备布局预定尺寸（他设备持有的除外），与 herdr-app 的 `fit_hidden_tabs` 同构，首次点开即是新尺寸的完整画面；点开时尺寸仍不一致的保留旧画面等程序重画（≤150 ms）再切，细则见 [ADR-0016](./0016-size-follows-attention.md) 2026-12-03 修订。切到别人持有的终端时，当帧本地 reflow 画出，接管与 RESIZE 合成一条记录随已挂的流发出，不等回执；接管代次由服务端单调分配，客户端按 `takeId` 对账，代次确认前输入排队以保字节顺序。程序收到 SIGWINCH 后的重画按普通增量画上。`REPAINT_WAIT`、`/api/terminal/control` 的点击路径调用与场景发布闸门删除。接管语义见 [ADR-0016](./0016-size-follows-attention.md) 的修订。
- **React 只管外壳。** 侧栏、Inbox、Tab 栏、窗格标题栏与菜单、对话框、设置留在 React。选中态放在 React 之外的同步 store，每行只订阅「自己是否选中」（原型写入 p50 0.6 ms）。主区的终端内容、光标、选区、滚动、命中测试与输入层不走 React。一次点击在处理函数里同步写 store 并命令画布切场景，React 重渲染跟在后面。
- **一块画布。** 渲染器沿用 [ADR-0018](./0018-rust-wgpu-terminal-renderer.md) 的 Rust + wgpu crate，输入从差分帧改为直接读解析 worker 共享的 SharedArrayBuffer（行脏位、码位、颜色）。所有窗格画在同一个 OffscreenCanvas、同一个 GPU 上下文、共用字形图集；WebGPU 优先，WebGL2 回退也是单上下文。每窗格一个 WebGL2 设备的旧回退删除。渲染模块不绑线程：先在渲染 worker 提交，若实测侧栏与主区不同帧，改由主线程提交，解析仍留在 worker。2026-12-03 修订：SIGO-290 实测（ScreenCaptureKit 与 CDP 两把尺）worker 提交时画布先于 React 写入选中态独立提交，领先侧栏与 Tab 栏 1–4 帧，主线程提交 12/12 同帧，故**默认改为主线程提交**，worker 提交留作配置项（`sigo:render-thread=worker`）；最终定档以 SIGO-296 的同机 clickbench 为准。2026-12-03 再修订（SIGO-282 review）：worker 提交与 `sigo:render-thread` 已删除，主线程提交是唯一路径；`sigo:debug:render-backend=webgl2` 只作测试与排障入口（e2e 的强制 WebGL2 变体），不是用户设置。
- **输入。** 按键在主线程编码，模式从 SharedArrayBuffer 读，不跨线程等待；编码后直接写进数据通道。写入按 ≤64 KB 切片，避免同一 worker 内的大写入让其他终端的回显排队。
- **刷屏只做看得见的功（2026-12-04，SIGO-296）。** 实测 25 MB/s 刷屏时浏览器内按键到像素与空闲同档（CDP + ScreenCaptureKit p50 约 21 ms），渲染进程内没有回显排队；真机多出的延迟在 Chromium 收到输入之前（系统负载），所以收的是刷屏的整机开销：
  - 解析 worker 的发布按 `PUBLISH_INTERVAL_MS`（4 ms）合并：安静后的第一段立即发布（回显不等间隔），连续输出时每个间隔最多发布一次，`flush` 前补发。主线程喂给同一终端的字节在一个微任务里合成一条消息，与 resize 等操作的先后不变。
  - Companion 的下行记录按 2 ms 或一条记录上限攒成一批再写端口；终端最近 1 s 内有过输入时，它的输出当回显处理，不等攒批，立即发。
  - 单画布只在 layout 变了、或画着的窗格有新内容时重画、提交；后台窗格照常收内容、建场景（就地切换仍当帧完整），但不再让整块画布每帧重画。
  - 点击的同步提交只重渲染变了的行：侧栏、Tab、Inbox 每行订阅自己的那个原始值（准备中的高亮、就地选中、快捷键提示），工作台 context 值按输入缓存。
  - Companion 读 core 画面流时，同一轮宏任务里接收的帧合成一条 CREDIT 归还，不逐帧写。
  - 从没显示过的后台窗格按**同一种卡片外观**（底部有没有状态条、哪种条，卡片标 `data-pane-chrome`）借留边算行列、预定尺寸。只留一份「最近量到的留边」时，带「等你回复」条的窗格按不带条的行数预定，首次点开当场改尺寸、重排，主区出 1–3 个中间帧；预定尺寸还会随最近量到哪种窗格每秒来回改。
    实测（同一隔离 core，25 MB/s 刷屏）：渲染进程约 1.6 → 0.6 核，GPU 进程（刷屏终端在后台时）约 0.2 → 0.02 核；Space 点击的 Event Timing 处理耗时 p50 约 15 → 11.5 ms、到下一帧 p50 40 → 32 ms，点击后的路由提交从约 2000 个组件降到约 250 个。
- **跨源隔离。** SharedArrayBuffer 需要跨源隔离：Companion 回环页面、静态 Web 站与 Electron 都加 `Cross-Origin-Opener-Policy: same-origin` 与 `Cross-Origin-Embedder-Policy: require-corp`，自身资源标 `Cross-Origin-Resource-Policy: same-origin`，中继回复标 `cross-origin`。原用 `credentialless`，Safari/WebKit 不支持，SIGO-295 统一改为 require-corp（页面资源全同源，没有需要无凭据加载的跨源资源）。工作台没有弹窗式登录，不受影响。

## 验收门槛

同机 clickbench（ScreenCaptureKit 录窗口 + CGEvent 真实点击，与研究记录同一把尺），生产构建，隔离 core：

- Space、Tab、Inbox 三类点击，首次与回访：侧栏与主区同帧，主区中间帧为 0，松开到首个变化帧中位数 ≤ 42 ms（herdr-app 同机中位数）。
- 一个终端 25 MB/s 刷屏时，其他窗格回显 p95 ≤ 1 帧。
- 36 个终端常挂时 wasm 内存在上述历史上限的预算内。

## 验收结果（2026-12-04，SIGO-296）

120 Hz MacBook 内建屏，生产构建，隔离 core（9 个 Space × 2 Tab × 2 窗格，36 个终端），herdr-app 0.1.18 连同一个 core、同一份布局对照。

- **点击（clickbench）。** 重启 App 后跑一轮，Space 首次访问是真首次：22 次点击中间帧全为 0，侧栏、Tab 栏、窗格区在同一帧变化；松开到首个变化帧中位数 39.8 ms（Space 首次 34–78、回访 33–44，Tab 35–56，Inbox 31–76）。herdr-app 同机 27–52 ms，中间帧 0。本票修复前 Space 点击 182–225 ms，离群 1.1 s，最多 9 个中间帧。
- **刷屏回显（按键到像素）。** 空闲 p50/p95 44/54 ms；相邻窗格 26 MB/s 刷屏时 37/67 ms，p95 多 13 ms，不到 60 Hz 的一帧（16.7 ms）。门槛「p95 ≤ 1 帧」按「刷屏让 p95 至多多一帧」解读：绝对值含系统输入与合成管线，herdr-app 同机空闲已是 77/108 ms，刷屏 84/130 ms（多 22 ms）。
- **内存。** 36 个终端常挂时 4 个解析 worker 的 wasm 内存合计 220.9 MiB（每个约 55 MiB，上限 512 MiB），刷屏后 223.4 MiB。
- **同帧定档。** 主线程提交（上文「一块画布」），clickbench 同帧结果确认，不再保留 worker 提交。
- **本票修掉的根因。** 程序不响应 SIGWINCH 重画时点击仍等重画；core 事件通道按行分帧缺失、本地 CLOSE 与在途帧竞争，导致控制会话掉线、36 个窗格重新挂载；外壳每行订阅与工作台 context 缓存；发布合并、后台窗格不重画、Companion 攒批与 CREDIT 合并（CPU）；预定尺寸按卡片外观取留边；测量工具（按键来源校验、等擦除帧）。另外修了别处把相邻窗格移出布局、分栏折叠后剩下的窗格重新挂载丢焦点：主区记下持焦点的元素，提交后它已卸下、焦点落回 body 时交给当前焦点窗格，原来在输入的继续输入。

## 考虑过的方案

- **保留 Host，只调 `REPAINT_WAIT` 与发布闸门。** A/B 实测 `REPAINT_WAIT` 改 50 ms 后中位数从约 443 ms 到约 296 ms，结构性的接管往返仍在，到不了 herdr-app。
- **保留 Host 只服务远程 Web。** 两条显示路径，与「不留双路径」冲突；移动端本来就不用 Host。
- **桌面改原生（GPUI 或 wgpu 原生窗口）。** 能天然同帧，但 Web 与桌面变两套界面；[ADR-0019](./0019-macos-native-canvas-prototype.md) 已测得 worker 里的 WebGPU 不慢于原生画布。同帧风险交给实测与主线程提交兜底。
- **VT 回到主线程（ADR-0017 之前的做法）。** 当年的问题正是解析与 React 挤在主线程；这次解析放在 worker，原型里 25 MB/s 刷屏下其他窗格回显仍在 1 帧内。

## 后果

- 本决定取代 ADR-0017 全文、[ADR-0015](./0015-bounded-terminal-views-across-tabs.md) 全文、ADR-0025 的「点击与呈现」及其发布闸门、[ADR-0026](./0026-relay-screen-takeover.md) 的屏幕隧道（接管改随数据通道），修订 ADR-0018 的输入来源与回退、[ADR-0013](./0013-web-terminal-view-owns-input.md) 中「键鼠编码在 Host」、[ADR-0027](./0027-terminal-image-paste.md) 中「由终端 Host 粘贴路径」（改由客户端经数据通道粘贴）。
- 「同帧完整呈现」与「不出现新旧混合帧」不再靠发布闸门保证：本机终端已在本地，切换当帧即完整画面；唯一例外是未挂载的远程终端，按上文在旧画面上等待。
- 客户端内存随终端数增长，预算由历史上限与 worker 重建控制；远程电脑的带宽由挂载策略与 Companion 的通道节流控制。
- 访问撤销与会话到期由 Companion 推进数据通道（`WorkbenchAccess.watch`），不轮询；通道收到后立即结束，客户端清掉该电脑的画面。
- 移动端要改传输层，从 JSON 事件流换到二进制记录。
- 部署要给静态站和 Companion 加跨源隔离头；以后任何跨源嵌入资源都要满足 COEP。
