---
status: superseded
date: 2026-11-10
supersedes: []
amends: []
superseded_by:
  - 0274-bot-desktop-node-general-executor-with-action-confirmation
amended_by: []
codified_in: []
---

# 0270. C 档边界：命令规则只由「总是允许」生成、精确绑定，硬拒 inline 与提权，沙箱内跑、联网由规则单列

Date: 2026-11-10

## Status

Superseded by [ADR-0274](./0274-bot-desktop-node-general-executor-with-action-confirmation.md)（2026-11-10，桌面节点改向通用执行器）：命令改为 `zsh -lc` 字符串、逐条确认；命令规则与硬拒清单删除，进程回收与输出上限保留。

Accepted（2026-11-10，SIGLA-2231 设计会话；大佬授权「结合产品形态与技术栈、借鉴开源与闭源竞品、不考虑历史负担，按最佳实践代为决策」）。所属 map：SIGLA-2213「Bot 桌面节点（你的电脑）系统设计」。

修订：

- **ADR-0261 §2**：`desktop__run` 的 `cwd` 缺省规则、同节点串行执行（§6）。
- **ADR-0261 §7**：错误码清单加 `command_blocked` / `command_tier_unavailable`（§8）。
- **ADR-0263 §3**：C 档「总是允许」的不变量组按本 ADR §1 细化（加 exe 路径与 hash 绑定规则、联网位）。
- **ADR-0265 §1 / §5**：C 档沙箱子进程的 profile 与出网策略由本 ADR §4 定。

承 ADR-0256（执行端输出恒污染）、ADR-0262 §3（授权以本机为准，放宽只在本机）、ADR-0264（C 下一发，前置是 B 的 Seatbelt）、ADR-0267（Routine 不能用 C），不改它们。术语见 `contexts/bot/CONTEXT.md`「命令规则」「本机确认」「执行器」。

依据：

- SIGLA-2218 调研（分支 `research/desktop-node-command-rules`，`docs/research/desktop-node-command-rules.md`）：按 shell 字符串前缀授权挡不住绕过；OpenClaw 在一串 GHSA 之后收紧到「精确 argv + cwd」、inline eval 永不持久化；Claude Code 文档自承 Bash 规则「isn't a security boundary」；Codex / Claude Code 真正的边界是 Seatbelt。
- SIGLA-2217 调研（`research/desktop-node-dir-sandbox`）：Seatbelt `deny default` 是第一道防线；Seatbelt 网络过滤只认地址与端口，不认域名。
- ADR-0265：每次调用现起沙箱子进程，执行器自己不 `spawn` 模型给的 argv。

## 修订（2026-11-10，定稿收口）

[ADR-0273](./0273-bot-desktop-node-consolidation.md)：§3 `protected_path` 与 §4 恒拦、`cwd` 约束改引 ADR-0269 的具体条款：恒拦 = ADR-0265 §5 四项 ∪ ADR-0269 §2 密钥硬拦（目录与文件名），作用于 exe / 脚本 realpath 与能解析到已存在路径的 argv 位，**不**套 ADR-0269 §1 白名单；`cwd` 须过 ADR-0269 §1 可授权判定。§5 脚本读 key 只能读不在硬拦文件名清单上的配置文件（`.env` 读不到）。§8 `command_tier_unavailable` 并入 `tier_unavailable`。

## Context

- C 档是三档里唯一有对外副作用的一档：命令能写文件、能联网，本机没有出网白名单（ADR-0261 §3）。
- 授权有两层：**规则**决定「不问就跑」的范围，**沙箱**决定「跑起来最多能碰到什么」。调研结论是规则只能降风险、做 UX，边界在沙箱；所以本 ADR 两层都定，并且规则失手时由沙箱兜住。
- 产品形态：C 的典型场景是用户自己的信号脚本、分析脚本（python / node / shell 脚本），以及少量只读工具（`git status`、`ls`）。用户在电脑前（ADR-0263 锁屏即拒；ADR-0267 Routine 不能用 C）。

