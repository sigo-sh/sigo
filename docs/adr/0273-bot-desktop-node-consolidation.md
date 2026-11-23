---
status: accepted
date: 2026-11-10
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0274-bot-desktop-node-general-executor-with-action-confirmation
codified_in: []
---

# 0273. 桌面节点定稿收口：档位不可用统一为 `tier_unavailable`，硬拦清单只许追加收紧，C 档受保护路径按 ADR-0269 判，调试启动信号延后上报

Date: 2026-11-10

## Status

**部分被 [ADR-0274](./0274-bot-desktop-node-general-executor-with-action-confirmation.md) 修订**（2026-11-10）：§1–§4（档位不可用、硬拦口径、C 档受保护路径、Routine 越界码）以 0274 为准；§5 调试启动信号不变。

Accepted（2026-11-10，SIGLA-2234 汇总会话；收口 ADR-0261–0271 之间的不一致，各条都由既有 ADR 的原则推出，没有新的产品取舍；按 map 授权代为决策，待大佬复核）。所属 map：SIGLA-2213「Bot 桌面节点（你的电脑）系统设计」。规格见 [`docs/bot/desktop-node.md`](../bot/desktop-node.md)。

修订：

- **ADR-0261 §7**：错误码 `command_tier_unavailable` 改名为 `tier_unavailable`，适用三档（§1）。
- **ADR-0263 §3**：本机确认按档的适用范围写成总则，A 档是明文例外（§4）。
- **ADR-0265 §4**：启动自检的判据加 `--inspect*`、`NODE_OPTIONS`、`ELECTRON_RUN_AS_NODE`（§5）。
- **ADR-0269 §7**、**ADR-0270 §8**、**ADR-0271 §5**：档位被关时统一回 `tier_unavailable`（§1）。
- **ADR-0269 Rejected**：「硬拦清单进 KV」的否决理由更正（§2）。
- **ADR-0270 §3 / §4 / §5**：受保护路径与 `cwd` 的判定改为引用 ADR-0269 的条款（§3）。
- **ADR-0271 §4 / §6**：`debug_launch_rejected` 的判据与上报路径（§5）。

承 ADR-0261–0271 其余全部条款，不改它们。

## Context

汇总规格时核对出六处不一致：

1. 档位被关有三个说法：B 档自检失败回 `capability_not_granted`（ADR-0269 §7），C 档自检失败回 `command_tier_unavailable`（ADR-0270 §8），运营按档关回 `capability_not_granted`（ADR-0271 §5）。而 `capability_not_granted` 在 ADR-0261 §4 的意思是「用户没授权这一档」，附的是授权了这一档的其他电脑，模型据此会叫用户去授权，方向是错的。
2. 硬拦清单口径不同：A 档站点是「KV 平台名单 ∪ 内置底线」（ADR-0268 §3），B 档密钥文件只随包、不进 KV（ADR-0269 §2）。ADR-0269 否决 KV 的理由是「多一个服务端控制本机可读范围的入口」，但并集只会更严，服务端借它放宽不了。
3. ADR-0270 以「SIGLA-2230」引用 B 档清单，写于 ADR-0269 定稿前，有两处对不上：
   - `protected_path` 说「落在不许授权的根里」。ADR-0269 §1 最后定的是白名单（只许 home 子目录与外接卷），照字面理解，`/usr/bin/git` 也落在「不可授权区域」里，C 档就跑不了系统命令。
   - ADR-0270 §5 说「脚本要用 key，从 `cwd` 里的配置文件读」，而 §4 又把 B 档密钥硬拦整份加进 C 档 profile 的恒拦。`.env`、`credentials.json`、`*.key` 都在清单里，脚本读不到。
4. Routine 在 B 档越界时复用 ADR-0267 的 `confirmation_unavailable`，没有像 A 档那样另设码，需要说明这是有意的。
5. ADR-0263 的总则是「范围外：硬拒或本机确认」，A 档却是范围外直接拒（ADR-0268 §2）。ADR-0263 加了修订说明，但 §3 的粒度表里还留着 A 档那一行。
6. `debug_launch_rejected`（ADR-0271 §4）写着「`--inspect` / `NODE_OPTIONS` 等启动被 main 拒绝」，而 ADR-0265 §4 的自检只查 `--remote-debugging-*`。ADR-0271 §6 又说这个信号「经 main 交给执行器上报」，可 main 此时已经退出，执行器还没起来。

## Decision

### 1. 档位不可用统一回 `tier_unavailable { tier }`

