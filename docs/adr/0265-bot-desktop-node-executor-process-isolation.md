---
status: accepted
date: 2026-11-10
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0274-bot-desktop-node-general-executor-with-action-confirmation
  - 0275-bot-desktop-node-hardened-confirmation-against-synthetic-input
  - 0277-bot-desktop-node-background-commands-and-keychain-open
codified_in: []
---

# 0265. 桌面执行器的进程隔离：执行器跑 `utilityProcess`，读文件 / 跑命令另起 Seatbelt 子进程；打包加 fuse 与启动自检

Date: 2026-11-10

## Status

**部分被 [ADR-0274](./0274-bot-desktop-node-general-executor-with-action-confirmation.md) 修订**（2026-11-10）：§2 / §5 沙箱 profile 由白名单改为 `(allow default)` + 黑名单（只拦 Sigla 自己）；§1 / §3 / §4 不变。

**部分被 [ADR-0275](./0275-bot-desktop-node-hardened-confirmation-against-synthetic-input.md) 修订**（2026-11-10）：§1 沙箱启动器起的子进程（文件 helper、`zsh`）一律 disclaim spawn，不继承 Sigla 的 TCC 授权；执行器自身启动方式不变。

**部分被 [ADR-0277](./0277-bot-desktop-node-background-commands-and-keychain-open.md) 修订**（2026-11-10）：§2 / §5 profile 删掉 `~/Library/Keychains` 与 `/usr/bin/security` 两条 deny（Keychain 整体放开），Sigla.app 的 deny 加 `process-exec`；金丝雀加「沙箱里 exec Sigla main 必须 `EPERM`」。

Accepted（2026-11-10，SIGLA-2227 设计会话；根节点三问——进程拓扑、读取 helper 语言、是否接受 `sandbox-exec`——由大佬拍板，均取推荐；其余分叉大佬授权按最佳实践代为决策）。所属 map：SIGLA-2213「Bot 桌面节点（你的电脑）系统设计」。

修订：

- **ADR-0210 §3**：渲染层产物从 `extraResources`（`resources/renderer`）挪进 `app.asar`，受 asar 完整性校验保护（§4）。协议处理器照旧从包内读，只是换了位置。
- **ADR-0210 §4**：安全基线加 fuse 加固与打包版启动自检（§3、§4）。
- **ADR-0264**：「B 须内核限读就绪」的判据落成本 ADR §6 的 S1 与 §5 的金丝雀自检。

承 ADR-0210 §4（main 用 `safeStorage` 存 agent 私钥）、ADR-0216 §5（执行端永不签名）、ADR-0262（节点密钥由执行器生成、授权由 main 保存）、ADR-0263（本机确认窗归 main）、ADR-0264（首发 A + B，C 下一发）。术语见 `contexts/bot/CONTEXT.md`「桌面节点」「执行器」。

依据：

- SIGLA-2215 调研（分支 `research/desktop-node-keychain-isolation`，`docs/research/desktop-node-keychain-isolation.md`）：单独进程不够，同用户进程能带 `NODE_OPTIONS` / `--inspect` / `--remote-debugging-port` 重启 Sigla.app 拿到 main 或渲染层的身份；必须 fuse 加固 + 启动自检 + 硬拦密钥路径。`utilityProcess` 与独立 helper 在 Keychain 上等价；`utilityProcess` 没有 Chromium sandbox。
- SIGLA-2217 调研（分支 `research/desktop-node-dir-sandbox`，`docs/research/desktop-node-dir-sandbox.md`）：路径检查有 TOCTOU 与硬链接漏洞，第一道防线要交内核（Seatbelt `deny default`）；Claude Code、Codex 都这样做；`sandbox-exec` 已弃用；App Sandbox 要求父进程先进沙箱，Electron 的 bookmark API 只在 MAS 构建可用。

## 修订（2026-11-10，C 档边界）

[ADR-0270](./0270-bot-desktop-node-command-tier-boundary.md)：§1 表中 C 档沙箱子进程的出网由命令规则的联网位决定（默认全拒，开启时仍拒 Sigla 本地 socket）；§5 profile 的 C 档部分定为 home 内默认拒读、只放 cwd / B 档授权目录 / exe 安装前缀，只写 cwd 与本次临时目录，`appleevent-send` 全拒。

## 修订（2026-11-10，B 档边界）

[ADR-0269](./0269-bot-desktop-node-directory-read-boundary.md)：§5 留给 B 档边界票的「其余密钥文件清单」与「哪些根不许授权」定稿——可授权根只许 home 子目录（`~/Library` 下只放 iCloud Drive 与 CloudStorage）与外接卷；硬拦清单是随包常量，helper `F_GETPATH` 回验后按大小写折叠 + NFC 判定为权威，profile 的 `require-not` 为尽力一道；`O_UNIQUE` 命中即拒读、不可确认；授权根记 `(dev, ino)`，变动即失效。§6 余下实测点记为 0269 的 S8–S11。