## Decision

### 1. 命令规则 = 一组精确不变量

一条**命令规则**绑定下面全部字段，任何一项不同都算未命中：

| 字段 | 取值 |
|---|---|
| `exe` | 调用时给的可执行文件路径（如 `.venv/bin/python`）**和**它的 realpath，两者都绑。执行时用给的路径起（venv 靠调用路径定 `sys.prefix`），起之前复核 realpath 未变 |
| `exeHash` | `exe` 的 realpath 不在 SIP 保护路径（`/usr`、`/bin`、`/sbin`、`/System`）下时，绑 sha256；系统自带的不绑（系统更新会变，且 SIP 保护不可改） |
| `script` | exe 是解释器时，第一个文件操作数的 realpath 与 sha256；脚本改了即失效，回到确认并展示 diff |
| `argv` | 完整 argv，逐位精确匹配；不支持通配、参数模板、追加参数 |
| `cwd` | realpath |
| `network` | 布尔，见 §4 |
| `nodeId` | 只对这台桌面节点生效 |

- exe 必须是 Mach-O 可执行文件。带 shebang 的文本文件（pyenv / asdf 的 shim、用户的 `./run.sh`）不能直接作 exe，回 `command_blocked`（`reason: "not_binary"`），提示改成「解释器 + 脚本」形态；shim 会按 cwd 里的 `.python-version` 与 env 改道，绑不住。
- 首发不做参数模板。SIGLA-2218 列出的参数注入（`git show --output`、`--config <任意路径>`）都出在放开的那一位上；以后要做，另立 ADR。

### 2. 规则只由确认窗的「总是允许」生成

- 规则唯一的来源是本机确认窗（ADR-0263 §3）里的「总是允许」：窗里展示的就是这次模型要跑的完整不变量（含联网位），用户不能编辑放宽，只能在「联网」一项上做选择（§4）。
- 设置页只能**查看**和**删除**规则，不能手写或新增。理由：
  - Routine 不能用 C（ADR-0267），没有「人不在时要预先授好」的需求。
  - 用户看到的就是将要执行的东西；手填 argv 与模型实际发来的对不上时，反而会诱导用户去放宽。
  - 不采用 Codex Smart approvals「模型提议前缀、用户一键接受」，也不采用 Claude Code 的文本规则：前者能被提示注入诱导出过宽的规则，后者是前缀语义。
- 规则存在 main 的本机授权里，按 ADR-0262 §3 上报镜像；DO 镜像只用于显示，不能增改。

### 3. 规则外的命令：硬拒或本机确认

**硬拒**（不弹窗，「总是允许」也覆盖不了，回 `command_blocked` 附 `reason`）：

| `reason` | 命中条件（按 exe realpath 的 basename 与 argv 形态判） |
|---|---|
| `inline_eval` | 解释器拿代码串或标准输入而不是文件：`python/python3 -c / -m / -`、`node -e / -p / --eval / -`、`ruby -e`、`perl -e / -E`、`php -r`、`sh/bash/zsh/fish/dash/ksh -c` 或无脚本操作数、`awk` / `sed` / `jq` 的程序参数、`deno eval`、`bun -e` |
| `privilege` | `sudo` / `su` / `doas` / `login` / `dscl` / `security` / `launchctl` / `osascript` / `open` |
| `wrapper` | 执行另一个命令的包装器与远程拉代码的 runner：`env` / `xargs` / `nohup` / `timeout` / `time` / `nice` / `stdbuf` / `caffeinate` / `script` / `busybox` / `toybox` / `find`（带 `-exec` / `-execdir` / `-ok` / `-delete`）/ `npx` / `bunx` / `pnpx` / `uvx` / `pipx run` / `npm exec` / `git -c` |
| `not_binary` | §1 的 shebang 文本作 exe |
| `protected_path` | exe、脚本、cwd 或任一 argv 路径落在 Sigla.app、Sigla userData（两个网络）、`~/Library/Keychains`，或 ADR-0269 §2 密钥硬拦（目录与文件名）里；`cwd` 另须通过 ADR-0269 §1 可授权判定（ADR-0273 §3） |

