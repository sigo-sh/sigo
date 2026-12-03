---
status: accepted（输入来源改为本地 VT、单画布单上下文与 WebGL2 回退由 ADR-0028 修订）
---

# 一份 Rust + wgpu 终端渲染器，部署成 wasm + WebGPU 与原生 Metal 两种形态

终端状态归了终端 Host（[ADR-0017](./0017-terminal-host-owns-terminal-state.md)）之后，渲染端只剩画：拿到屏幕差分，画出来。现有渲染器是 ghostty-web 的 `CanvasRenderer`，在主线程上逐格调用 Canvas 2D 的 `fillRect`/`fillText`。240×70 的大窗格持续滚屏时，每帧要画一万六千多格，单这一项就要 8–24ms（SIGO-154 基线），和 React 工作台、输入法挤在同一个主线程上，4K、高 DPI、多个大窗格同时刷屏都没有余量（SIGO-175）。我们决定用 Rust + wgpu 写一份自己的渲染器 `packages/terminal-renderer`：Web 与桌面编成 wasm，在 Worker 里用 WebGPU 画到 OffscreenCanvas；同一份 crate 留给 macOS 原生画布原型编成原生 Metal 版（SIGO-190）。取代 [ADR-0013](./0013-web-terminal-view-owns-input.md) 中「渲染器暂时复用 `CanvasRenderer`」的部分；ADR-0013 的「输入层由 Sigo 自有」不变。

## 决定