## 修订（2026-11-10，定稿收口）

[ADR-0273](./0273-bot-desktop-node-consolidation.md)：§4 启动自检判据加 `--inspect*`、`NODE_OPTIONS`、`ELECTRON_RUN_AS_NODE`（fuse 已使其无效，出现即攻击迹象，一并退出）；退出前写本机审计日志并留「待上报」标记，下次正常启动由执行器上报 `debug_launch_rejected`。

## Context

- 两份调研有张力：SIGLA-2215 认为执行器跑 `utilityProcess` 就够；SIGLA-2217 要把 B 档的读放进套 Seatbelt profile 的独立 helper。
- 张力的来源是把「执行器」当成一个进程。执行器要做的事分两类：
  - **我们自己的逻辑**：持节点密钥、连所有者 DO、解析下发、判授权、请求本机确认、转发 A 档扩展消息。要网络，要 Keychain，不碰模型指定的路径或命令。
  - **替模型干活**：按模型给的路径读文件（B）、按模型给的 argv 跑命令（C）。输入由模型（可能被页面或文件里注入的指令左右）决定，这才是需要内核限制的部分。
- 现状（`apps/desktop`）：没有任何 fuse 配置，`runAsNode` / `nodeOptions` / `nodeCliInspect` 全开；渲染层产物在 `extraResources`，不在 asar 里，改了不会被发现，而渲染层主 frame 能经 IPC 拿到 agent 私钥明文；桌面 e2e 用 Playwright `_electron` 起**未打包**的 Electron，它依赖调试端口。
- fuse 关掉 `runAsNode` 之后，包里没有现成的 Node 可执行文件能在沙箱子进程里跑，受限层要另带一个可执行文件。

## Decision

### 1. 进程拓扑：两层

| 进程 | 跑什么 | 网络 | Keychain | 文件访问 | 谁起 |
|---|---|---|---|---|---|
| main | 窗口、`safeStorage`、本机授权（userData）、本机确认窗 | 有 | `<App> Safe Storage` 条目（ACL 只信 main） | 不受限 | 系统 |
| **执行器** | `utilityProcess`（`Sigla Helper.app`），我们的逻辑 | 只连所有者 DO | 自己的节点密钥条目（ADR-0262 §1） | 不读模型给的路径 | main |
| **沙箱子进程** | B：随包的读取 helper；C：用户授权的命令 | 无（C 的出网策略归 C 档边界票） | 无 | 只到授权目录真实路径，硬拦清单见 §5 | 执行器经沙箱启动器起 |
| A 档 relay | 随包的 Native Messaging host，只转字节 | 无 | 无 | 无 | Chrome |

- **执行器不进沙箱。** 它要出网和 Keychain，给它套 Seatbelt 得放开 `mach-lookup` 与出网，限读面反而变宽。它不执行模型给的路径或命令，攻击面是 DO 下发的结构化参数，按 schema 校验。
- **模型指定的读与执行，一律在沙箱子进程里做。** 执行器自己不 `open` 模型给的路径、不 `spawn` 模型给的 argv；这条在执行器代码里用 lint 闸守住（执行器目录禁用 `fs` 读 API 与 `child_process`，只许经沙箱启动器）。
- **每次调用现起一个沙箱子进程**，跑完即退。授权变化不用重建长驻进程，撤销即断不留残余 fd。S6 实测启动开销超过 100 ms 再改为「按授权版本长驻、授权变就杀」。
- **执行器的启动参数**：main 显式传净化过的 `env`（只给执行器需要的几个变量，不继承 main 的 `process.env`），`stdio` 不继承 main 的 fd。不开 `disclaim`：TCC 的「文件与文件夹」授权仍算在 Sigla 名下，用户看到的弹窗主语是 Sigla（S5 实测）。
- **A 档 relay** 由 Chrome 按 Native Messaging manifest 启动，是随包的原生小程序（同 §2 工具链），经只有本用户可访问的本地 socket 把消息交给执行器；它不读文件、不出网。socket 位置、握手与扩展来源校验归 A 档边界票。

### 2. 读取 helper 用 Swift 原生小程序

- B 档的读取 helper 是随包的 Swift 命令行程序，放 `Contents/Helpers/`，随 App 用 Developer ID 签名、hardened runtime、一起公证。
- 选 Swift：能直接用 `openat` + `O_RESOLVE_BENEATH`、`O_NOFOLLOW_ANY`、`O_UNIQUE`、`O_CLOEXEC` 与 `fcntl(F_GETPATH)`，这几样 Node 拿不到或要手写常量；`deny default` 下需要放行的平台读路径远少于 Node；Xcode 自带工具链，CI 的 macOS runner 不加依赖。
- helper 只做三件事：列目录、读文件（带字节上限）、读文件交给 `copy_to_computer`。协议是 stdin 收一条 JSON 请求、stdout 回一条 JSON 结果，不常驻、不联网。上限与返回形状归 B 档边界票。