- 理由：inline eval 没有文件可绑 hash，「总是允许」等于放行任意代码（OpenClaw `strictInlineEval`）；包装器让「判的」和「跑的」不是同一个程序（OpenClaw GHSA-gwqp / 48wf / qm9x / cwpp）；`osascript` / `open` 经 Apple Events 与 LaunchServices 让沙箱外的进程替它干活。
- 清单是代码里的封闭常量，进单测；只能经代码变更追加，不能经设置删减。
- **能确认**：其余命令，即「解释器 + 脚本文件」（含 `bash script.sh`：shell 脚本与 python 脚本同样绑 hash，边界都在沙箱）与「直接跑 Mach-O 二进制」（如 `git status`）。确认窗按 ADR-0263 §4 渲染结构化动作。

### 4. 沙箱 profile（C 档）

C 档命令在 ADR-0265 的沙箱子进程里跑，经同一个沙箱启动器，profile 由纯函数按规则生成：

- **读**：`(deny default)` 起步；home 以外的系统与工具链路径可读（`/usr`、`/bin`、`/opt/homebrew`、`/usr/local`、`/Library/Frameworks`、`/Applications/Xcode.app` 等，清单进单测）；home 以内默认不可读，只放：`cwd` 子树、这台节点 B 档已授权的目录、exe realpath 所在的安装前缀（如 `~/.pyenv/versions/3.12.7`、`~/.nvm/versions/node/v22.x`、`~/.local/share/uv/python/...`）。
- **写**：只许 `cwd` 子树与本次调用独占的临时目录（`TMPDIR`，跑完删除）。本次的 exe 与脚本文件本身禁写（`deny file-write*` 字面路径）。
- **恒拦**（读写都拒，优先于上面所有放行）：ADR-0265 §5 硬拦清单（Sigla userData、`~/Library/Keychains`、`/usr/bin/security`、Sigla.app）+ ADR-0269 §2 密钥硬拦（目录项与文件名项）。
- **进程与 IPC**：`appleevent-send` 全拒（否则可经 Apple Events 操控 Chrome，越过 A 档只读）；`mach-lookup` 只放平台运行所需的最小集（清单进单测，不含 `com.apple.coreservices.launchservicesd`、`com.apple.securityd` 一类）；`process-exec` 放行（脚本要起子进程，子进程继承同一 profile）；`process-fork` 放行。
- **网络**：规则上的 `network` 位决定，默认 `false`：
  - `false`：`network*` 全拒（含 localhost）。
  - `true`：放行出站 TCP / UDP 与 DNS；仍恒拒连接 Sigla 自己的本地 socket（A 档 relay 与执行器的 Unix socket 路径）。
  - 不做按域名的白名单：Seatbelt 只认地址与端口；在本机起代理做域名过滤，复杂度与绕过面都不值。
  - 联网位只能由用户在确认窗里勾选（默认不勾），模型不能在调用参数里申请。同一条 argv 勾与不勾是两条不同的规则。
- **`cwd` 约束**：必须是目录，且须通过 ADR-0269 §1 的可授权判定（home 子目录或外接卷，不含 `~` 本身与 `~/Library`（iCloud Drive / CloudStorage 除外），不是硬拦目录本身、内部或祖先）；命中回 `command_blocked`（`protected_path`）。因为 `cwd` 子树可写，太宽的 `cwd` 等于放开整个 home 的写。

### 5. 执行环境