- 一档**授权了但当前用不了**时，`desktop__*` 回 `tier_unavailable`，附 `{ tier: "browser" | "files" | "command" }`。原因有两个：金丝雀自检失败或 `sandbox-exec` 不可用（B / C，ADR-0265 §5），或者运营在 KV `BOT_CONFIG.desktop.disabledTiers` 里关了这一档（ADR-0271 §5）。
- 不告诉模型是哪一种原因，对齐 `desktop_unavailable`（ADR-0266 §4）。自检失败时，用户在这台电脑的设置页能看到原因（健康类信号，ADR-0271 §4）。
- `capability_not_granted` 只留给「这台电脑没授权这一档」（ADR-0261 §4）。
- 和在线状态一样，档位不可用**不改变可见集，也不改变候选**（ADR-0261 §4–§5）：候选只看授权，结果才确定。
- `command_tier_unavailable` 并入本码，不再单列。
- `desktop` 包描述写明：这是暂时的，告诉用户「这台电脑的 <档> 暂时不可用」，不要改用别的档或别的电脑去做同一件事，除非用户同意。

### 2. 硬拦清单：内置底线只随包，服务端只能追加

两档的硬拦按同一条原则：**内置底线随包发布，恒生效，服务端删不掉；服务端只能往上追加（取并集），不能删减或放宽。** 这是 ADR-0262 §3「收紧任意端、放宽只在本机」在清单上的取值。

- **A 档站点**是开放集合：新的交易所、钱包、邮箱服务一直在冒出来，等发版来不及。所以开 KV 追加（ADR-0268 §3 不变）。
- **B / C 档密钥文件**是封闭集合：密钥文件的命名约定很少变，随发版收紧就够了。所以不开 KV（ADR-0269 §2 不变）。
- ADR-0269 Rejected 里「硬拦清单进 KV、可远程追加」的否决理由更正为：封闭集合用不上远程追加，多一条下发通道只多一个故障点。原理由「服务端控制本机可读范围」不成立，因为并集只会更严。
- 以后 B / C 要远程追加，可以照 A 档的形状加，不需要推翻本条。

### 3. C 档的受保护路径与 `cwd`：直接引用 ADR-0269 §1 / §2

ADR-0270 里的「B 档密钥硬拦清单 / 不许授权的根（SIGLA-2230）」一律改为下面的具体条款：

- **恒拦**（profile 读写都拒，`command_blocked { reason: "protected_path" }`）= ADR-0265 §5 的四项（Sigla userData、`~/Library/Keychains`、`/usr/bin/security`、Sigla.app）∪ ADR-0269 §2 的密钥硬拦（目录项与文件名项都算，同样做大小写折叠与 NFC）。
- **exe、脚本与 argv 路径**：exe 与脚本的 realpath，以及 argv 里按 `cwd` 能解析到已存在路径的那几位，命中上面的恒拦，回 `protected_path`。这里**不**套用 ADR-0269 §1 的可授权白名单：`/usr/bin/git`、`/opt/homebrew/bin/python3` 不在白名单里，但它们是 C 档的正常 exe。
- **`cwd`**：必须通过 ADR-0269 §1 的可授权判定（同一个纯函数）：home 下的子目录（不含 `~` 本身；`~/Library` 下只放 iCloud Drive 与 CloudStorage）或外接卷，且不是硬拦目录本身、内部或祖先。不通过回 `protected_path`。理由不变（ADR-0270 §4）：`cwd` 子树可写，太宽就等于放开写整个 home。
- **脚本读 key 的方式**：密钥文件名在 C 档 profile 里同样恒拦，脚本读不到 `cwd` 里的 `.env`、`credentials.json`、`*.key`、`.netrc` 等文件。ADR-0270 §5 的「从 `cwd` 里的配置文件读」改为「从 `cwd` 里**不在硬拦文件名清单上**的配置文件读（如 `config.toml`）」。C 档开启引导与 `command_blocked` / `EPERM` 的提示文案要讲清楚这一点。
  - 不给 C 档的 `cwd` 开豁免：被注入的指令同样能让模型发起「读 `.env` 再联网」的命令，而用户在确认窗里看到的是一条熟悉的脚本命令，未必注意到联网勾选的后果。Codex 的 `deny` 与 Claude Code 的 `denyRead` 也都作用于命令本身。
  - 代价：用 python-dotenv 惯例的用户要把文件改个名。明知接受；首发 C 不在其中（ADR-0264），C 上线前可按反馈复议，复议须新 ADR。

### 4. 本机确认的适用范围（ADR-0263 总则的明文版）