### 3. 打包加固：fuse

electron-builder 的 `electronFuses` 在打包时翻转，macOS 与 Windows 两个包都翻（对现有桌面壳本身就有价值）：

| fuse | 取值 | 为什么 |
|---|---|---|
| `runAsNode` | 关 | 防 `ELECTRON_RUN_AS_NODE` 拿带 Sigla 签名身份的 Node 运行时 |
| `enableNodeOptionsEnvironmentVariable` | 关 | 防 `NODE_OPTIONS=--require` 把代码注进 main |
| `enableNodeCliInspectArguments` | 关 | 防 `--inspect` / SIGUSR1 拿 main 的 inspector |
| `enableEmbeddedAsarIntegrityValidation` | 开 | 改过的 asar 不加载 |
| `onlyLoadAppFromAsar` | 开 | 与上条一起才「无法加载未校验的代码」 |
| `enableCookieEncryption` | 开 | 渲染层 cookie 落盘加密，官方推荐项 |
| `grantFileProtocolExtraPrivileges` | 关 | 渲染层走 `app://`，不需要 `file://` 特权 |

- **渲染层产物挪进 asar**（修订 ADR-0210 §3）。不挪的话，同用户进程改 `resources/renderer` 里的 JS 就能在渲染层主 frame 跑代码、经 IPC 拿 agent 私钥明文，asar 完整性校验管不到。
- **CI 闸**：打包后用 `@electron/fuses` 读出产物的 fuse 状态逐条断言，不符即红；同时断言 `Contents/Resources/renderer` 不存在。
- fuse 只翻在打包产物上。Playwright e2e 起的是 `node_modules` 里未打包的 Electron，不受影响。

### 4. main 启动自检

- `app.isPackaged` 为真时，main 在 `ready` 之前检查 `--remote-debugging-port` / `--remote-debugging-pipe`（没有 fuse 管这两个），命中就直接退出，不建窗口、不起执行器。未打包（开发、e2e）不检查。
- 单实例锁防不住「杀掉旧实例带开关重启」，所以自检放在每次启动，不依赖单实例锁。
- `get-task-allow` 不进发版 entitlements（现状已满足），防调试器附加读内存。

### 5. B 档限读由内核强制，进程内补两道

- **沙箱启动器**：执行器里唯一能起子进程的模块，接口是「给一份 profile 参数和 argv，返回结果」。现实现是 `/usr/bin/sandbox-exec -f <profile> -D ROOT_n=…`，以后换实现（App Sandbox helper 或系统替代品）只改这一处。profile 是纯函数按 main 交来的本机授权生成，进单测。
- **profile 形状**：`(deny default)`；`file-read*` 只放行每个授权目录的 `realpath` 与 helper 运行所需的最小平台路径；用 `require-not` 排除硬拦清单；`network*` 全拒；`process-exec` 只放行 helper 本身（C 档另放授权命令，归 C 档边界票）。
- **对所有沙箱子进程都硬拦**（读与写，Always allow 也不能覆盖）：Sigla 的 userData 目录（两个网络的 App 都算）、`~/Library/Keychains`、`/usr/bin/security`、Sigla.app 包本身。其余密钥文件清单（`~/.ssh`、`.env` 等）与「哪些根不许授权」归 B 档边界票。
- **进程内第二、三道**：helper 每次 `open` 都带 `O_RDONLY | O_NOFOLLOW_ANY | O_UNIQUE | O_CLOEXEC`，相对授权根用 `openat` + `O_RESOLVE_BENEATH`；拿到 fd 后 `F_GETPATH` 回读真实路径再判一次是否在根下、是否命中硬拦清单。命中返回结构化的「被策略拦截」，不返回空内容。
- **失败即关**：执行器每次启动先跑一次金丝雀自检——在沙箱里读一个授权根外的探针文件，必须得到 `EPERM`；`sandbox-exec` 不存在、profile 加载失败、探针读到了，都把 B（以及将来的 C）标为不可用并上报镜像，A 照常。不降级成只做路径检查（ADR-0264）。

### 6. 需要的 spike