- **env**：只给 `PATH=/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin`、`HOME`、`USER`、`LANG` / `LC_ALL`（取系统语言）、`TMPDIR=<本次临时目录>`、`TERM=dumb`。规则不带自定义 env。`PYTHON*`、`NODE_OPTIONS`、`DYLD_*`、`PERL5LIB`、`RUBYOPT` 因此天然不存在。脚本要用 key，从 `cwd` 里不在 ADR-0269 §2 硬拦文件名清单上的配置文件读（如 `config.toml`；`.env` 读不到，ADR-0273 §3）（GUI App 本来就拿不到用户 shell 的 env）。
- **stdin**：`/dev/null`。
- **超时**：`timeoutSec` 缺省 120，最大 600，与 `computer__exec` 一致；超时回 `command_timeout`，附已产生的输出。
- **输出**：stdout / stderr 合并，按到达顺序；回给模型时截到 16,000 字符，保留头 4,000 + 尾 12,000，中间标出省略字节数，`truncated: true`；执行器侧硬上限 4 MiB，超出即停读并结束进程组（防刷爆内存）。结果形状 `{ exitCode, output, durationMs, truncated?, network, changedPaths, leftoverProcesses? }`，按 ADR-0261 §2 用 nonce 信封包住，恒污染。
- **`cwd` 缺省**：exe 是解释器时取脚本所在目录；直接跑二进制时 `cwd` 必填，缺了回 `invalid_input`。

### 6. 并发、进程回收与停止

- **同一节点上 `desktop__run` 串行**，一次一条，其余排队（与本机确认队列分开）；A / B 的读不受影响。理由：一条命令写 `cwd` 时，另一条命令的脚本 hash 校验与执行之间不能被它改写；本机也不该被并发命令打满。
- 沙箱启动器让命令自成会话与进程组（`setsid`）。
- **结束**（超时、托盘停止、关开关、移除节点、Run 取消）：先遍历一次后代进程树（`proc_listchildpids` 递归），对进程组与整棵树发 SIGTERM，5 秒后 SIGKILL。
- **残留扫描**：命令正常退出或被结束后，再扫一次「本次沙箱起过的进程」（按启动时记下的 pid 与责任进程归属）；发现 double-fork 逃出进程组的残留，一律 SIGKILL，结果标 `leftoverProcesses: n`，卡片显示「命令留下过后台进程，已结束」。C 档不允许留常驻进程；要常驻的脚本，用户自己在本机起，bot 用 B 档读它的输出。
- 托盘停止 / 关开关时，运行中与排队中的命令一律结束，回 `desktop_stopped`（ADR-0261 §7），附已产生的输出。

### 7. 对外副作用：卡片标注与留痕

- **卡片**（复用终端卡，外壳带 `executionTarget`，ADR-0261 §8）显示：argv、`cwd`、退出码、耗时、**联网 / 不联网**、授权来源（命中规则 / 本次本机确认允许一次 / 本次新加「总是允许」）、`cwd` 内改动过的路径（运行期间 FSEvents 收集，最多列 50 条，超出标总数）、残留进程。
- **本机留痕**：main 本地审计日志记每次调用的完整 argv / `cwd` / exe 与脚本 hash / 联网位 / 授权来源 / 退出码 / 耗时 / 改动路径数，保留 90 天，设置页可看可导出；不存输出。
- **镜像到 DO 的只有元数据**：调用次数、耗时、退出码、错误码、联网位、授权来源、改动路径数；不含 argv 文本与输出（沿用云电脑「运营只看元数据」，ADR-0256 §6）。argv 本身已在线程的 tool call 里，归用户可见，不进运营指标。
- 由 C 档输出产生的下单意图照旧走写管线 Approval（ADR-0218），审批卡按 `executionTargets` 标出用过桌面节点（ADR-0261 §9）。

### 8. 错误码（补进 ADR-0261 §7）

| 码 | 何时 |
|---|---|
| `command_blocked` | 命中 §3 硬拒，附 `reason: "inline_eval" \| "privilege" \| "wrapper" \| "not_binary" \| "protected_path"` 与一句改法提示 |
| ~~`command_tier_unavailable`~~ | 并入 `tier_unavailable { tier: "command" }`（ADR-0273 §1） |

