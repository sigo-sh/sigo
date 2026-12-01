---
status: accepted
---

# 终端状态由终端 Host 持有，客户端订阅屏幕差分

herdr-core 已经用原生 libghostty-vt 维护每个终端的屏幕，Sigo 却把它发出的字节转成 base64、包两层 JSON，经 Electron 主进程转发，渲染进程再用 wasm 把同一份输出解析一遍；解析、取视口、绘制、React 工作台和输入法全挤在渲染进程主线程（SIGO-175）。我们决定在 core 与客户端之间放一个 **终端 Host**：Rust 模块，链接与 herdr-core 锁定同一个 Ghostty 提交的原生 libghostty-vt，每个终端持有一份 VT 状态，按脏行产出屏幕差分；客户端（渲染端）只维护屏幕镜像并绘制，不再解析 VT。取代 [ADR-0004](./0004-terminal-experience.md) 中「Web 使用 WASM 作为仿真内核」的部分；ADR-0004 的接管语义、[ADR-0015](./0015-bounded-terminal-views-across-tabs.md)、[ADR-0016](./0016-size-follows-attention.md) 的语义不变，只是实现位置移到 Host。

## 决定

- **构建**：`packages/terminal-host` 是 Cargo 工作区。`crates/ghostty-vt` 用 Zig 0.16 从 `ghostty.json` 锁定的提交编出 libghostty-vt 静态库（`-Demit-lib-vt -Doptimize=ReleaseFast -Dcpu=baseline`，参数沿用 herdr-core）。SIGO-239 允许一处只读搜索扩展。上游搜索返回格子选区，字素内命中和尾空格的精确字节范围会在生成选区时丢失，因此在 Ghostty 搜索窗口生成候选前执行大小写比较。源码包和扩展各自校验 SHA-256，扩展只在本检出的构建目录应用。静态链接使用带版本的扩展符号，原生模块、预编译清单和 Host 握手记录扩展身份。`crates/host` 经 napi-rs 编成 `.node`。升级 Ghostty 跟随 herdr-core 的 `vendor/ghostty` 子模块重新校验扩展。搜索扩展限于查找和结果读取，Host v2 写入、粘贴和 PTY 保持原有契约。
- **桌面进程**：Host 在独立的 Electron utility process（`Sigo Terminal Host`）里运行，不与托管 Companion 合并：原生模块崩溃不带走 Companion，开发模式（不托管 Companion）也照常有 Host。
- **端口交接**：页面每次加载经 preload 向主进程要一条端口，主进程新建一对 `MessagePortMain`，一头随 `connect` 消息交给 Host 进程，一头经 `webContents.postMessage` 交给 preload，preload 用 `window.postMessage` 转进页面（contextBridge 传不了 MessagePort）。主进程之后不经手任何终端数据。端口上的首条消息是握手：Host 版本与链接进来的 Ghostty（版本、提交、库自报版本与优化档），或原生模块不可用的原因。
- **线上结构**：控制消息是结构化克隆的普通对象，由 `@sigo/terminal-host/contract` 的 schema 校验；终端数据是二进制 ArrayBuffer，不经 JSON 或 base64。Electron 的 `MessagePortMain` 只能转移端口，帧按结构化克隆拷贝过去（一次 memcpy）。端口协议版本从 0（只有握手）起，SIGO-179 升到 1（订阅与差分帧 v1，见下节），本机与中继共用同一帧格式。SIGO-229 将端口协议升至 2，接管请求和状态携带同一 `takeId`。屏幕差分与 core 协议保持原版本。 Web 开通道时声明端口版本，Companion 对旧缓存页面的缺省版本或版本不符返回 426。Web 验证下行首条 Host 握手后才开放端口。发布时应成套更新工作台、Companion 和原生 Host。加载器校验 `hostInfo.protocol`，旧预编译包或 `SIGO_TERMINAL_HOST_NATIVE` 指向旧模块时显示 Host 不可用。
- **预编译包不入库**：二进制按平台（mac arm64/x64、Linux x64、Windows x64）由 `terminal-host-prebuilds` 工作流编出、发布到 GitHub Release。仓库提交的 `prebuilds.json` 记录发布 tag、Ghostty 提交、搜索扩展身份与各平台 SHA-256。本机没有 Zig 时 `pnpm build` 按清单下载并校验，放进被忽略的 `prebuilds/`。拿不到时 Host 在握手里报告不可用原因。

## 端口协议 v1 与差分帧格式（SIGO-179）

**请求与消息**（结构化克隆的对象，`contract.ts` 校验）：渲染端发 `{kind:"subscribe", id, coreId, address}` 订阅一个终端（observe，只看），`{kind:"unsubscribe", id}` 取消；`id` 由渲染端生成、同一端口内唯一。Host 回 `{kind:"frame", id, frame: ArrayBuffer}` 与一次 `{kind:"end", id, reason}`，`reason` 是 `unavailable`（找不到 core 或终端）、`closed`（core 关流，如程序退出）、`lost`（连接断开或协议出错）、`cancelled`（订阅方取消）。端口关闭（页面重载、窗口关闭）时 Host 取消这条端口上的全部订阅。