- **一份 crate、两种形态**：`crates/renderer` 分四层。`grid` 应用差分帧 v1，维护屏幕镜像并记脏行；`color` 按主题解析颜色（规则照抄渲染端镜像 `mirror.ts`）；`atlas` 是按需光栅、货架式装箱的单通道字形图集，光栅交给 `Rasterizer` trait；`scene` 把脏行换成 GPU 实例；`gpu` 只认 wgpu 设备、队列和一张目标纹理，与平台无关。平台相关的只有 `web.rs`（wasm-bindgen 导出、WebGPU 画布、OffscreenCanvas 2D 光栅器），原生形态以后加自己的 surface 与光栅器。
- **绘制模型**：每格一个实例，一个四边形同时画底色、字形覆盖度、下划线与删除线（SIGO-184 起字形另成一趟实例，见「Rust 字体栈」）；光标是末尾四个纯色实例（实心块、竖线、下划线，失焦时 1px 空心框）。整屏一次实例化绘制。实例缓冲常驻 GPU，每帧只上传脏行与光标的实例区间。混色在 gamma 空间里做（`mix(底, 字, 覆盖度)`，画面格式取非 sRGB），与 Canvas 2D 的合成一致，所以新旧渲染器能逐格对照。
- **在 Worker 里画**：`@sigo/terminal-renderer/client`（React-free）在终端视图给的容器里建画布，`transferControlToOffscreen` 后连同外观交给一个模块 Worker；Host 的差分帧在主线程解码给屏幕镜像（输入层要读终端模式与光标）之后，原样转移给 Worker，由 Worker 里的 wasm 再解一次、画出来。主线程不参与绘制。终端视图新增 `renderer` 选项（`ExternalTerminalRenderer`：`attach` / `configure`），有它时视图只推外观（格子度量、DPR、字体、主题色、光标样式、焦点），自己不画。
- **帧节奏**：Worker 在距上次绘制超过 1/120 秒时收到新内容就立刻画（下一个宏任务），不等自己的动画帧；连续输出时退回动画帧合并，一帧最多画一次。Chromium 里 Worker 的动画帧与页面同一个垂直同步，内容在帧中间到达时要多等将近一帧（SIGO-176 基线中 paint 一跳的「多等一帧」）；这样改后，从转交差分帧到 GPU 画完的中位数在 Chromium 从 18.5ms 降到约 1.2ms（本机实测）。
- **WebGPU 画布自己管**：不用 wgpu 的 `Surface`，在 `web.rs` 里直接配置 `GPUCanvasContext`，每帧把 `getCurrentTexture()` 包成 wgpu 纹理画上去。原因是 wgpu 每次 configure 都重设画布宽高，而 WebKit 里 Worker 一旦改过 OffscreenCanvas 的宽高，WebGPU 画面就不再上屏。画布像素尺寸只由主线程在转交前定，尺寸变了就换一块新画布（`canvas` 消息）。
- **字形先用浏览器字体栈（SIGO-182 阶段，SIGO-184 起由下一条取代）**：本阶段的 `Rasterizer` 是 Worker 里的 OffscreenCanvas 2D：每个字形用 `fillText` 光栅一次，读回覆盖度进图集，与现有渲染器同一套字体与基线，画面逐格一致。macOS 上 Chromium 的 canvas 文字默认带 CoreText 笔画加粗，现有渲染器在可见画布上用 `-webkit-font-smoothing: antialiased` 关掉它；Worker 里的画布没有样式，改用 `textRendering = "geometricPrecision"`，实测墨量与 antialiased 逐值相同。页面用 `@font-face` 随包的字体（JetBrains Mono）在 Worker 的字体集里不存在，client 从页面样式表收集同族的 `@font-face`，交给 Worker 再登记一次。rustybuzz 整形、swash 光栅、系统字体与几何字形由 SIGO-184 换上。
- **Rust 字体栈（SIGO-184）**：字形改由 `font/` 模块出：内置 JetBrains Mono 常规 / 粗 / 斜 / 粗斜四个静态字重（OFL，编进 wasm，约 460KB），主线程在「本地字体」权限已授予时经 `queryLocalFonts` 读用户选的字体与一套 Nerd Font 交给 Worker（不主动弹授权框，单个文件 ≤ 32MB）。每个字素簇按「几何字形 → 主字体 → 本机回退族 → 内置字体 → 浏览器字体栈」解析：方框线、块元素、Powerline 分隔符、盲文按取整后的格线尺寸直接画；字体字形以一行里同字体同样式的连续格子为一段交给 rustybuzz 整形（cluster 即格子序号，连字与组合字符按格定位，不累加 advance），swash 光栅灰阶覆盖度或彩色字形；字体栈里没有的（中日韩、彩色 emoji、读不到字节的本机字体）仍由 Worker 里的 OffscreenCanvas 2D 用浏览器字体栈画。字形另成一组实例，画在格子之后、光标之前，可越出格子；图集分覆盖度与预乘 RGBA 两页，按需翻倍增长，到上限回收（清空后按当前屏幕重建）。DPR 由 client 用 `(resolution: Ndppx)` 媒体查询跟踪，跨屏后重定画布并重新光栅。中日韩与 emoji 字体动辄几十上百 MB，不读进 wasm 内存，是这一取舍的主要原因。
- **构建与质量门**：`packages/terminal-renderer` 是独立的 Cargo 工作区（不依赖 Zig，与 Host 互不拖累）。`pnpm build` 用 cargo 编 `wasm32-unknown-unknown` release，再用与 `Cargo.lock` 同版本的 wasm-bindgen（缺了就 `cargo install` 进 `~/.cache/sigo/wasm-bindgen/<版本>`）生成 `--target web` 胶水到 `wasm/`，Worker 经 `package.json` 的 `#wasm` 引用。`pnpm rust:check` 跑 fmt、原生与 wasm32 两个目标的 clippy（`-D warnings`）和原生 cargo test。缺工具链时与 ADR-0017 同一约定：本机写占位胶水并说明（SIGO-187 起没有别的渲染器可退，窗格报「终端渲染器不可用」），CI 直接失败。
- **性能门禁（接缝 3）**：`packages/terminal-renderer/src/perf.test.ts` 在 Chromium 与 WebKit 的 Vitest 浏览器模式里，用终端 Host 原生差分器录下的差分帧序列测 240×70 流式输出每帧耗时（到 GPU 做完）、Worker CPU 耗时和回显延迟，SIGO-187 起加 P2 两项：4K 单窗格（2x DPR）每帧耗时、四个四分之一 4K 窗格在同一设备上同时刷屏的每批绘制耗时（只报告）。SIGO-182 时同一份帧还喂给旧渲染器作对照，SIGO-187 删掉旧渲染器后去掉。换算成本机标尺倍数后与 `perf/<浏览器>-<平台>.json` 比，2.5 倍阈值、1ms 余量、超阈值重测一次（SIGO-154 方法）。2026-12-03 修订（SIGO-282）：墙钟读数在质量门里随负载与 GPU 争用抖动，这项门禁移出 `pnpm check`，改由 `pnpm perf`（`SIGO_PERF=1`）在安静的机器上跑；质量门里的渲染测试只按画面与帧数断言，不看墙钟。
- **唯一的渲染器（SIGO-187）**：SIGO-182 的开关 `sigo:debug:terminal-renderer` 已删除；SIGO-189 让浏览器与经中继的电脑也走 Host 差分之后，ghostty-web 依赖、主线程 `CanvasRenderer` 路径、本地 VT 解析与本地按键编码一并删除。终端视图只认屏幕镜像（`model`）加渲染器（`renderer`），两者必填；环境既没有 WebGPU 也没有 WebGL2 时窗格报「终端渲染器不可用」，远程 Host 通道打不开时报「终端 Host 不可用」，不再有退路。接缝 A 的旧性能门禁（terminal-view perf-baseline / perf）随旧渲染器删除，性能门禁只剩本包的 `perf.test.ts`。OSC 8 超链接自 SIGO-193 起随屏幕帧的链接区段送到镜像，与文本里的 URL 一样可点。
- **一个设备画全部窗格（SIGO-187）**：一个页面一个渲染宿主（`createTerminalRendererHost`，默认页面共用一个）：一个 Worker、一个 `GPUDevice`、一套管线（`GpuShared`），每个窗格开一个渲染器（`createTerminalRenderer` → `WebRenderer`），只持有自己的 uniform、实例缓冲、图集纹理与画布上下文。Worker 消息都带窗格号；同一绘制批次里有新内容的窗格一起画、一起提交，等一次 GPU 完成。窗格关闭时释放它自己的 GPU 资源；视图隐藏且不保留画布时（`setRetainCanvas(false)`）渲染器释放画布像素（`release`），网格留在 Worker 里，显示时按尺寸建回画布整屏重画。本机字体字节在 Worker 里存一份，同族窗格共用。
- **WebGL2 回退（SIGO-187）**：Worker 建宿主时先试 WebGPU，拿不到适配器（或宿主以 `backend: "webgl2"` 强制）时改用 wgpu 的 WebGL2 后端。GL 上下文跟画布绑定，所以回退时每个窗格自己一个设备，画布由 wgpu 的 `Surface` 管，尺寸变化时 Worker 改画布宽高（WebGPU 下仍是主线程换画布）。主线程等 Worker 报定后端再建画布。着色器只用 `textureLoad`、整数纹素、R8 与 RGBA8 页，WebGL2 下同一套管线可用；图集等资源按窗格各建一份。
- **格子度量归视图（SIGO-187）**：有外部渲染器时终端视图不再建 `CanvasRenderer`，自己量格子（`metrics.ts`，算法与 `CanvasRenderer.measureFont` 相同，两条路径网格逐像素一致），指针层经 `PointerPaint` 接口拿度量；选区、链接只经交互图层推给渲染器。