规则未命中不是错误码，而是进入本机确认，其结果码沿用 ADR-0263 §6。`desktop` 包描述写明：收到 `command_blocked` 时把 `reason` 与改法告诉用户，不要换个写法（换 wrapper、换解释器、拆成 inline）重试同一件事。

### 9. 需要的 spike（C 档上线闸，不卡 A + B 首发）

| # | 测什么 | 卡什么 |
|---|---|---|
| C1 | §4 读面下 pyenv / uv / conda / nvm / Homebrew python 与 node、venv、`git` 能否正常跑；`mach-lookup` 最小集 | profile 清单 |
| C2 | double-fork + `setsid` 逃逸后，残留扫描能否全找到（责任进程归属是否可用） | §6 |
| C3 | 大仓库 `cwd`（10 万文件）下 FSEvents 收集改动路径的开销 | §7 |
| C4 | `appleevent-send` 全拒后 `osascript` 经 python `subprocess` 能否绕过；`open` 经 LaunchServices 能否绕过 | §4 |
| C5 | 联网位 `true` 时，恒拒 Sigla 本地 socket 的 profile 写法是否生效 | §4 |

## Consequences

- `apps/desktop`：执行器加命令规则匹配（纯函数，进单测）、硬拒清单常量、C 档 profile 生成、串行队列、进程树回收与残留扫描、FSEvents 收集、本地审计日志；main 的确认窗加 C 档视图（argv、脚本 diff、联网勾选）与设置页规则列表（看 / 删）。
- `contexts/bot`：`desktop__run` 结果形状与错误码 `command_blocked` / `command_tier_unavailable`；终端卡加联网位、授权来源、改动路径、残留进程字段。
- 用户的脚本要用 key 只能放 `cwd` 的配置文件里；要常驻的脚本用户自己起。产品文案在 C 档开启时讲清这两点。
- 每次改脚本、升级 Homebrew 工具都会让规则失效、重新确认一次；这是精确绑定的代价，明知接受。
- 联网的 C 命令能把它读得到的东西（`cwd`、B 档目录）发出去；这是联网位存在的意义，由用户在确认窗里逐条决定，默认不联网。

## Rejected Alternatives

- **前缀 / 通配规则（Codex `prefix_rule`、Claude Code `Bash(cmd *)`、Gemini `commandPrefix`）**：SIGLA-2218 列了十几个公开绕过；放开的那一位正是参数注入的入口。
- **参数模板 / 枚举位**：首发没有必要，要做须新 ADR 且逐个工具审参数语义。
- **设置页手写规则**：Routine 不能用 C，没有预授权的需求；手写与模型实际发来的不一致时会诱导放宽。
- **模型提议规则范围（Codex Smart approvals）**：提示注入可借此要到过宽的规则。
- **经 shell 执行、再解析**：校验器与真实 shell 的解析差异是一整类 CVE 的根源；不经 shell 整类消失。
- **硬拒 shell 脚本（`bash script.sh`）**：shell 脚本与 python 脚本一样能起任意子进程，hash 绑定同样有效，边界都在沙箱；只拒 `-c` 与 stdin。
- **home 全量可读、只拦密钥清单**：清单永远列不全；联网时等于整个 home 可外泄。改为 home 内默认拒、按需放。
- **本机代理做按域名的出网白名单**：Seatbelt 管不了域名，代理要处理 TLS、DNS 与直连 IP 绕过，复杂度高、可靠性低；联网位由用户逐条决定更诚实。
- **透传用户 shell env / 规则带自定义 env**：`PYTHONPATH` / `DYLD_*` / `NODE_OPTIONS` 能让被授权的解释器加载任意代码，是 argv 规则看不见的维度。
- **允许 C 命令留常驻进程**：停止与撤销无法保证收干净；常驻需求用「本机自己起 + B 档读输出」覆盖。
- **并行跑多条命令**：hash 校验与执行之间可被另一条命令改写脚本。
