---
status: accepted
---

# 终端状态由终端 Host 持有，客户端订阅屏幕差分

herdr-core 已经用原生 libghostty-vt 维护每个终端的屏幕，Sigo 却把它发出的字节转成 base64、包两层 JSON，经 Electron 主进程转发，渲染进程再用 wasm 把同一份输出解析一遍；解析、取视口、绘制、React 工作台和输入法全挤在渲染进程主线程（SIGO-175）。我们决定在 core 与客户端之间放一个 **终端 Host**：Rust 模块，链接与 herdr-core 锁定同一个 Ghostty 提交的原生 libghostty-vt，每个终端持有一份 VT 状态，按脏行产出屏幕差分；客户端（渲染端）只维护屏幕镜像并绘制，不再解析 VT。取代 [ADR-0004](./0004-terminal-experience.md) 中「Web 使用 WASM 作为仿真内核」的部分；ADR-0004 的接管语义、[ADR-0015](./0015-bounded-terminal-views-across-tabs.md)、[ADR-0016](./0016-size-follows-attention.md) 的语义不变，只是实现位置移到 Host。

## 决定

- **构建**：`packages/terminal-host` 是 Cargo 工作区。`crates/ghostty-vt` 用 Zig 0.16 从 `ghostty.json` 锁定的提交编出 libghostty-vt 静态库（`-Demit-lib-vt -Doptimize=ReleaseFast -Dcpu=baseline`，参数照搬 herdr-core，不打补丁）；源码包按 sha256 校验，`build.rs` 核对提交标记，拿错版本就失败。`crates/host` 经 napi-rs 编成 `.node`。升级 Ghostty 只改 `ghostty.json`，跟随 herdr-core 的 `vendor/ghostty` 子模块。
- **桌面进程**：Host 在独立的 Electron utility process（`Sigo Terminal Host`）里运行，不与托管 Companion 合并：原生模块崩溃不带走 Companion，开发模式（不托管 Companion）也照常有 Host。
- **端口交接**：页面每次加载经 preload 向主进程要一条端口，主进程新建一对 `MessagePortMain`，一头随 `connect` 消息交给 Host 进程，一头经 `webContents.postMessage` 交给 preload，preload 用 `window.postMessage` 转进页面（contextBridge 传不了 MessagePort）。主进程之后不经手任何终端数据。端口上的首条消息是握手：Host 版本与链接进来的 Ghostty（版本、提交、库自报版本与优化档），或原生模块不可用的原因。
- **线上结构**：控制消息是结构化克隆的普通对象，由 `@sigo/terminal-host/contract` 的 schema 校验；终端数据走 ArrayBuffer 转移，不经 JSON 或 base64。端口协议版本从 0（只有握手）起，差分帧格式由 SIGO-179 定稿后追加到本 ADR，本机与中继共用同一格式。
- **预编译包不入库**：二进制按平台（mac arm64/x64、Linux x64、Windows x64）由 `terminal-host-prebuilds` 工作流编出、发布到 GitHub Release；仓库只提交 `prebuilds.json`（发布 tag、对应的 Ghostty 提交、各平台 sha256）。本机没有 Zig 时 `pnpm build` 按它下载并校验，放进被忽略的 `prebuilds/`；拿不到时 Host 在握手里报不可用，桌面照常运行。

## 考虑过的方案

- **Host 与托管 Companion 同一个 utility process**：少一个进程、启动略快；但原生代码出错会连 Companion 一起带走，开发模式还得另起一份。远程场景 Companion 会内嵌同一个 Host（P4），那是库级复用，不必共用桌面进程。
- **预编译包提交进仓库**：贡献者 clone 即用；但每次 Host 或 Ghostty 升级都往历史里塞几 MB 二进制（四个平台），且没法在 review 里审。Git LFS 又给所有贡献者加一层工具依赖。
- **依赖 herdr-core 的 `ghostty-vt` crate**：它 `publish = false`，属内部 API；只借构建参数与 FFI 声明（Apache-2.0，注明出处）。

## 后果

- 本机构建与 `pnpm check` 的 Rust 部分（fmt、clippy、cargo test）需要 Zig 0.16 与 cargo；没装时 `rust:check` 只跑 fmt 并说明跳过了什么，CI 一律要求装齐。
- 第一次发布预编译包之前，没有 Zig 的贡献者拿到的是「Host 不可用」，终端仍走现有链路；发布后更新 `prebuilds.json` 即可。
- 冷恢复不再需要渲染端回放：Host 持有状态，切回时直接给整屏快照，ADR-0015 中回放边界的待办随之简化（SIGO-179 起落地）。