## 网格交接的位图合成（SIGO-274）

网格变化时，页面短暂拷贝一屏已绘制的像素，保护替换 backing 时的旧画面。Worker 绘制新网格，返回对应代次的 `ImageBitmap`。页面先让实时画布在旧屏背后经过三个动画帧，再将新位图放在实时画布背后、提交命中几何并释放等候的差分。至少再经过五个动画帧才检查保护层能否回收；Electron 可在窗口合成之前就从 backing 读到不透明像素。页面只在交接时整屏复制，在回收时最多连续八个动画帧各检查一个像素的透明度；后续输出到达时仍可触发回收。终端差分、文字、光标和选择区继续在 Worker 中绘制。主线程复制的时间随实际像素数增长，应在同机的持续拖动测试中观察。

同一窗格最多有一张在途的交接位图，连续请求只保留最新的待捕获快照。按 RGBA8 字节为旧 backing、保护层最大尺寸、新 backing 和在途位图预留整窗额度。分配成功后，其他窗格也能看到该预留；交付或失败后按驻留画布重新核算。

## 主线程解码 vs Worker 直通的评估记录（SIGO-183）

现状是两跳：Host 的差分帧先在主线程解成屏幕镜像（输入层要同步读终端模式、光标与选区文字），再以转移的方式交给 Worker，Worker 里的 wasm 解第二遍、画出来。评估过的替代方案是端口直通：帧不进主线程，Host 端口直接把 `ArrayBuffer` 交给渲染 Worker，主线程不镜像、不解码。