**core 一侧**：每个订阅一条 core 连接，`hello`（framed）后核对 core id（socket 由装配方按「HC_SOCKET → 保存的选择 → 本机扫描」给出，Host 依次尝试），`terminal.attach` 用 `observe + resize_notifications`；RESIZE 先改原生 VT 的尺寸，DATA 写进 VT 后立即归还 credit；本机 VT 对查询序列的应答丢弃。出帧按约 120Hz 合并（两次至少隔 8ms，停下输出后一个间隔内补发）。

**差分帧 v1**（小端，编码 `crates/host/src/frame.rs`，解码 `src/frame.ts`）：

| 部分           | 字段                                                                                                                                                                               |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 帧头（8 字节） | `u8 版本 = 1`、`u8 类型`（1 整屏快照、2 增量、3 尺寸）、`u16 列`、`u16 行`、`u16 恢复世代`（屏幕帧使用，0 表示未标记）                                                             |
| 尺寸帧         | 只有帧头；后面紧跟一份整屏快照                                                                                                                                                     |
| 快照 / 增量    | `u8 标志`（bit0 带标题）、`u16 光标列`、`u16 光标行`、`u8 光标`（bit0 可见，bit1–2 形状：条 / 块 / 下划线 / 空心块）、`u32 模式位`、`[u32 标题字节数 + UTF-8]`、`u16 行数`，再逐行 |
| 行             | `u16 行号`、`u16 区段数`，逐区段 `u8 样式位`、`前景色`、`背景色`、`u16 格数`，逐格 `u8 宽度`（0 宽字符尾格 / 1 / 2）、`u8 字节数`、`UTF-8 字素簇`；每行格数之和等于列数            |
| 颜色           | `u8 标记`：0 默认色、1 调色板（+`u8` 序号）、2 真彩色（+`u8 r,g,b`）                                                                                                               |

- 快照带全部行与标题；增量只带 render_state 标脏的行（光标离开的行也会被标脏），标题变了才带。光标、模式位每份都带。
- 样式位与 ghostty-web `CellFlags` 同值：粗体 1、斜体 2、下划线 4、删除线 8、反显 16、隐藏 32、闪烁 64、暗淡 128。
- 模式位依次是 DEC 私有模式 1、66、2004、9、1000、1002、1003、1005、1006、1015、1004、25、1016，第 13 位是「在备用屏」——现有输入层编码按键与鼠标要读的就是这些。
- 模式位的第 14–21 位是 Ghostty 当前活动屏的 kitty 键盘标志，第 22 位表示 Host 已读到该值。第 22 位未设时，客户端视模式为未知；设了且标志为零时，表示 kitty 增强模式未启用。快照和模式变化的增量使用相同字段，帧布局和 Host v2 握手无需变化。
- Host v2 的 `resume` 可带 `resumeId`。客户端在同一订阅内严格递增分配 1–65535。原生 Host 出帧时把已接受的世代写入屏幕帧头旧保留位，旧渲染器仍跳过该位。新客户端恢复后只用匹配世代的首次整屏快照确认活动屏模式，0 或缺失始终无法解除等待。遇到旧 Host 或世代耗尽时继续显示并转发普通语义输入，暂停依赖确定模式的操作。新订阅从零重新计数，活动订阅的 Ghostty 栈、PTY 和 `takeId` 均由原通道继续持有。
- 颜色保留来源而不在 Host 解析：渲染端镜像按自己的主题解析（默认前景、16 色取主题，16–255 取 xterm 标准色），换主题不必重建 Host 状态；默认底色交给渲染器自己的底色（窗格表面）。
- v1 起初不含历史、同步输出、节拍与暂停，由 SIGO-181 在 v1 上追加（见下节）；超链接（SIGO-193 追加，见「附加内容」）以外，OSC 4/10/11 动态改色、下划线样式与颜色仍没有带。

## v1 追加：回看历史、同步输出、节拍与暂停（SIGO-181）

全部只追加，旧渲染端不发新请求、不要历史就收不到新帧，所以端口协议号与帧版本号都不变（仍是 1）。

**请求**：`subscribe` 加两个可选字段：`paced: true` 表示渲染端会发节拍，`history: true` 表示要历史帧。新增四种请求：`{kind:"ready", id}` 表示渲染端画完一个显示帧；`{kind:"pause", id}` 和 `{kind:"resume", id}` 在窗格隐藏、显示时发；`{kind:"history", id, first, count}` 拉取序号 `first` 起的 `count` 行旧历史，`count` 不超过 256。没要历史的订阅，Host 端口会滤掉历史帧。

**出帧节奏**（`crates/host/src/session.rs`）：

