---
status: accepted
date: 2026-11-14
supersedes: []
amends:
  - 0221-bot-tool-packs-registry-and-deferred-loading
superseded_by: []
amended_by: []
codified_in: []
---

# 0293. 所有者自加远端 MCP：只能在设置里加，冻结清单 + 逐 tool 复核，定义与输出都算污染，出网只到注册时的 origin

Date: 2026-11-14

## Status

Accepted（[所有者自加远端 MCP 的边界](https://linear.app/forsigner/issue/SIGLA-2369)，map [Connector：交易员个人 Agent 接入外部服务](https://linear.app/forsigner/issue/SIGLA-2360)。大佬授权 agent 按最佳实践代拍，不考虑存量负担）。尚未实现。

承接 [ADR-0288](./0288-connector-manifest-native-or-mcp-runtime-in-owner-do.md) §4 / §8 / §9 / §10（命名、出网、只用 tools 子集、自写薄 client）、[ADR-0289](./0289-connection-auth-self-built-sealed-in-owner-do.md) §4（RFC 9728 发现 + RFC 8707 + CIMD→DCR→静态 bearer）、[ADR-0290](./0290-connector-effect-class-grant-and-external-write-approval.md) §1 / §6（初值一律「发出」、`mcp.write` 通用卡）、[ADR-0292](./0292-tainted-run-autonomy-funds-never-own-write-additive-inert.md) §2 / §6（输出整段 (c)、`taintedAuto` 恒 `never`）。这些不再议。**修订** [ADR-0221](./0221-bot-tool-packs-registry-and-deferred-loading.md) §5：自加 MCP 的 tool 恒为 deferred，不受 10% 阈值影响（§5）。

依据：[竞品 connector 架构调研](https://github.com/berthlab/berth/blob/research/connector-competitors/docs/research/connector-competitors.md)（SIGLA-2362）的「自加 MCP」「读写分级」「注入防护」三栏；[CF 栈 MCP client 与 OAuth 调研](https://github.com/berthlab/berth/blob/research/connector-cf-auth/docs/research/connector-cf-auth.md)（SIGLA-2363）；MCP 规范 2025-06-18 起的安全最佳实践（tool poisoning、rug pull、SSRF）与 Invariant Labs 的 tool poisoning / rug pull 披露。

## Context

前几份 ADR 已经把自加 MCP 的运行时、授权与审批骨架定了，剩下的边界问题：

- 谁能加、在哪加，模型能不能替所有者加。
- server URL 与静态 key 怎么存（不少 server 把 key 放在 URL 里，例如 Zapier 的个人 MCP 地址）。
- 冻结清单的复核界面要回答什么；所有者改级别算不算清单变更；server 端 tool 变了怎么办。
- server 写的 tool description 本身就是第三方文本（tool poisoning 的载体），进不进上下文、算不算污染。
- 「只读」级别的 MCP 调用也会把参数发给第三方：被注入的模型可以把私有数据塞进参数（典型是 fetch / 搜索类 tool 的 URL 参数）。
- 资金写不能出现在自加 MCP 里，但所有者完全可能加一个交易所的 MCP，它的 tool 实际就在动钱。
- Routine 能不能用；官方目录走 MCP 的项与自加的待遇差在哪。

竞品：

- **ChatGPT** 自加 MCP（Developer mode）只在 web 设置里加；新 action 默认关、批准后冻结、server 变更按 diff 重批；server 描述按 untrusted 展示。
- **Claude** 自定义 connector 只在设置里加，只接远端 HTTPS，认证只有 OAuth 或无认证；tool 级启用开关；annotation 直接决定权限（Sigla 已否，ADR-0290 §1）。
- **MausBot** 自加 MCP 永不预批；**Anthropic 目录**拒收转移资金类 connector。
- **Cursor / Claude Code** 允许任意 header 与本地 stdio，属于开发者工具的威胁模型，不适用于托管在 Sigla 服务端、能碰交易账户的 bot。

## Decision

### 1. 谁能加、在哪加

- 只有所有者本人在「连接」页手动添加（三端都能加；界面归 [「连接」页与授权流（三端）](https://linear.app/forsigner/issue/SIGLA-2371)）。
- **模型不能提议添加 MCP server**：不提供 `propose_mcp_server` 之类的 tool，聊天里贴一个 URL 让 bot「接上」只会得到去设置页的指引。理由：「加这个 server」是注入最想要的一步，而所有者分辨不出一张由注入诱导的添加卡。
- 不限制模型来源或订阅档：是否收费、上限是否分档归 map「计费与权益」fog。v1 上限：每个所有者 10 个自加 server，每个 server 启用的 tool ≤ 40（KV `BOT_CONFIG`，留给计费分档）。
  > 修订（[ADR-0298](./0298-connector-billing-no-metering-only-custom-mcp-tiered.md) §5）：server 数改为权益 `bot.custom_mcp_servers.max`（free 1 / pro 10 / max 10），降档超额的 server 保留但停用；每 server tool ≤ 40 仍在 KV、不分档。

### 2. URL、transport 与认证

- **URL**：`https://`，端口只能是 443（不写端口），不带 fragment 与 userinfo。host 必须是域名，按 ADR-0288 §8 的拒绝名单校验（IP 字面量、`localhost`、`.local` / `.internal`、私网 / 链路本地 / metadata、Sigla 自家域、venue 写端点）。
- **transport** 只接 Streamable HTTP（ADR-0288 §9）。添加时立即 `initialize` + `tools/list`，失败即不保存。
- **认证三选一**：
  - `none`：无认证。
  - `oauth2`：ADR-0289 §4 的流程，不再议。授权服务器 origin 在首次授权时记入该 server 的 `egress`；之后重新授权发现授权服务器变了，按 §4 的变更处理，不静默放行。
  - `api_key`：一个 header。header 名只能是 `Authorization`（值按 `Bearer <key>` 发）或所有者填写的一个 `X-` 开头的名字；不支持多个 header、cookie、query 参数传 key。
- **URL 本身按凭据对待**：完整 URL 与 key 一起密封进 `connection_secrets`（ADR-0289 §3）；明文元数据只存 origin。界面、卡片、审计、日志只显示 origin。这样把 key 放在路径里的 server 不会泄露 key。
- 不接本地 stdio、不接 HTTP+SSE、不接所有者自带 OAuth client（ADR-0288 §9、ADR-0289 §4）。桌面本地 stdio MCP 也不接（[ADR-0300](./0300-execution-targets-and-connectors-readonly-proxy-no-local-mcp.md) §1：本机 MCP / CLI 走 `desktop__run`）。

### 3. 添加时的复核：逐 tool 定启用与级别

- 复核界面列出 `tools/list` 的每一个 tool，显示：清洗后的全名、server 给的 description（按 untrusted 原样展示，不渲染 markdown 链接与图片）、入参 schema、annotation（`readOnlyHint` 显示为「server 声称只读」）。
- 每个 tool 两个所有者设置：**启用**（默认开）与**影响级别**（初值一律「对外写·发出」，可改为「自有写」或「只读」，永不能是资金写）。
- **疑似动钱的 tool 锁死在「发出」**：tool 名或 description 命中资金类关键词（transfer、withdraw、send funds、payment、pay、order、trade、swap、bridge、sign、approve、deposit 等，词表进 KV `BOT_CONFIG`），或 server host 在已知交易所 / 钱包 / 支付域名单上，该 tool 不能下调级别，界面标「可能动用资金，Sigla 不会替你自动执行」。理由：Sigla 无法识别第三方 server 的资金语义，资金写的闸、限额与 kill switch 都管不到它；锁在「发出」等于每一次都要所有者看着完整参数按批准。
- 不拒收交易所类 server：拒收只会把所有者推去别的工具；锁「发出」已经保证没有自动执行。
- 每个 server 有一段**所有者备注**（≤ 200 字，所有者自己写），用于 `tool_search` 的目录说明（§5）。
- 保存即冻结（§4），记审计事件。

### 4. 冻结、改级别与 server 变更

- **冻结快照**只包含 server 提供的东西：每个 tool 的原名、description、inputSchema、annotations 的规范化哈希，加上 server origin 与授权服务器 origin。
- **所有者设置是叠加层，不在快照里**：启用开关、影响级别、所有者备注随时可改，改动记审计事件，不重新冻结，也不需要 diff 重批。下调级别是放宽权限：只能在设置页做，污染 Run 里的模型无从提议（ADR-0292 §7）；不限端（ADR-0290 §3）。
- **漂移检测**：每个 Run 首次调用该 server 时（ADR-0288 §10 的懒连接），`initialize` 之后跑一次 `tools/list` 与快照比对。忽略 `tools/list_changed` 通知，只认这次比对。
  - 被调用的 tool 哈希变了或不见了：本次调用不发出，返回 `mcp_tool_changed`，附「去复核」卡。其他没变的 tool 照常可用。
  - 有任何差异：server 进入「待复核」，给所有者发推送 `mcp_server_changed`（按 server 去重，24 h 一次）。
  - `initialize` 返回的 `instructions` 一律丢弃，不进上下文。
- **所有者复核 diff**：新增的 tool 默认关、级别初值「发出」；改过的 tool 级别重置为「发出」、启用状态保留；删掉的 tool 从叠加层移除。确认后重新冻结。所有者也可以随时手动「刷新」，走同一个 diff 界面。
- **授权服务器 origin 变了**（重新授权时发现）：视同 server 变更，先复核再放行。

### 5. 上下文加载与污染

- 自加 MCP 的 tool 恒为 `deferred`，不论 tool 定义总 token 是否超过 10% 阈值（修订 ADR-0221 §5）。`tool_search` 描述里的全量名单只列清洗后的全名与所有者备注，不列 server 的 description。
- **server 写的 description 进上下文即污染**：`tool_search` 把某个自加 MCP tool 的定义加载进线程时，本 Run 加入污染来源 `{ kind: mcp, ref: <server origin> }`（ADR-0292 §1）；之后该线程的 Run 只要已加载集里有它，就带这个来源。名字与所有者备注是短标识 / 所有者文本，不污染。
- 理由：description 是 tool poisoning 的直接载体，冻结只防 rug pull，挡不住第一次就写好的恶意描述；所有者在复核界面读不完、也读不出藏在长描述里的指令。代价很小：调用 MCP 的结果本来就整段 (c) 污染（ADR-0292 §2），只加载不调用的情况很少；而恒 deferred 保证没用到 MCP 的 Run 不受影响。
- 规范化：description 去掉控制字符、Unicode tag / 双向控制符与零宽字符，截到 1024 字符；单个 inputSchema 序列化后 ≤ 8 KB，超出的 tool 在复核界面标为不可启用。
- 交易 bot 想保持闸内自动：别给它授予自加 MCP 的连接（ADR-0290 §3 按 bot × 连接授予）。

### 6. 「只读」级别也是对外发送：参数闸

- 每次 MCP 调用都会把参数发给第三方 server，所有者下调成「只读」或「自有写」的 tool 也一样。这些级别的调用过一道**MCP 参数闸**（纯函数，在对外写闸之前）：本 Run 污染，且参数里任一 URL 没在本 Run 的污染来源内容或所有者消息里原样出现过（同 ADR-0292 §5 的「来路不明的链接」判据），即 `needs_approval`，理由码 `tainted_mcp_args`，出 `mcp.write` 卡（标「只读 tool，但参数含来路不明的链接」）。
- 「发出」级别本来就逐次确认，卡上照 ADR-0292 §5 标警示。
- 理由：fetch / 搜索 / 抓取类 MCP tool 被下调为只读后，是把私有数据塞进 URL 查询串外泄的现成通道（lethal trifecta 的第三条腿）；URL 是这类外泄最常见的载体，且检查是机器能做的。不做一般化的参数数据流追踪（ADR-0220 §6、ADR-0292 §4 的理由不变）。
- 复核界面在所有者把带 `format: uri` 或名字含 `url` 参数的 tool 下调为只读时提示这条风险。

### 7. Routine 里能用

- 自加 MCP 在 Routine 里与聊天同等可用，跟随所属 bot 的连接授予，不另设开关。
- 结果：只读调用（过 §6 参数闸）自动执行；自有写恒 `never`，污染 Run 里必转人审（ADR-0292 §6）；发出逐次确认。确认卡挂在 Run 线程上并推送（ADR-0290 §6）。
- Routine 里撞上 `mcp_tool_changed` 或 `connection_unavailable`：该调用失败，Run 照常继续。
- 不禁止的理由：禁止并不降低风险（风险已由污染与审批收住），只会让「每天查一下我的 X 服务」这类正当 Routine 不可能。

### 8. 官方目录 MCP 与自加 MCP 的待遇

| | 官方目录（`source: catalog`，`implementation: mcp`，如 Notion） | 所有者自加（`source: owner`） |
|---|---|---|
| tool 清单与级别 | Sigla 叠加层逐个白名单、标级别，进代码评审 | 冻结快照 + 所有者叠加层，初值「发出」 |
| description | Sigla 覆写，可信 | server 原文，加载即污染（§5） |
| 输出信任级 | 叠加层可按字段声明 (a)(b)(c)（ADR-0292 §2） | 整段 (c)，不可改 |
| 自有写 `taintedAuto` | 叠加层可标 `additive` | 恒 `never` |
| 暴露 | 照 ADR-0221 §5 阈值 | 恒 `deferred` |
| 卡片 | 专用 card kind，可声明可编辑字段 | `mcp.write` / `mcp.result` 通用卡，不可编辑 |
| 认证 | 预注册 OAuth client | CIMD → DCR → 静态 key |
| 出网 | 代码里固定的 host | 注册时的 server origin + 授权服务器 origin |
| server 漂移 | 白名单内 tool 哈希变了即下线该 tool，告警给运营，不打扰所有者；Sigla 发版更新叠加层 | §4：所有者复核 diff |
| 资金类 | 目录不收 | 疑似者锁「发出」（§3） |

### 9. 断开

所有者删除 server 即断开连接（ADR-0289 §7）：销毁密封的 URL 与凭据，撤掉所有 bot 的授予；冻结快照与叠加层保留只读副本，供历史线程里的卡片显示 server origin 与 tool 名。

## Considered Options

- **让模型在聊天里提议添加 MCP server（确认卡）**：否决，见 §1。
- **只接 OAuth 与无认证（Claude 的做法）**：否决。大量个人与小厂 server 只给静态 key；不收会把所有者推向把 key 写进 URL，反而更难保护。只收一个 header，把 URL 也当凭据。
- **任意 header / cookie / query 传 key**：否决。表面越大越难脱敏，也越容易误把 key 落进日志。
- **改级别算清单变更，要重新冻结并重批**：否决。级别是所有者自己的策略，不是 server 的声明；改它不引入任何 server 新内容。审计已足够。
- **按 `tools/list_changed` 自动应用变更**：否决，rug pull 的标准路径（ADR-0288 §9）。
- **冻结后的 description 视为所有者已审、不算污染（ChatGPT 的口径）**：否决，见 §5。所有者没能力审出藏在描述里的注入；把它当可信等于给 tool poisoning 开了一条不经污染的通道直达资金写的闸内自动。
- **自加 MCP 也按 10% 阈值决定直出**：否决。直出即加载即污染，会让任何被授予了 MCP 的 bot 的每个 Run 都失去闸内自动。
- **下调为只读后完全自动，不看参数**：否决，见 §6。
- **拒收交易所 / 支付类 server**：否决，见 §3。识别不全，且锁「发出」已经杜绝自动动钱。
- **Routine 里禁用自加 MCP**：否决，见 §7。
- **允许非 443 端口**：否决。自托管 server 用反代上 443 成本很低；限端口收窄被当作探测工具的面。

## Consequences

- 清单：`source: owner` 的清单由「冻结快照 + 所有者叠加层」合成；注册表断言 `source: owner` 无资金写、自有写 `taintedAuto` 恒 `never`、`exposure` 恒 `deferred`、输出恒 (c)。
- 所有者 DO SQLite：`mcp_servers`（origin、slug、所有者备注、状态 `active | needs_review`、快照哈希、授权服务器 origin）、`mcp_tools`（原名、清洗名、description、schema、annotations、哈希、启用、级别、`money_locked`）；完整 URL 与 key 进 `connection_secrets`。
- `tool_search`：加载 `source: owner` 的 tool 时向 Run 写污染来源 `mcp`。
- 新闸：MCP 参数闸（纯函数），理由码 `tainted_mcp_args`。
- 新错误码 `mcp_tool_changed`；新推送 intent `mcp_server_changed`。
- KV `BOT_CONFIG` 新键：自加 server 上限 10、每 server 启用 tool 上限 40、资金类关键词与域名名单。
- 运营告警：官方目录 MCP 白名单 tool 漂移。
- 「连接」页（SIGLA-2371）要实现添加、复核、diff 复核三个界面。
