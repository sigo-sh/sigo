---
status: accepted
---

# 桌面内置 Companion 与命令行共用一套实现

> 「工作台直连 core」一条已被 [ADR-0014](./0014-one-environment-service-per-computer.md) 取代：桌面工作台是本机 Companion 的客户端，主进程不再连 core。单实例一条同时修订：命令行的 Companion 先在运行时，桌面直接连它，不再显示「已在命令行运行」后停住。其余各条仍有效。

设计稿要求桌面 App 内置 Companion 并在后台运行，没有图形界面的服务器用 `sigo login` 登录。HERD-41 已经让桌面在 Electron utility process 里托管 Companion，关窗后继续在线，退出 App 时优雅停止。本 ADR 补齐这套做法的边界：同一台电脑上桌面和命令行谁来运行 Companion、进程生命周期归谁、开机后怎样保持在线，以及两种运行方式怎样共用同一套实现。

## 决定

- **进程形态**：Companion 继续跑在 Electron utility process 里，不放进主进程，也不用 `child_process`。Access 用的是同步 `node:sqlite`，中继连接有持续 IO，放进主进程会卡住界面；进程隔离还让 `CompanionHost` 能在意外退出后按退避重启。utility process 自带 Electron 的 Node 和 `parentPort`，不需要另外打包一份运行时。
- **共用的 seam 在 `startCompanion`**：`@sigo/companion/daemon` 只有这一个实现。命令行入口（`apps/companion/src/main.ts`）和桌面入口（`apps/desktop/src/companion-process.ts`）是两个 adapter，不再拆出新包。`@sigo/companion` 声明 `bin: sigo`，命令行用 `sigo start` 启动守护进程，取代现在不带参数的调用。
- **单实例**：`startCompanion` 对状态目录持有独占锁。拿不到锁时返回 `already_running`，不会启动第二个。桌面收到这个结果后停止重启，并显示「Companion 已在命令行运行」（ADR-0014 / SIGO-164 起改为作为客户端连上命令行的 Companion，显示「Companion 由命令行运行」，持有者退出后接手托管）；命令行收到后报错退出；`sigo status` 能显示锁被谁持有。锁放在 `startCompanion` 里面，两个 adapter 不用改代码就都受这条约束。
- **core 选择**：core socket 只有一个来源函数，按「显式 `HC_SOCKET` → 状态目录里持久化的选择 → 本机扫描」的顺序取。工作台、桌面里的 Companion 和命令行都用它。「首次启动」页的「更改」和「连不上 core」页的「换一个 socket」都写这份持久化选择。命令行不再强制要求 `HC_SOCKET`。
- **生命周期归属**：
  - core 拥有终端和它自己的进程。桌面和 Companion 都不启动、不停止 core，core 缺失时只给出引导。
  - Access 拥有设备信任，数据存在环境本地。桌面和命令行读写的是同一份。
  - Companion 进程的生命周期归它的宿主：桌面里是 `CompanionHost`，服务器上是 systemd user unit 或 launchd。Companion 本身不知道自己由谁托管。
- **关窗常驻**：关掉窗口后 App 和 Companion 都不退出。所有平台都提供托盘或菜单栏图标，第一行显示状态：在线、仅本机、未登录、Companion 重启中；macOS 用模板图标，Dock 行为不变。菜单里的「退出 Sigo」要说明退出后手机将无法连接这台电脑。设计稿没有托盘画板，这一条按偏差记录。
- **开机自启**：放在「通用」设置里，做成一个开关。登录账号后默认开启，未登录时默认关闭；自启时隐藏窗口（`openAsHidden`）。默认值由桌面决定，Companion 不感知。
- **工作台直连 core**（已被 ADR-0014 取代）：桌面工作台继续在主进程里用自己的 `CoreSessions` 直接连本机 core，不经过 Companion。这样不登录也能查看本机终端，Companion 崩溃时也不影响本机查看。
- **登录方式互通**：桌面登录（PKCE 加深链）和 `sigo login`（设备码）最后都调用 `linkEnvironmentToAccount`，写同一个状态目录。用命令行挂好的电脑，桌面显示为「已挂到账号，桌面未登录」。

## 对线 A 的接口假设

账号登录和中继出站属于线 A。本 ADR 只依赖下面这些接口，不替线 A 做决定：

- A1：`linkEnvironmentToAccount` 是幂等的挂载操作，返回 `linked`、`quota_reached` 或 `environment_taken`。
- A2：中继地址取自 `loadAccountLink().service`。账号链接变化后，宿主调用 `refreshRelay()` 就能让新链接生效。
- A3：同一个 environmentId 同一时刻只允许一条 Companion 连接，后连上的一方胜出（`EnvironmentRelay` 用 1012 关闭先连上的一方）。本地锁就是为了避免两个 Companion 这样互相踢下线。
- A4：设备码登录（RFC 8628）的端点和文案由线 A 负责。

## 落地顺序

1. **单实例锁与 core 选择**：在 `startCompanion` 里加锁并返回 `already_running`；`CompanionHost` 处理这个结果；实现持久化的 core 选择和两个画板上的切换入口。验收按 verify-desktop skill 的隔离块：先起 `sigo` 再起桌面、再反过来起一遍，两次都只有一个 Companion 进程和一条中继连接；切换 socket 后，工作台和 Companion 都切到新的 core，用探针 `pid` 核对。
2. **后台常驻体验**：托盘状态、退出提示，以及开机自启开关和它的默认值。`desktop-companion.spec.ts` 覆盖托盘状态和退出后转为离线；开机自启在打包落地前只断言设置已写入，实际自启记为未验证。
3. **服务器用的命令行**：`bin: sigo`、`sigo start`、`sigo status` 显示锁持有者，补充 systemd 和 launchd 的模板与文档。`self-host.spec.ts` 改用 `sigo` bin 再跑一遍。
4. **随打包落地**：asar 里 utility process 入口的解析、`appId`、系统的自启授权，跟 SIGO-33 和 package-desktop skill 一起验。

## 后果

- 同一台电脑上，桌面和命令行只能有一个在运行 Companion。想在桌面里接手命令行的 Companion，要先停掉命令行那个。
- core 选择从环境变量变成持久化状态，要写进 `docs/agents/storage-dictionary.md`。
- 托盘和开机自启没有设计稿，实现时在票里记为偏差。