- 开了节拍的订阅，每个 `ready` 最多推一批帧，所以渲染端的显示帧率就是推帧上限。没开的照旧按 8ms 间隔合并。
- 暂停期间 Host 照常吃字节、维护状态，但不推帧。恢复后的第一批是历史重来加整屏快照。
- RESIZE 之后，Host 先等 core 的权威重画（RESIZE 后的第一份 DATA）再出帧，最多等 100ms。以 CAN 开头的 DATA 是 core 的重画（首画、落后 4MiB、RESIZE 后都是这种），收到就请求整屏快照，镜像整体替换。
- DEC 2026 同步输出期间不推帧。程序打开 2026 时，libghostty-vt 的 RENDER_HOLD 回调里立即更新主 render_state，把开始前最后完成的那一帧留住。暂停结束后推一份合并差分。程序超过 1 秒不结束时，Host 强制关掉 2026。

**历史帧（类型 4）**：帧头之后依次是 `u8 标志`（bit0 重来，bit1 页）、`u64 最旧序号`、`u64 末尾序号`、`u64 首行序号`、`u16 行数`，然后逐行一个区段列表，格式同快照里的「行」，只是没有行号。

- 每行历史有一个只增的序号，Host 现有的历史是 `[最旧, 末尾)` 这一段。
- **追加帧**带其中最新的一段，满足首行 + 行数 = 末尾，单帧最多 256 行。一帧里滚过的行更多时，追加帧只带最新的 256 行，其余等渲染端按需拉取。
- **页帧**回应拉取请求，不改末尾。请求的行已被裁掉时回空页。
- **重来**时渲染端先丢掉缓存的全部历史，再按新编号接收。订阅开始、恢复订阅、请求快照都会重来；改尺寸也会重来，因为换行重排会改动旧行。
- 主屏才有历史。备用屏期间历史不变，渲染端报历史长度为 0。

**Host 怎么数、怎么读历史**（`crates/ghostty-vt/src/history.rs`）：

- **数新进历史的行**：用 tracked grid ref 钉住活动区第一行，下次出帧时，它在整屏坐标里的行号到历史行数之间就是新进历史的行。这个锚点随滚动、裁剪、重排移动；锚点丢了（重置、被裁掉）就重来。
- **读行**：用第二份 render_state。最新几行用视口上方的 overscan 读；任意一段旧行把视口滚到那里读，读完滚回底部。
- **顺序约束**：第二份 render_state 的 update 会消费终端的脏标记，所以必须在主 render_state 读完之后再读历史，同步输出期间不读。读完再 update 一次，把滚回底部留下的标记吸收掉。

**历史长度**：Host 本地 VT 保留约 1 万行，去掉了 libghostty-vt 默认的字节上限（宽屏上默认只留得住一两百行）。attach 时带 `history: 10000`，订阅之前的历史由 core 的首画带来。core 自己按字节保留历史，两边长度可能不同，重叠部分逐行一致。

**渲染端镜像**：按序号缓存最近 5000 行历史，最久没用的先淘汰。缓存里没有的行先给空行，同时按 256 行对齐发一次拉取，页帧到了整屏重画。回看时历史增长，`TerminalView.refresh()` 按新增行数下移视口，看着的还是同一段内容。

## 输入与接管走端口（SIGO-180）

**请求**（端口协议 v2）：`{kind:"take", id, cols, rows, takeId}` 以本窗格网格接管（已接管时只改尺寸）、`{kind:"input", id, seq, data: ArrayBuffer}` 写一段输入、`{kind:"resize", id, cols, rows}`、`{kind:"focus", id, focused}`、`{kind:"release", id}`；`id` 是订阅 id，`seq` 由渲染端递增。同一订阅中的新一轮接管分配新的 `takeId`，已接管时再次校尺沿用当前值。放开后，迟来的旧状态不会确认新一轮接管。**消息**：`{kind:"control", id, takeId, state:"active"|"unavailable"|"lost", automaticInput?}`、`{kind:"written", id, seq, at}`（`at` 是 Host 写完 core socket 时的墙钟毫秒，按键延迟追踪的 `core` 点位）、`{kind:"unsent", id, seq}`。