SIGO-183 在桌面 Host 路径上用真实 core 实测（PTY 吞吐 47 MB/s 刷屏，100 次按键）：

| 指标                             | 读数                     |
| -------------------------------- | ------------------------ |
| 回显（按键 → 回显帧）            | p50 2 帧，p95 3 帧       |
| 追踪器总延迟                     | p50 24.6ms               |
| 主线程两跳 input / paint         | p50 2.7ms / 5.4ms        |
| uplink                           | p50 0.38ms               |
| core 一跳（写入 → 回显差分到达） | p50 15.1ms；空闲时 6.4ms |

主线程的 input 与 paint 两跳合计约 8ms，刷屏时并没有成为增长项；从空闲到刷屏多出来的约 9ms 全在 core 一跳，是 core 与 Host 在 47 MB/s 输出下的排队。把解码挪进 Worker 省下的只是主线程的一小段同步工作，不会缩短这段排队，也改变不了回显仍要等下一帧的结果。

保留主线程镜像的理由是输入层：同一轮任务里要按 DECCKM、鼠标上报、bracketed paste 等模式位决定按键与粘贴怎么发，按光标位置摆输入法与候选框，按选区文字复制。直通之后这些状态要么在 Worker 里另存一份再同步回主线程，要么把输入层也搬进 Worker；前者是两份状态的一致性问题，后者要把 DOM 焦点、输入法与指针事件一起跨层。当前收益不抵这份成本，所以不迁移。

重评条件：

- 单帧的主线程解码（含镜像应用）进入帧预算：240×70 刷屏时这部分 p95 接近一帧（120Hz 8.33ms），或长帧归因到解码与镜像。
- 输入层不再依赖主线程镜像：模式位、光标与选区文字改由 Host 或 Worker 提供，主线程不再需要同步镜像。

帧转移本身不拷贝，两跳的额外成本只是多解一次；如果以后要动，先给「主线程解码 + 镜像应用」单独计时，再按上面的门槛判断。

## 考虑过的方案

- **继续优化 Canvas 2D**（脏格合批、按颜色分组 `fillText`）：能省一部分，但仍在主线程上逐格调用 2D API，大窗格的绘制开销与格子数成正比，4K 与多窗格同刷没有余量；字形质量也被浏览器的 canvas 文字路径限制。
- **TypeScript + 原生 WebGPU**：省掉 wasm 构建链，但原生画布原型（SIGO-190）就得再写一份 Metal 渲染器；Rust + wgpu 一份代码覆盖两种形态，字体栈（rustybuzz、swash）也在 Rust 生态里。
- **WebGL2 起步**：兼容面更大，但 Chromium 与 Safari 都已默认带 WebGPU，Worker 里用 WebGPU 画 OffscreenCanvas 是更直接的路径；WebGL2 作为 wgpu 后端回退由 SIGO-187 加，不另写一套。
- **用 wgpu 的 `Surface`**：省几十行，但它在 configure 时重设画布宽高，触发 WebKit 的上屏问题（见上）。