| 档 | 范围外的动作 | 人在场 | Routine 来源 |
|---|---|---|---|
| A | 站点未授权 | `site_not_authorized`，**不弹本机确认**（Chrome 授权只能在扩展页里由用户点出、授予即持久，做不出「允许一次」，ADR-0268 §2） | 同左 |
| A | 硬拦站点 / 危险路径 | `site_blocked` | 同左 |
| B | 授权根外、在可授权区域内 | 本机确认 | `confirmation_unavailable` |
| B | 密钥硬拦 / 受保护位置 / 硬链接 | `path_blocked` | 同左 |
| C | 规则未命中、不在硬拒清单 | 本机确认 | —（Routine 见不到 C，ADR-0267） |
| C | 硬拒清单 | `command_blocked` | — |

- ADR-0263 §3「总是允许」的粒度表里，A 档那一行作废，以本表为准。
- Routine 的规则是：**人在场时会弹本机确认的那一格，Routine 回 `confirmation_unavailable`；其余格子和人在场时回同一个码。** 所以 B 档越界不另设 `path_not_granted`：模型该做的事和 A 档的 `site_not_authorized` 一样（不重试，告诉用户回电脑前授够），但两者的含义不同。`confirmation_unavailable` 表示「人在场就能当场放行」，`site_not_authorized` 表示「只能去设置里加」。合并会丢掉这个区别，分开也不会让清单变长。

### 5. `debug_launch_rejected`：判据与延后上报

- **判据**（修订 ADR-0265 §4）：打包版 main 在 `ready` 前检查，命中以下任一项就退出：
  - 命令行带 `--remote-debugging-port` / `--remote-debugging-pipe`（没有 fuse 管这两个，这是必须查的）；
  - 命令行带 `--inspect*`，或环境变量有 `NODE_OPTIONS`、`ELECTRON_RUN_AS_NODE`。这几项已经被 fuse 废掉、不会生效，但正常启动不会带它们，出现即攻击迹象，一并拒绝。
- **上报**（修订 ADR-0271 §6）：main 退出前把信号写进本机审计日志，并在 userData 里留一个「待上报」标记（只含信号码、时间、App 版本）。下一次正常启动、执行器连上 DO 后，执行器上报这条事故类信号，再由 main 清掉标记。
  - 标记与日志都在 userData 里，执行器的沙箱子进程碰不到（ADR-0265 §5），执行器本身也只能经 `MessagePort` 向 main 要待报项，删不掉它。
  - 局限：攻击者可以在同一用户下删掉标记。这个信号只算下限，与 ADR-0271 §6 的「已知局限」同一口径。

### 6. 两条运维细节的落定

- **`minAppVersion`**（ADR-0271 §5）：换 ticket 时 DO 比对执行器在签名请求里带的 App 版本，低于下限回 `426 app_outdated`。执行器收到后不再重试，提示用户升级。已在线的旧版连接，在下一次 5 分钟巡检时以 `4003` 断开（ADR-0262 §4），重连时撞上 426。对模型来说这台电脑就是不在线，回 `desktop_offline`，不另设码。
- **C 档串行与并发上限**（ADR-0267 §7 / ADR-0270 §6）：每台至多 2 条在途调用，Routine 又见不到 C，所以 `desktop__run` 的排队最多 1 条。排队中的调用占在途名额；`timeoutSec` 从真正开跑时算起，排队等待最长就是前一条的超时（≤ 600 s）。

## Consequences

- `contexts/bot`：`desktop` 包错误码去掉 `command_tier_unavailable`、加 `tier_unavailable`；包描述按 §1 / §4 写。
- `apps/desktop`：C 档 profile 恒拦与 `protected_path` 判定复用 B 档的硬拦常量与可授权判定纯函数（ADR-0269 Consequences 已要求共用）；启动自检判据按 §5，并加待上报标记。
- `apps/bot`：ticket 签发比对 `minAppVersion`，回 426。
- SIGLA-2232 的错误卡清单里 `command_tier_unavailable` 换成 `tier_unavailable`（出卡：「这台电脑的 <档> 暂时不可用」）。

## Rejected

- **档位被关沿用 `capability_not_granted`**：模型会叫用户去授权，可用户已经授过权，这条路走不通。
- **B / C 密钥清单也开 KV 追加**：封闭集合用不上；以后需要时照 §2 加，不推翻任何条款。
- **C 档 `cwd` 内豁免密钥文件名**：见 §3。
- **`protected_path` 照字面套用 ADR-0269 §1 白名单**：系统与 Homebrew 的可执行文件全会被拦，C 档没法用。
- **Routine 的 B 档越界另设 `path_not_granted`**：见 §4。
- **`debug_launch_rejected` 由 main 在退出前直接上报**：main 退出前要建网络连接，就得在已被认为不可信的启动里使用会话凭据；延后由正常启动的执行器上报，不在可疑进程里碰任何凭据。