| # | 测什么 | 卡什么 |
|---|---|---|
| S1 | Developer ID 签名 + 公证后的包里，执行器能否经 `sandbox-exec` 起 Swift helper；金丝雀自检能否通过 | B 首发（ADR-0264 上线闸） |
| S2 | 沙箱子进程与执行器去读 main 的 `<App> Safe Storage` 条目：弹 ACL 框还是静默返回；信任列表按 designated requirement 还是 cdhash 匹配 | 本 ADR 验收 |
| S3 | 翻 fuse + 启动自检后，逐条复现 SIGLA-2215 §5 的绕过表，全部失效；渲染层进 asar 后桌面 CSP e2e 仍绿 | 对外发布（含 A） |
| S4 | 节点密钥能否放 Secure Enclave（ADR-0262 §1 已列，不阻塞） | 无 |
| S5 | 用户在打开面板里选了 `~/Documents` / `~/Desktop` / iCloud Drive 下的目录时，沙箱子进程会不会再弹 TCC；弹窗主语是不是 Sigla | B 首发体验 |
| S6 | 每次调用现起沙箱子进程的开销（目标 < 100 ms） | 是否改长驻 |
| S7 | App Sandbox 备选：未进沙箱的 main 起一个只带 `app-sandbox` 的 Swift helper，能否进沙箱、能否经 bookmark 传目录权限 | 不阻塞；`sandbox-exec` 被移除时的退路 |

SIGLA-2217 §6 的其余实测点（`O_UNIQUE` 对硬链接重度目录的误杀、Seatbelt `regex` 的大小写与 Unicode 规范化、firmlink、授权目录被移动）归 B 档边界票。

### 7. 验收：ADR-0262 成立的前提

桌面节点对外发布（A 也算）前，下面几条都要有证据：

1. 打包产物 fuse 状态与 §3 表一致（CI 闸），渲染层在 asar 里。
2. 打包版带 `--remote-debugging-port` / `--remote-debugging-pipe` 启动即退出（S3）。
3. 执行器的 `env` 不含 main 的变量，不持有 main 的 fd；执行器代码里没有直接读文件或起子进程的调用（lint 闸）。
4. 沙箱子进程读 userData、`~/Library/Keychains`、执行 `/usr/bin/security` 均被内核拒绝（S1 的探针扩展）；执行器与沙箱子进程都拿不到 `safeStorage`（`utilityProcess` 没有这个模块，直读 Keychain 条目弹框而非静默，S2）。

## Consequences

- `apps/desktop` 新增：执行器入口（`utilityProcess`）、沙箱启动器与 profile 生成、Swift 读取 helper 与 A 档 relay 的构建与签名、`electronFuses` 配置、启动自检、CI 的 fuse 断言。落点 `apps/desktop/src/`，Swift 源码放 `apps/desktop/native/`。
- 桌面包从「纯 JS」变成「JS + 两个原生小程序」：CI 的 macOS runner 要编 universal 二进制并纳入签名公证；本地开发未签名包照样能跑 helper。
- fuse 与渲染层进 asar 先于桌面节点落地也成立，可以单独成一刀，现有桌面壳立即受益。
- 平台风险：`sandbox-exec` / `sandbox_init` 都标 DEPRECATED。Apple 真移除时，B / C 由金丝雀自检自动关掉，退路是 S7；这是明知接受的风险。
- 渲染层主 frame 经 IPC 拿 agent 私钥明文这件事本身不在本 ADR 范围；本 ADR 只堵「同用户进程借调试开关或改渲染层文件拿到它」的路。

## Rejected Alternatives

- **执行器整体进 Seatbelt**（`utilityProcess` 起来后经原生 addon 调 `sandbox_init` 自锁）：执行器要出网和 Keychain，profile 得放开 `mach-lookup` 与网络，限读面比两层方案宽；Node 在 `deny default` 下要放一大串平台路径。
- **App Sandbox 原生 helper 作主路径**：父进程不在沙箱里能否成立没有文档，要 spike；C 档跑 `git` / `npm` 会被 container 卡死；改动与签名成本最大。留作 S7 退路。
- **不接受 `sandbox-exec`、B 等 App Sandbox**：B 首发押在一个未验证的路径上，C 基本无解；Claude Code、Codex、Chromium 都在用 Seatbelt，风险可控且失败即关。
- **只靠应用层路径检查**：TOCTOU 与硬链接拦不住（SIGLA-2217 实测），ADR-0264 已否。
- **读取 helper 用 Rust**：能力同 Swift，但 CI 要加工具链与 universal 交叉编译；只做 macOS，用不上跨平台。
- **读取 helper 用 Node**：fuse 关了 `runAsNode` 后没有可用的 Node 可执行文件，要另带一份 Node 运行时，且 `deny default` 下要放的路径多。
- **执行器以另一个 macOS 用户运行**：文件与 Keychain 按用户分开最彻底，但要安装期提权建用户，B / C 又得跨用户读文件，和「你的电脑」的产品形态冲突（SIGLA-2215 已记）。