- **同一条 core 连接**：接管时在订阅那条连接的 channel 0 上再发一次 `terminal.attach`（`observe:false` + 网格，core 据此调整 PTY 尺寸），拿到 active 通道号前的输入、尺寸、焦点按序排队，回复一到原样冲出。所以渲染端「接管 + 这次按键」连着发，不等 Companion 的接管回执，也不另开连接。画面仍只从 observe 通道来；active 通道的输出只归还 credit。写由 Host 进程的 JS 线程直接做，读线程只处理回复、credit 与关流，两边经同一把锁写 socket，帧不交错。
- **投递与写出（SIGO-229）**：有效窗格把输入投到同一 Host 端口时完成本地提交，`written` 仍以 Host 写完 core socket 为准。切走清空页面待发送队列和未提交的组字，停止接收新输入。Host 按 release 与 attach 回复取得同一把锁的顺序处理。release 先处理时丢弃待写队列，迟到的 active 通道关闭。attach 回复先处理时通道已经建立，已投递的有效输入按序写出。失焦松键在同一端口上的 CLOSE 前处理。浏览器收到 Active 的时间只影响接管确认，首次按键继续与 take 连发。
- **判断在工作台，执行在 Host**：隐式接管（ADR-0004）、获得注意即接管（ADR-0016）、后台保留不接管（ADR-0015）仍由渲染端按 Companion 推来的控制事件决定。渲染端在发 `take` 的同时向 Companion 发「委托接管」（`/api/terminal/control` 带 `delegated:true`，只认本机主人）：Companion 照常推进代次、记接管者、推在场投影、收回别处的持有，只是不自己开 active 流。别处接管（控制事件变成 `other` 或 `none`）时渲染端发 `release`；窗格隐藏时暂停已确认的 active 通道，回到前台再接管只改尺寸。尚未确认时先安排失焦松键，再发送 release。关闭通道也保留 core 当前的 PTY 尺寸。经 Sigo 的输入记录（Inbox「谁处理了」）由渲染端节流（每秒至多一次）报给 Companion。
- **结果未知不重放**：已写进 socket 的输入只报 `written`；排队中遇到接管失败或断线的报 `unsent`，渲染端把它当作「没有送达」显示，不自动重发。
- **委托接管被拒（409）**：本地 Host 收到 `take` 就执行，紧跟的按键当场写进 core，Companion 的仲裁是后到的；远程 Host 要等租约，被拒时那一键不会写进 core（见「远程走 Host」）。两边被拒时都放开 Host 的接管通道，PTY 尺寸随 core 侧持有者重新接管回到对方的网格（ADR-0015/0016）。界面按本地 / 远程如实说明：本地是「这次输入已经写进终端，不会再发第二遍」，远程是「这次输入没有发出」，不再提示「请再输入一次」；要接着输入先在这边重新接管。
- **AUTOMATIC_INPUT**：core 自己应答终端查询并从输出里去掉；Host 的 VT 应答一律丢弃（与改造前渲染端不回写应答一致），协商结果只随 `control: active` 报上来。`resize_notifications` 只在 observe 通道上协商，active 通道不要。

## 桌面只走 Host（SIGO-183）

- **唯一路径**：桌面本机工作台的全部窗格、标签与空间都经 Host 订阅（同一终端出现在多个窗格时各订阅一份），没有开关。握手报不可用时窗格报「终端 Host 不可用：<原因>」，不回退到经主进程转发输出的旧链路。浏览器打开的本机工作台与经中继打开的电脑当时仍走 Companion 的查看流，SIGO-189 起也走 Host（见「远程走 Host」）。
- **主进程不转发终端字节**：桌面协议（`apps/desktop/src/workbench-protocol.ts`）不转发 `/api/terminal/input` 与远程 Host 通道 `/api/terminal/screen*`，查看流（`/api/observe`、通道里的 `open`）只转发带 `output: false` 的，其余一律 404。主进程经手的只剩控制面：控制事件流（尺寸、接管、在场）、委托接管、可见性与活动记录。`output: false` 因此是常驻的接口参数（「只要控制事件的查看流」），不是过渡物。工作台 API 契约在桌面协议上跳过经 HTTP 收发终端字节的用例，另有一条用例核对这条边界。
- **后台保留**：ADR-0015 的保留与回收在桌面上换成订阅的暂停与恢复，冷恢复用整屏快照（见 ADR-0015「工作台走终端 Host」）。
- **开发埋点**：开发悬浮面板「Host 链路」分区与 `window.sigoTerminalHost.traffic()` 常驻（订阅数、差分帧与历史帧字节、经端口的输入、经主进程的输出），供验收和性能用例读；只计数，不改行为。
- **Host 进程退出后重启**：utility process 意外退出时主进程按退避重启（250ms 起、每次加倍、上限 8s；连续 5 次起来后都没跑满 30s 就停，等页面重载再试；没有打开的窗口时不急着重启）。起来后给每个要过端口的窗口补发一条新端口：页面关掉旧端口，在新端口重新握手、重新订阅，Host 先推整屏快照恢复画面；窗格的暂停与格子像素随之补发。旧端口上的接管报 `lost`，下次输入重新接管；没拿到结果的输入报 `unsent`，不当作已送达。

## 键鼠编码在 Host（SIGO-186）

**请求**（SIGO-186 追加到端口 v1，v2 沿用）：`{kind:"key", id, seq, event}` 与 `{kind:"mouse", id, seq, event}`，与 `input` 共用 `seq` 与 `written` / `unsent` 结果。按键事件 `{action:"press"|"repeat"|"release", code, mods, text?, unshifted?}`：`code` 是 W3C `KeyboardEvent.code`，`mods` 按位或（shift 1、ctrl 2、alt 4、super 8、capsLock 16、numLock 32，同 libghostty-vt `GhosttyMods`），`text` 是这次按键产生的文字，`unshifted` 是不按 Shift 的码点（省略时 Host 按美式布局补）。鼠标事件 `{action:"press"|"release"|"motion", button?, mods, x, y, cellWidth, cellHeight}`：位置是相对网格左上角的 CSS 像素，`button` 为 `left|middle|right|wheelUp|wheelDown`，不按键的移动省略。

