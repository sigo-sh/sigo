---
status: accepted
date: 2026-11-13
supersedes: []
amends:
  - 0216-bot-tool-layers-and-venue-namespaces
  - 0221-bot-tool-packs-registry-and-deferred-loading
superseded_by: []
amended_by:
  - 0296-exchange-connector-egress-via-sigla-tokyo-relay
  - 0301-defer-cex-exchange-connectors-out-of-v1
codified_in: []
---

# 0288. Connector 以清单为内部契约，MCP 只是实现方式之一，全部在所有者 DO 内执行

Date: 2026-11-13

## Status

§8 末条「交易所类 connector 经东京出口中继出网」**部分 Superseded by [ADR-0301](./0301-defer-cex-exchange-connectors-out-of-v1.md)**：中继不建，出网只从 `ConnectorHttp` 直出。其余不变。

Accepted（[Connector 的协议与运行时形态](https://linear.app/forsigner/issue/SIGLA-2365)，map [Connector：交易员个人 Agent 接入外部服务](https://linear.app/forsigner/issue/SIGLA-2360)。大佬授权 agent 按最佳实践代拍，不考虑存量负担）。尚未实现。

**修订** [ADR-0216](./0216-bot-tool-layers-and-venue-namespaces.md) §1（四层里的 `venue` 层改为 `connector` 层，venue 是 connector 的一种）与 [ADR-0221](./0221-bot-tool-packs-registry-and-deferred-loading.md) §1 / §2（注册单位由 Tool 包改为 Connector 清单）、§4（「启用的 venue」泛化为按 bot 授予 connector，细则归 [影响级别与审批：对外写的档位与按 bot 授予](https://linear.app/forsigner/issue/SIGLA-2367)）。ADR-0217 / 0218 / 0219 / 0220 的其余条款不变。

依据：[竞品 connector 架构调研](https://github.com/berthlab/berth/blob/research/connector-competitors/docs/research/connector-competitors.md)（SIGLA-2362）、[CF 栈 MCP client 与 OAuth 调研](https://github.com/berthlab/berth/blob/research/connector-cf-auth/docs/research/connector-cf-auth.md)（SIGLA-2363）、[v1 候选 connector 接入事实](https://linear.app/forsigner/issue/SIGLA-2364)。

## Context

领域模型（SIGLA-2361）已定：connector 是类型，连接是实例，venue 是 connector 的一种，影响级别分只读 / 对外写 / 资金写。剩下的问题是运行时：要不要把所有 connector（含官方自建）都做成 MCP server、bot 只当 MCP client；tool 在哪执行；出网怎么管；现有 Tool 包与 venue 命名空间怎么收编。

竞品的做法是混合：Claude / ChatGPT 的目录与自加都走远端 MCP，但 Grok、Meta Muse 都有自维护的内置 connector；所有家都在 MCP annotation 之外由服务端给读写分级（OpenAI：「标了只读也可能写」），ChatGPT 对自加 MCP 冻结 tool 清单、变更按 diff 重批。凭据不进 agent 是主流（Grok Bot 后端代调、Muse 边界换凭据）。

## Decision

1. **内部契约是 Sigla 的 Connector 清单，不是 MCP。** 模型看到的每个 tool 都来自一份 Sigla 侧清单：名字、description、入参 schema、影响级别、事实表（ADR-0221 §3）都由 Sigla 定。MCP 只是 connector 的一种**实现方式**：
   - `native`：`contexts/bot` 内的防腐层直接调厂商 API。官方目录默认用它。
   - `mcp`：经远端 MCP server 调用。用于所有者自加的 MCP，以及厂商官方维护、OAuth 合规、tool 面稳定的官方目录项（逐个在 [v1 connector 目录](https://linear.app/forsigner/issue/SIGLA-2370) 定）。官方目录走 MCP 时清单带 Sigla 叠加层：tool 白名单、影响级别、description 覆写、冻结的 schema 哈希。
2. **注册单位由 Tool 包改为 Connector 清单**：`{ id, kind: venue | service | mcp, source: catalog | owner, implementation: native | mcp, auth: none | oauth2 | api_key | delegation, egress: host[], tools, cardKinds, policyDimensions? }`。层改为 `core | account | connector | execution`。核心层、账户层是内置能力，执行端（云电脑 / 桌面节点）是执行端，都不是 connector，保持各自的内置包。
3. **HL 收编**：HL = 官方目录 connector `hl`（`kind: venue`、`native`、`auth: delegation`，ADR-0217），tool 名与写管线不变。资金写（`effect: venue_write`）只能出现在 `kind: venue` 的清单里，装配期断言；`mcp` 实现与 `source: owner` 的清单不得含资金写。`ToolEffect` 新增 `external_write`（对外写），其审批语义归 SIGLA-2367。
4. **命名**：`<connectorId>__<verb>_<noun>`，与 venue 前缀同一规则（`hl__*` 不变）。自加 MCP 为 `mcp_<slug>__<tool>`：`slug` 由所有者起，`[a-z0-9]{1,16}`，不得与目录 id、`computer`、`desktop`、`sigla`、核心 tool 名冲突；server 给的 tool 名清洗成 `[a-z0-9_]`，全名超 64 字符截断加短哈希，冻结清单时撞名即拒。
5. **多连接不复制 tool**：要访问所有者账户的 tool，入参由装配层注入 `connection`（所有者起的连接别名的枚举）。该 connector 只有一个连接时不注入、自动选；两个及以上时必填、无默认。公开数据 tool 不注入。
6. **执行位置：全部 connector tool 在所有者的 `BotOwner` DO 内执行**，native 防腐层与 MCP client 同处。不建独立 connector Worker，不进云电脑或桌面节点。理由：连接、凭据、审批、执行账本、Run 都在所有者 DO；独立 Worker 只会多一跳并要求跨服务传凭据。外部调用是 I/O 密集，DO 内并发足够。
7. **凭据不进 tool 代码**：tool 执行拿到的是每个连接一个已认证的 `ConnectorHttp` 句柄，凭据只在这一层注入与刷新；tool 结果和错误文本里的认证头一律脱敏。云电脑与桌面节点永不持有连接凭据（延续 ADR-0217、ADR-0256）：要把 connector 数据放进电脑，只能由模型调 connector tool 后再写文件。凭据怎么存、怎么加密、谁刷新归 [连接的认证与凭据保管](https://linear.app/forsigner/issue/SIGLA-2366)。
   > 补充（[ADR-0300](./0300-execution-targets-and-connectors-readonly-proxy-no-local-mcp.md) §2–§4）：云电脑脚本另可经连接代理只读调用本 bot 已授予的 connector tool（凭据仍只在 DO）；桌面节点不开代理；不可训练内容不进云电脑。
8. **出网边界在 `ConnectorHttp` 一处**：
   - 只放行清单 `egress` 声明的 https host（native = 厂商 API 域；mcp = 注册时的 server origin 加其 OAuth 授权服务器）。
   - 一律拒：IP 字面量、`localhost`、`.local` / `.internal`、私网 / 链路本地 / 云 metadata 地址、Sigla 自家域、各 venue 写端点。
   - 重定向逐跳重校验，跨 host 重定向拒绝，不带凭据跟随。
   - 超时缺省 30 s、上限 60 s；原始响应体上限 5 MB，进模型前再按 ADR-0219 截断。
   - 按（所有者, connector）令牌桶限速，数值进 KV `BOT_CONFIG`。
   - 交易所类 connector 经 Sigla 自有东京出口中继出网（固定 IP、中继侧 path 白名单与按 IP 限速），见 [ADR-0296](./0296-exchange-connector-egress-via-sigla-tokyo-relay.md)。
9. **MCP 只用 tools 能力的子集**：transport 只接 Streamable HTTP（HTTP+SSE 规范已弃用，不接）；不接 resources、prompts、sampling、elicitation、MCP Apps UI。`tools/list_changed` 不自动生效：tool 清单在所有者批准时冻结（name + description + inputSchema 哈希），所有者手动刷新时按 diff 重批（细则归 [所有者自加远端 MCP 的边界](https://linear.app/forsigner/issue/SIGLA-2369)）。annotation 只作初值。MCP 结果一律按 ADR-0220 (c) 级包裹并污染 Run；取 `structuredContent` 优先，其次 text，image / audio / resource 内容 v1 丢弃并在结果里注明。
10. **MCP client 用 `@modelcontextprotocol/sdk` 的 `Client` + `StreamableHTTPClientTransport`，自写薄适配器与持久化**，不 `.use()` agents SDK 的 `MCPClientManager`。连接、冻结清单、token 都存在 `BotOwner` SQLite 的自有 schema。按 Run 懒连接：Run 内首次调用某 server 的 tool 才 `initialize`，Run 内复用，Run 结束关闭；MCP session id 不跨 Run 持久化。理由：`MCPClientManager` 的四个核心行为——DO 醒来全量重连并 discovery、token 明文、只在 401 后被动刷新、默认 DCR——我们要么要改、要么不要；对 Routine 与 alarm 频繁唤醒的 DO，醒来全量重连是纯成本；冻结清单与实时 discovery 也冲突。
11. **读模型与卡片**：native connector 出参沿用 ADR-0219 外壳，`venue` 字段泛化为 `connector`，并带 `connection`（别名）；字段信任级别照 ADR-0220。card kind 为 `<connectorId>.<名>`。MCP 结果统一渲染为 `mcp.result` 通用卡，不渲染第三方 iframe。公共错误码 `venue_rate_limited` / `venue_unavailable` 改名为 `connector_rate_limited` / `connector_unavailable`，新增 `connection_unavailable`（连接过期 / 被撤销 / 待授权，附跳「连接」页的卡）。
12. **代码落点**：清单与契约在 `contexts/bot/src/domain/connectors/<id>/`（取代 `domain/tools/<pack>/`），native 防腐层在 `contexts/bot/src/infrastructure/connectors/<id>/`，编排与 MCP 适配器在 `contexts/bot/src/application/connectors/`。venue connector 仍只经各 venue context 的 `/server` 门读与签。不新开 `contexts/connectors`：外部 SaaS 没有 Sigla 的领域不变量，只是 bot 的防腐层；某个 connector 长出不变量（例如交易所接资金写）时再升为独立 context，同 venue。

## Considered Options

- **全部 connector 统一为 MCP，官方的也自建 MCP server，bot 只当 MCP client**：否决。annotation 不可信，Sigla 无论如何要在服务端维护影响级别与 description 叠加层，统一 MCP 省不掉这层；官方 connector 还得为自己再写一遍 server，多一跳；MCP 结果是文本 / 结构化块，丢掉 ADR-0219 外壳与 ADR-0220 字段级信任；description 是 bot 的 prompt 工程（ADR-0221 §2），不该交给 server。
- **独立 connector Worker（或 Muse 式凭据边界代理）执行**：否决，见 §6。凭据和调用都在同一所有者 DO 里，代理换凭据要解决的「agent 进程能读到 token」问题由 §7 的句柄解决。
- **直接 `.use()` `MCPClientManager`**：否决，见 §10。
- **第三方聚合平台（Composio 等）作为运行时，tool 经它的 MCP 调**：不在本票定；是否用托管授权归 SIGLA-2366，即使用了也只作凭据来源，tool 清单与出网仍按本 ADR。
- **新开 `contexts/connectors`**：否决，见 §12。

## Consequences

- 改名范围：`ToolPack` → Connector 清单、`ToolLayer` 的 `venue` → `connector`、两个公共错误码、`domain/tools/hl` 等目录迁到 `domain/connectors/`。无存量用户，不留别名。
- 云电脑 / 桌面节点能否以代理句柄调 connector、桌面本地 stdio MCP 留在 map 的「Not yet specified」。
- 大量连接下的 tool 暴露与上下文预算另开票。
