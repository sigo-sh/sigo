---
status: accepted
date: 2026-11-14
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0300. 执行端与 connector：云电脑脚本经连接代理只读调用，桌面不接本地 MCP，不可训练内容不进云电脑

Date: 2026-11-14

## Status

Accepted（[云电脑 / 桌面节点与 connector 的关系](https://linear.app/forsigner/issue/SIGLA-2378)，map [Connector：交易员个人 Agent 接入外部服务](https://linear.app/forsigner/issue/SIGLA-2360)。大佬授权 agent 按最佳实践代拍，不考虑存量负担）。§2 / §4 / §5 由 [SIGLA-2407](https://linear.app/forsigner/issue/SIGLA-2407) 实现（代理入口 `contexts/bot` 的 `connectorProxy`、客户端 `apps/bot/computer/sigla/`）；§6 的断开确认框补句未做。

**补充** [ADR-0288](./0288-connector-manifest-native-or-mcp-runtime-in-owner-do.md) §6 / §7（执行位置与「凭据不进电脑」不变，新增连接代理这条只读通道）、[ADR-0256](./0256-bot-computer-security-boundary-egress-allowlist-and-taint.md) §6（每次 exec 多注入一个非凭据的 `SIGLA_EXEC_ID`）。**收口** [ADR-0293](./0293-owner-added-remote-mcp-boundary.md) §2 留下的「桌面本地 stdio MCP」。**补充** [ADR-0299](./0299-connector-content-retention-audit-and-restricted-data-models.md) §3（断开确认框文案）与 §5（不可训练内容不进云电脑）。

依据：[竞品 connector 架构调研](https://github.com/berthlab/berth/blob/research/connector-competitors/docs/research/connector-competitors.md)（SIGLA-2362）；Anthropic programmatic tool calling 与「Code execution with MCP」、Cloudflare Code Mode（沙箱里的代码经绑定调 tool，沙箱无凭据、默认无出网，中间结果不进模型上下文）。

## Context

Connector tool 全部在所有者 `BotOwner` DO 执行，凭据永不进云电脑与桌面节点（ADR-0288 §6 / §7）。剩三件事没定：

1. 桌面节点能不能接本地 stdio MCP。竞品里本地 stdio 只在桌面端开放：Claude 的 `.mcpb` / plugin、ChatGPT 的「Desktop only」plugin（仅 allowlist 合作方）、Perplexity Mac；Grok Bot 允许在云电脑上跑「Command」型 MCP。它们的共同前提是对话与 agent 跑在那台机器上。Sigla 的 bot 跑在服务端 DO，对话三端同步，Routine 不依赖任何设备在线。
2. 云电脑 / 桌面里的脚本能不能直接调 connector。交易员的典型分析（把 Binance / Bybit 近 90 天成交拉进 pandas 和 HL 合并算 PnL、批量读 Notion 交易日志）现在只能让模型逐页调 tool、再把数据抄进文件：吃 token、吃每 Run 的工具预算、抄错没人发现。HL 早就不走这条路：脚本经出网白名单直读 `POST /info`（ADR-0256 §1）。业界方向一致：Anthropic 与 Cloudflare 都让沙箱里的代码经受控通道调 tool，结果留在沙箱。
3. ADR-0299 定了 Google 内容（不可训练内容）在线程里 30 天过期、断开即清、只进不训练的模型。它一旦被写进执行端的文件，Sigla 就管不住它的期限和去向：工作区会进 R2 备份，从工作区读回来的输出也不带「不可训练」标记，会被送给任意模型。

## Decision

### 1. 执行端不是 connector 的宿主：不接本地 / 命令型 MCP

- 桌面节点不接本地 stdio MCP：既不作为一种自加 MCP，也不新增 `desktop__mcp_*` 工具。云电脑上也不跑命令型 MCP。
- 用户确实要用本机的 MCP server 或 CLI 时，走现有的 `desktop__run`：动作确认、硬拦、污染都照桌面节点的规则（ADR-0274）。
- 理由：
  - connector 的不变量在本地 stdio 上全部失效：凭据在用户机器的环境变量 / Keychain 里，Sigla 管不到；出网不经 `ConnectorHttp`；tool 只在那台电脑在线时存在，清单随节点变；Routine 不能依赖它。把它算成 connector，等于在 connector 里开一个「可用性看设备、安全看用户机器」的特例。
  - 能力上不缺：本机命令和文件桌面节点已经有，GUI 下一版也有；本地 MCP 能做的事，经 `desktop__run` 都能做，而且每一步都有动作确认。
  - 云电脑上的命令型 MCP 没有凭据可用（ADR-0256 §6），能做的事 `computer__exec` 都能做。

### 2. 连接代理：云电脑脚本只读调用本 bot 已授予的 connector tool

云电脑镜像预装 `sigla` CLI 与同名 Python / Node 模块：`sigla connectors list`、`sigla connectors call <tool> --json '<args>'`。调用经容器出网拦截转到所有者 DO，由 DO 用和模型调用同一条路径执行，结果以 JSON 返回给脚本。

- **只读**：只开放 `effect: read` 的 tool。对外写、资金写、自有写一律不开放，写只能由模型调 tool、走审批（ADR-0290 / 0292）。
- **权限是模型能力的子集，不新增权限**：只开放这个 bot 在该连接上有 read 及以上授予的 connector（ADR-0290 §3）；tool 名、入参 schema、`connection` 别名规则与模型看到的完全一致（ADR-0288 §5）。
- **不开放的 connector**：
  - 自加 MCP（`source: owner`）：入参会发给第三方 server，ADR-0293 §6 的 MCP 参数闸靠「URL 是否在污染来源或所有者消息里原样出现过」判断，脚本拼出来的参数无从判断。
  - `dataUse: no_training` 的 connector（v1 是全部 Google connector），见 §4。
  - 计量 connector（ADR-0298 §3，如 X）：按次扣平台额度，循环调用会在用户看不见的地方花钱。
  - `hl`：脚本已经能经白名单直读 `/info`，不需要第二条路。
- **凭据与身份**：凭据仍只在 DO 的 `ConnectorHttp` 句柄里（ADR-0288 §7）。DO 每发起一次 `computer__exec`，给这个进程注入一个随机的 `SIGLA_EXEC_ID`，绑定（所有者, bot, Run, toolCallId），exec 结束即失效。代理地址只在容器出网拦截里可达，不是公网端点，所以 `SIGLA_EXEC_ID` 带出容器没有用，不算凭据。exec 结束后残留的后台进程拿着旧 id 调用一律拒绝。
- **上限**：每次 exec 至多 100 次代理调用、同时至多 4 个在途；超出回 `proxy_limit`。每次调用照常受（所有者, connector）令牌桶、ADR-0298 的每所有者每日调用上限与中继份额约束。原始响应体上限沿用 ADR-0288 §8 的 5 MB。
- **留痕**：代理调用不单独成为线程里的 tool part。`computer__exec` 的结果与终端卡附一行汇总 `connectorCalls: [{ tool, connection, count, errors }]`，所有者能看到这条命令读了哪些连接。读不写 `AuditEvent`（ADR-0299 §6）；运营指标照 ADR-0299 §7 零内容。
- **污染**：用过代理的 Run 在污染来源集合里加入 `{ kind: connector, ref: <连接 id> }`（ADR-0292 §1）。这个 Run 本来就因为用了云电脑而污染（ADR-0256 §4）；加来源是为了确认卡能写清「参数可能来自 Binance 数据」。
- **Routine**：云电脑在 Routine 里可用时（computer.md 第 ② 阶段），代理随之可用，规则不变。
- **残余风险（接受）**：同一所有者的多个 bot 共用一台云电脑（ADR-0254），同 uid 的恶意脚本可以读到另一个 bot 并发 exec 的 `SIGLA_EXEC_ID`，借它读那个 bot 有授予的连接。结果只能落进同一个所有者的工作区，而工作区本来就是名下 bot 共用的；且只读、受上限约束。授予管的是 bot 能调什么，不是同一所有者的 bot 之间的保密。

### 3. 桌面节点不开连接代理

桌面执行器的子进程可以联网，跑着用户自己的 coding agent（ADR-0277）。给它开连接代理，就是让用户机器上任意进程读到所有者的邮件和交易所数据，并能直接发出去。云电脑能开，是因为它的出网白名单里没有攻击者能读到的出口（ADR-0256 §5）；桌面节点没有这个前提。桌面要 connector 数据，只能由模型调 tool 后用 `desktop__write_file` 写入，过动作确认（ADR-0288 §7 原规则）。

### 4. 不可训练内容不进云电脑；可以写到所有者自己的电脑

- **判据**：沿用 ADR-0299 §5 第 3 条的投影判定。本次模型调用的上下文（投影前）含不可训练内容时，以下调用不执行，回 `restricted_content { connector }`：`computer__exec`、`computer__write_file`、`computer__edit_file`、`desktop__copy_to_computer`。`computer__read_file` 与 `computer__export_artifact` 照常（数据从电脑往外走）。
- 模型拿到错误码后应告诉用户：Google 内容不能放进云电脑，可以换一个新对话做计算，或把文件下载后自己上传。包描述写明这条，eval 加一例。
- **为什么禁止，不做「受限工作区」**：Sigla 追踪不了 Linux 里的文件来源（ADR-0256 §4）；要守住期限，只能给整个工作区打「受限」标记，然后让全部云电脑输出都按不可训练处理、到期重置整个工作区、断开 Google 连接也连带重置。这会让同一所有者名下用非不训练模型的 bot 都用不了云电脑，也会删掉所有者的其他工作。禁止只在上下文里有 Google 内容的那几次调用生效，可以证明，也容易解释。Gmail 是 restricted scope，Google 数据进 Sigla 托管的存储还会扩大 CASA 评估范围。
- **桌面节点照常可写**：`desktop__write_file` 写的是所有者自己的电脑，是用户指令下的导出，属于 Limited Use 允许的面向用户的功能。未信任的节点在确认窗里显示写入内容摘要。写到那台电脑后，它就是用户自己的文件；之后从那里读回来的内容按桌面输出处理（untrusted），不再带「不可训练」标记。
- 用户自己上传进云电脑的文件（composer 上传、`desktop__copy_to_computer` 在上下文不含 Google 内容时）不受这条限制：那是用户的文件，不是 Sigla 从 Google API 拿到的数据。

### 5. 执行端产出给 connector：附件只收产物

- connector 的写 tool 要带文件时（Telegram 发图、Drive 上传、Notion 附件），入参只收产物的 `artifactId`（`computer__export_artifact` 的结果），不收工作区路径或桌面路径。产物已经在电脑外（R2）、内容固定、所有者在线程里看得到，确认卡可以预览它；工作区路径在批准与执行之间会变。
- 带产物附件的写一律人审：不进 ADR-0292 的污染自动档（附件内容来自云电脑输出，属于 (c) 级，无法判定是否惰性）。发出本来就逐次确认，不变。
- 桌面上的文件要发出去，先 `desktop__copy_to_computer` 再导出产物，两步都有确认。

### 6. 工作区里的 connector 数据不跟随线程的留存规则

- 经模型或连接代理写进工作区的 connector 数据（不含不可训练内容，§4）是所有者的工作成果，不按 ADR-0299 §2 过期，也不在断开连接时清除；它的生命周期归云电脑（重置云电脑、所有者硬删，ADR-0254 / 0258）。
- ADR-0299 §3 的断开确认框补一句：「已写进云电脑的文件不会删除，需要的话去 Bot 设置里重置云电脑。」

## Considered Options

- **桌面本地 stdio MCP 作为一种自加 MCP**（Claude Desktop / ChatGPT Desktop-only 的做法）：否决，见 §1。它们的对话就在那台机器上；Sigla 的 bot 在服务端，Routine 不依赖设备。
- **桌面本地 MCP 作为执行端能力 `desktop__mcp_call`**：暂不做。`desktop__run` 已经覆盖，加一层只多一套清单与复核界面。有真实需求再在桌面节点 map 里另开票。
- **不开连接代理，维持「只由模型中转」**：否决。HL 已经证明批量数据该由脚本直读；交易所成交分析是交易员的核心场景；模型逐页抄数据既贵又易错。代理不新增权限（§2），风险由只读、白名单出网和上限收住。
- **代理也开放写（写进审批队列）**：否决。脚本循环生成发出会刷屏审批卡，参数来源对所有者不可见；写只该来自模型的一次明确调用。
- **代理在桌面节点也开放**：否决，见 §3。
- **代理入参带凭据或签名 URL 交给脚本直连厂商**：否决，凭据进电脑违背 ADR-0288 §7，脚本出网也要因此放开厂商域。
- **受限工作区（Google 内容可进，工作区整体打标记、到期重置）**：否决，见 §4。

## Consequences

- 镜像加 `sigla` CLI 与 Python / Node 模块；出网 Worker 加代理路由（拦截内部 host，转 `BotOwner` DO 的代理入口，带 `SIGLA_EXEC_ID`）；DO 加 exec 级 id 表与代理入口，复用 connector 执行路径；`computer__exec` 结果与终端卡加 `connectorCalls` 汇总；公共错误码加 `proxy_limit`、`restricted_content`。`exec` 的 description 由 domain 里的镜像清单常量生成，加一段「能用 `sigla connectors` 读已连接的服务」。
- 容器启动参数白名单不变；每次 exec 的进程环境多一个 `SIGLA_EXEC_ID`，单测断言它不是 Worker secret、exec 结束即失效。
- connector 写 tool 的附件契约统一为 `artifactId[]`，进清单的入参约定。
- 云电脑浏览器（第 ③ 阶段）开放网页 GET：代理会让工作区里的私有数据变多，浏览器上线时须复核「模型拿工作区数据拼进导航 URL」这条出口（可沿用 ADR-0292 §5 的来路不明链接判据）。归云电脑 map 的浏览器设计。
- 实现归 Connector v1 的切片票；依赖云电脑首刀（`computer__exec` 与出网 Worker）先落地。