- **按 Host 那份 VT 此刻的模式编码**：每次编码前 `ghostty_key_encoder_setopt_from_terminal` / `ghostty_mouse_encoder_setopt_from_terminal`。按键排队时保留语义事件和接管代次，处理 Live 写入或 attach 回复时先锁 Session，再锁 Control，并用当前 VT 编码后写入。可选 `legacyEdit` 是六种传统编辑动作之一。原生 Host 声明 `legacyEditing` 时，此订阅通过 `legacy-edit-ready` 通告，客户端收到后才发送该可选字段。只有活动模式已确认且 kitty 标志为零才发送对应编辑输入，其他模式编码原始按键。已按编辑输入发送的 press 在增强模式中不产生 repeat 或孤立 release。Host 的 VT 读取同一条 observe 流，core 自己应答查询。
- **macOS Option 当 Alt**：编码器 `MACOS_OPTION_AS_ALT = true`，渲染端不把 Option 改出的字（≈ 等）放进 `text`，Alt 组合一律 ESC 前缀，与改造前 ghostty-web（wasm 非 Darwin 分支）一致。
- **不产生输出也报 `written`**：legacy 模式下的松开、没开上报时的鼠标事件编码为空，Host 不写 socket、直接报 `written`；事件不合规或订阅还没拿到网格时报 `unsent`。
- **鼠标像素**：libghostty-vt 的格子是整数像素，Host 把格宽高取整（至少 1），位置按「第几格 + 格内比例」换到取整后的格子上，格子坐标与渲染端一致；SGR-Pixels（1016）报的像素是取整后的近似值。
- **仍走普通输入的**：输入法提交、表情面板和听写文字走 `input`。旧客户端仍可沿其现有协议发送字节。
- **用户粘贴（SIGO-233）**：原生订阅支持时才发 `{kind:"guarded-paste-ready", id}`。新客户端只向已通告能力的订阅发 `{kind:"guarded-paste", id, seq, takeId, bracketed, data: ArrayBuffer}`，沿既有输入顺序和回执。渲染端按镜像的 DEC 2004 包装并清除多余结束标记。Host 在实际写入口、含接管队列排空时，核对活动接管代次和已解析的 DEC 2004，模式未知或不匹配则报 `unsent`。新客户端发现能力缺失时提示升级。已投递的输入按原序号等结果，缺回执时不重发。
- **渲染端**：`@sigo/terminal-view` 的 `inputEvents` 选项打开时不建 ghostty-web 按键编码器，输入事件带 `key` / `mouse`，松开已送出的按键补一次 `release`；桌面 Host 路径打开它；SIGO-189 起浏览器与经中继的电脑走远程 Host 通道，同样打开；SIGO-187 起视图只发语义化事件（`inputEvents` 选项与本地编码一并删除）。

## 远程走 Host（SIGO-189）

经中继打开的电脑、本机浏览器打开的回环工作台，终端同样由 Rust Host 提供差分：Companion 内嵌同一个原生模块（`@sigo/terminal-host/node` 的 `loadTerminalHost`，第一次用时加载），端口换成**远程 Host 通道**。手机端不变，仍收 core 字节流（`/api/observe`）。