## 后果

- 本机构建与 `pnpm check` 的渲染器部分需要 cargo 与 `wasm32-unknown-unknown` 目标（`rustup target add wasm32-unknown-unknown`），首次构建会装一份 wasm-bindgen-cli；CI 两个 job 都要装这个目标。
- 中日韩与彩色 emoji 仍经浏览器字体栈光栅（SIGO-184），WebKit 下这部分字形带 CoreText 笔画加粗；没有本机 Nerd Font（或没授权）时 Nerd Font 图标显示为缺字框，Powerline 分隔符不受影响（几何字形）。
- **交互图层（SIGO-185）**：选区、悬停链接、滚动条、预编辑串与回看位置仍归主线程的终端视图（指针层、输入层），视图每次变化把整份图层（`ExternalRendererOverlay`）经同一个 Worker 通道推给渲染器，Worker 与差分帧按收到的顺序应用；渲染器在格子之上画选区色、链接下划线、滚动条与预编辑格，光标闪烁由 Worker 自己按 530ms 切亮暗、只重写光标实例。回看历史不在 Worker 里另存：视图把视口顶部可见的历史行（主线程镜像里已按主题解析的格子）随图层推过去，屏幕行整体下移。Host 帧到达时视图当场（同一任务）挪输入框、推图层，候选框不慢一帧。
- **预测回显图层（SIGO-191）**：宿主算好的预测字随交互图层推给渲染器（Worker 里单独的 `setPrediction` 入口），渲染器在格子与光标之上、预编辑之下画字格底 + 前景字 + 底部 1px 细线（预测样式），光标改画在最后一个预测字之后；回看时不画。`readText` 读到的视口文字含预测字（它们也画在画面上）。预测与确认规则见 ADR-0017「本地预测回显」。
- WebKit 的 Worker 画布关不掉 CoreText 笔画加粗；SIGO-184 起拉丁字形由 swash 光栅，两个浏览器逐像素相同，只剩浏览器字体栈回退的字形（中日韩、emoji）受影响。
- 桌面验收读画面改读渲染器画上的视口文字（`readText`，Worker 用网格与图层拼出，常驻开发埋点 `window.sigoTerminalHost.screenText`），不再靠拦截 2D 画布的 `fillText`。它证明的是「Worker 画的那份网格里有什么」，像素层面的正确性由 `render.test.ts` / `panes.test.ts` 的逐格并排比较负责。
- 主线程仍保留一份屏幕镜像给输入层读终端模式、光标与选区文字；它只应用差分帧，不绘制。差分帧在主线程与 Worker 各解码一次，端口直通 Worker 的评估记录见上节「主线程解码 vs Worker 直通的评估记录」。
- **亚行平滑滚动、矩形选区与搜索高亮（SIGO-192）**：回看历史可以停在两行之间。视图把位置记成整行 `offset` 加不足一行的小数，图层多推视口之上那一行并带 `scroll`（CSS 像素）；渲染器把那一行的实例排在实例缓冲末尾（与格子一起先画），格子与字形在着色器里整体下移 `scroll`（取整到设备像素），滚动条实例带 `PINNED` 不动。只改 `scroll` 的帧不重建格子（`Overlay::same_cells`），跨过整行时历史变了才整屏重建；`perf.test.ts` 加「回看平滑滚动」两项进门禁。像素滚轮直接跟手（惯性用系统的动量事件），按行 / 按页的滚轮缓动过去。选区可以是矩形；搜索匹配按 Ghostty 默认的 `search-background`（#FFE082）与当前项 `search-selected-background`（#F2A57E）换格子颜色，选区盖过匹配。
- **原生 Metal 形态（SIGO-190）**：原型做了、同机测了按键到像素，原生画布没有比 Worker 里的 WebGPU 版快一帧，不采用，见 [ADR-0019](./0019-macos-native-canvas-prototype.md)。crate 的平台无关分层（grid / scene / atlas / font / gpu）在原型里原样复用，这一层设计不变。