- **通道**：`POST /api/terminal/screen {channel, protocol, ...持钥证明}` 开一条下行流（`application/octet-stream`），一页一台电脑一条，多个终端订阅共用；`POST /api/terminal/screen/update {channel, messages}` 送上行请求（≤16 条、请求体 ≤4 KiB）。通道按访问会话（controlScopeId）归属，别的会话 404；会话失效、读取方断开时结束并取消全部订阅。Host 加载失败时回 503 `terminal_host_unavailable`。缺少协议版本或版本不符时回 426 `terminal_host_protocol_mismatch`。Web 等下行的 Host 握手通过才开放端口。通道打开失败时显示 Host 不可用或版本不匹配。桌面主进程的工作台协议不装这个接口。
- **下行**：整条通道一个 deflate-raw 流，同一轮写进的记录合成一次 `Z_SYNC_FLUSH`。记录 = `u32 LE 长度` + `u8 类型` + 内容；类型 0 是 JSON（握手，或端口协议里不带帧的 end / control / written / unsent），类型 1 是帧（`u8 id 字节数` + id + ADR 帧字节原样），单条 ≤4 MiB。
- **上行**：端口协议请求经 JSON 搬运。`input.data` 和 `guarded-paste.data` 是 base64，单段 ≤2 KiB 原始字节，长输入同一 `seq` 拆段、前几段带 `more: true`。粘贴各段保留同一代次和模式。`ready` 带 `received`（远端累计收到的压缩字节）。订阅一律按节拍推帧。
- **在途字节有上界**（`RemotePacer`）：远端的 `ready` 只当确认；给 Host 的 ready 由 Companion 放行——在途字节（已发未确认）低于预算才放，同一订阅两次放行至少隔 16ms，多订阅按等待先后轮流。预算按确认往返自适应（LEDBAT 式）：往返不超过基线 + 25ms + 基线/4 就加 max(4 KiB, 预算/8)，否则每个往返最多乘 0.7；预算 4 KiB–1 MiB，起始 32 KiB，往返基线 10 秒窗口。链路慢、远端不画（标签页隐藏时 rAF 停）都表现为确认变慢，Host 合并成更大的批、帧率随之下降；隐藏窗格暂停订阅，流量为 0。
- **接管与输入**：远端也用委托接管（`/api/terminal/control` 的 `delegated` SIGO-189 起对受信设备开放，前提是装了远程通道），take / input / key / mouse / resize / focus 经通道交给 Companion 内嵌的 Host 编码执行；Companion 只在 `TerminalControl.holdsInput(会话, 终端)` 为真时放行，否则输入报 `unsent`、接管报 `control: unavailable`。远端「接管 + 这次按键」不等回执，接管常先于租约请求到达：这条订阅的接管与之后的写入按序暂存，租约一到原样交给 Host，10 秒（隧道握手超时）等不到就逐条报没发出；远端自己 `release`（被 409 拒）时暂存的接管悄悄作废、输入报 `unsent`。与桌面不同，被拒的那一键不会写进 core。
- **中继隧道的后续请求**：中继本来就双向转发；HPKE exporter 另派生一把 `Sigo relay v1 follow-up` 密钥（独立计数器），浏览器在响应头之后用它加密 `{path, body}` 继续发请求，Companion 按序转给本机接口、沿用这条隧道的会话、不回响应（失败即关隧道）。只允许 `/api/terminal/screen/update`（`TUNNEL_FOLLOW_UP_PATHS`）。确认和按键因此不用每次重新握手。
- **Worker**：浏览器一侧的隧道（WebSocket、HPKE 握手与 AES-GCM 帧解密，都是 WebCrypto）、deflate 解压（`DecompressionStream`）与记录解码都在专用 Worker 里（`apps/web/src/features/environment/screen-channel.worker.ts`），主线程只收解好的端口消息，帧以转移方式交出；对页面它就是一条终端 Host 端口，`subscribeTerminal`、镜像、渲染器、`HostInput` 与桌面同一套。
- **已知限制**：差分帧还不带 OSC 8 超链接（桌面自 SIGO-183 起同样），浏览器与经中继的电脑上 ⌘ / Ctrl + 点击打不开链接；补上帧格式后恢复（SIGO-193 已补，见「附加内容」一节）。
- **输入后立即放行（SIGO-191）**：远端的 input / key / mouse 交给 Host 后，`RemotePacer.nudge` 让这个订阅的下一次放行不等 16ms 间隔（只一次，在途预算照样守），回显不排在节流后面。

## 本地预测回显（SIGO-191）

高延迟时打出的字先在渲染端以预测样式画出，参照 mosh 的预测与确认；挂在 `HostInput` 上，远程与桌面同一处（`apps/web/src/features/workbench/local-echo.ts`）。

- **何时开**：往返 = 按键投进端口到收到 Host 的 `written` 回执（渲染端同一时钟，不用 `written.at` 的 Companion 墙钟），平滑后高过 30ms 开始预测、低于 20ms 停。桌面本机与回环工作台往返约 1ms，不预测。
- **预测什么**：没有 Ctrl / Alt / Super 的单个窄字符（`key.text`，宽字符、表情、组合字素不预测）；退格撤掉本轮最后一个未确认的预测；光标藏着（TUI 自己画光标）、落到最后一列时不预测。
- **轮与确认**：回车、方向键、Ctrl 组合、粘贴 / 输入法提交、鼠标按下开新一轮。新一轮的预测先是试探、不画，其中一个被程序回显确认后这一轮才画出来，所以密码提示、vim 普通模式这类不回显的场景什么都不画。预测只在收到它的 `written` 之后才拿屏幕核对：格子上是预测的字即确认；光标已越过它还不是即猜错，整批撤回并开新一轮；`written` 之后 max(500ms, 2 个往返) 仍没回显同样撤回。尺寸帧、`unsent` 也撤回。
- **画法**：预测随交互图层（`ExternalRendererOverlay.prediction`）推给渲染器，由渲染器画（ADR-0018）；核对在镜像应用屏幕帧之后、视图 `refresh` 之前，确认的那一帧里预测与真实格子同一任务交给 Worker，不闪。没有外部渲染器（现有 Canvas 渲染器）时不画预测。

## 选区手势与回看搜索在 Host（SIGO-192）

- 端口上追加只读请求 `select{id, seq, event}` 与 `search{id, seq, query}`（远程通道同名，不核对输入权），Host 分别回 `selection{id, seq, selection, clicks, text?}` 与 `matches{id, seq, total, matches}`；协议版本不变（旧 Host 不认这两种请求，渲染端拿不到结果时退回本地选区）。
- 选区用 libghostty-vt 的 selection gesture 状态机算：连击数（500ms、一格距离内）、单击按格 / 双击按词 / 三击按行（按 Ctrl/⌘ 三击选命令输出）、拖动的半格规则、矩形（macOS 按 Option，其余 Ctrl/⌘+Alt），与 Ghostty 一致；松开时带复制文字（`selection_format`：软换行接回、去行尾空白）。双击落在 URL / 路径上时选整段是 Ghostty Surface 层的规则，由终端视图按 Ghostty 的链接正则补上。
- 搜索用 libghostty-vt 的 search，覆盖当前活动屏及 Host 已加载的历史。默认按 ASCII 不区分大小写，`caseSensitive: true` 时精确匹配 UTF-8 字节。原生匹配完成后取总数，再返回最新的最多 1000 项。
- Host v2 握手在 `host.searchExtensionSha256` 报出扩展身份。指定、本地和预编译 addon 若声明该字段，加载时都须与此版本打包的 Ghostty 锁定值一致。缺少该字段的本地或指定 v2 addon 保留普通终端能力，预编译旧产物拒绝复用。具备扩展的订阅发送 `search-ready` 和独立能力版本 `1`，客户端只在收到认可版本时启用搜索，端口更换时重新协商。
- `search` 请求带 `query`、可选的 `caseSensitive` 和只读请求序号。`matches` 结果为一次快照的 `total`、`matches` 及半开区间 `range`。区间从最新的匹配零起编号，本票返回 `[0, matches.length)`。后续分页可沿实际区间步进。远端按序发送，通过实际序列化字节数拒绝超限查询，同一订阅只保留最后一条未发送查询或清空请求。
- 坐标一律是历史序号：主屏整屏第 y 行 = 最旧序号 + y（含还没出帧的新历史），备用屏第 r 行 = 主屏历史末尾 + r。渲染端按镜像换回自己的行号（`ScreenMirror.sequenceOfRow` / `rowOfSequence`）；结果在途时新出的历史会让行号短暂差几行，下一个结果即纠正。

## 附加内容：OSC 8 链接、kitty 图片、OSC 52 剪贴板、焦点上报（SIGO-193）

仍是 v1，只追加，旧渲染端收不到：订阅带 `extras: true`（端口与远程通道同名字段）才开。`client.subscribeTerminal` 给了 `extra` 回调就带上。

**帧格式追加**（编码 `crates/host/src/frame.rs`，解码 `src/frame.ts`；渲染 Worker 的 Rust 解码只认屏幕帧并跳过链接区段）：

| 部分                  | 字段                                                                                                                                                                                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 快照 / 增量的链接区段 | 标志 bit1 置位时，行之后是 `u16 区段数`，逐区段 `u16 行号`、`u16 起列`、`u16 格数`、`u16 URI 字节数`、URI（UTF-8）。帧里每一行的链接以区段为准（没有区段的行就没有链接）                                                                                      |
| 历史帧的链接区段      | 标志 bit2 置位时，同上，`行` 是相对首行的下标                                                                                                                                                                                                                 |
| 放置帧（类型 5）      | `u16 格宽像素`、`u16 格高像素`（Host 换算用的格子），`u16 放置数`，逐放置 `u32 图片`、`u32 放置`、`i32 列`、`i32 行`（视口坐标，行可为负）、`u32 x 偏移`、`u32 y 偏移`、`u32 宽`、`u32 高`、`u32 源 x`、`u32 源 y`、`u32 源宽`、`u32 源高`、`i32 z`；整份替换 |
| 图片帧（类型 6）      | `u32 图片`、`u32 宽`、`u32 高`（帧里像素的尺寸）、`u32 原宽`、`u32 原高`，再 `宽×高×4` 字节 RGBA。超过 3 MiB 时 Host 按整数步长抽样缩小，源矩形仍按原图                                                                                                       |
| 剪贴板帧（类型 7）    | `u8 目标`（0 系统剪贴板、1 选区、2 主选区），其余是 UTF-8 文字                                                                                                                                                                                                |

- **OSC 8**：render_state 只给「有没有链接」，Host 按格子坐标经 grid ref 取目标 URI（读屏幕、追加历史、拉取历史三条路都带）。镜像把 URI 编成格子的 `hyperlink_id`（`ScreenMirror.hyperlinkUri(id)`），视图 `linkAt` 优先认 OSC 8，再认文本 URL；两者都只放行 `isOpenableUri` 的协议。悬停下划线照旧走交互图层的 `link`。core 给新接入者的首画不带 OSC 8（它的快照丢链接），之后实时输出里的链接照常到达。
- **kitty 图片**：开了附加内容的订阅打开 Host VT 的图片存储（每终端 128 MiB，PNG 由 Host 用 `png` crate 解码，只收直接传输；文件、临时文件、共享内存介质都关）。core 的屏幕不显示图片，kitty 查询的应答等 viewer 回答（herdr-core relay.rs）：Host 把自己 VT 产生的应答里 **只挑 `ESC _ G … ESC \`** 经接管通道写回（core 协商了 AUTOMATIC_INPUT 就按它发，不算人的活动），其余应答一律丢弃（core 自己回过了）；没在接管时丢弃，core 等 100ms 后按没人回答处理。放置变了（传图、删图、滚动、换格子像素）才出帧：先发渲染端还没有的图片，再发整份放置。渲染端由视图的图片图层（`terminal-view/src/images.ts`）按自己的格子等比摆放 DOM 画布，叠在渲染器画布上方，不进 Worker。
- **格子像素**：请求 `cell{id, width, height}` 报本窗格格子的设备像素。Host 的 VT 按它换算 kitty 放置占几格；同时记下，接管中经 FACTS（`{"cell":[w,h]}`）告诉 core，接管建立时补发最近一次——core 据此回答程序的像素尺寸查询（CSI 14/16 t），`kitten icat` 等靠它排版。
- **OSC 52**：写入由 Host VT 的剪贴板回调收集，只取文本表示，单次超过 1 MiB 整段丢弃；窗格暂停（隐藏）期间的写入丢弃。渲染端只在「这个窗格的输入框有焦点、窗口在前台、窗格可见」时写系统剪贴板（`terminal-clipboard.ts`），超过 100 万字符不写；选区 / 主选区的写入不执行。**读取一律不放行**：Host 不装读回调，也不把任何 OSC 52 应答写回，程序读不到用户的剪贴板。
- **焦点上报**：视图发 `focus` 事件（输入框聚焦且窗口在前台），`HostInput.setFocus` 在能写时经端口 `focus` 交给 Host 写 FOCUS 帧；core 只在程序开了 DEC 1004 时转成 `CSI I` / `CSI O`。接管时窗格已有焦点就紧跟接管补报一次得到焦点；没在接管（observe）时不报，因为 core 只认 active viewer 的焦点。

## 考虑过的方案

- **Host 与托管 Companion 同一个 utility process**：少一个进程、启动略快；但原生代码出错会连 Companion 一起带走，开发模式还得另起一份。远程场景 Companion 会内嵌同一个 Host（P4），那是库级复用，不必共用桌面进程。
- **预编译包提交进仓库**：贡献者 clone 即用；但每次 Host 或 Ghostty 升级都往历史里塞几 MB 二进制（四个平台），且没法在 review 里审。Git LFS 又给所有贡献者加一层工具依赖。
- **依赖 herdr-core 的 `ghostty-vt` crate**：它 `publish = false`，属内部 API；只借构建参数与 FFI 声明（Apache-2.0，注明出处）。

## 后果

- 本机构建与 `pnpm check` 的 Rust 部分（fmt、clippy、cargo test）需要 Zig 0.16 与 cargo；没装时 `rust:check` 只跑 fmt 并说明跳过了什么，CI 一律要求装齐。
- 第一次发布预编译包之前，没有 Zig 的贡献者拿到的是「Host 不可用」：SIGO-183 起桌面不再有旧链路，这时桌面打不开终端；SIGO-189 起浏览器与经中继的工作台也经 Companion 内嵌的同一个原生模块取差分，SIGO-187 删了带输出查看流的退路，所以它们同样报「终端 Host 不可用」（手机端不受影响）。发布后更新 `prebuilds.json` 即可。
- Host 差分层有性能门禁，随 `pnpm check` 跑：`packages/terminal-host/src/differ-perf.test.ts` 给离线差分器喂一段确定性的 240×70 刷屏 VT 流，测每批差分与整屏快照的总耗时，换算成本机标尺倍数后与 `perf/<平台>-<架构>.json` 比（2.5 倍阈值、1ms 余量、超阈值重测一次，与渲染器门禁同一方法）；缺本平台基线只告警，没有原生模块时跳过（CI 上必须有）。
- 冷恢复不再需要渲染端回放：Host 持有状态，切回时直接给整屏快照，ADR-0015 中回放边界的待办随之简化（SIGO-179 起落地）。
- 渲染端只画不解析之后，画面由 Rust + wgpu 渲染器在 Worker 里画（[ADR-0018](./0018-rust-wgpu-terminal-renderer.md)）；macOS 原生画布原型不采用（[ADR-0019](./0019-macos-native-canvas-prototype.md)），桌面与 Web 共用本 ADR 的差分帧。SIGO-175 各阶段退出标准的实测结果与剩余差距见 [终端 Host 与 Rust 渲染器重构的收口结果](../research/terminal-host-renderer-outcome.md)。
