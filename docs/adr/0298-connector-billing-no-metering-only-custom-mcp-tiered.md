---
status: accepted
date: 2026-11-14
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0301-defer-cex-exchange-connectors-out-of-v1
codified_in: []
---

# 0298. connector 的计费与权益：调用不计量、目录不分档，只有自加 MCP 数量按档位下发

Date: 2026-11-14

## Status

成本表「交易所东京中继」行与 §2「交易所中继」条**部分 Superseded by [ADR-0301](./0301-defer-cex-exchange-connectors-out-of-v1.md)**：中继不建。其余不变。

Accepted（[connector 的计费与权益](https://linear.app/forsigner/issue/SIGLA-2376)，map [Connector：交易员个人 Agent 接入外部服务](https://linear.app/forsigner/issue/SIGLA-2360)。大佬授权 agent 按最佳实践代拍，不考虑存量负担）。尚未实现。

承接 [ADR-0236](./0236-billing-subscriptions-entitlements-and-revenue-ledger.md)（档位 / 权益键 / 执行方自己计数）、[ADR-0239](./0239-bot-hosted-model-and-model-allowance.md) 与 [ADR-0255](./0255-bot-computer-metering-into-platform-allowance.md)（平台额度 = 平台替所有者承担的可变成本，一个池子）、[ADR-0266](./0266-bot-desktop-node-free-no-metering-no-entitlement.md)（档位只决定平台替你付多少可变成本，不决定你能不能用自己的东西）。回答 [ADR-0293](./0293-owner-added-remote-mcp-boundary.md) §1 留下的「自加 MCP 上限是否分档」、[ADR-0291](./0291-connector-v1-catalog.md) §4 留下的「X 谁付费」。

## Context

要定的：connector 调用（含自加 MCP 调用、交易所中继出网、条件触发器的拉取）是否扣平台额度、按什么单位；自加 MCP 上限是否分档；哪些 connector 只给付费档；对 billing 的接口。

**connector 给平台带来的成本几乎都不是按调用变的：**

| 成本 | 形态 | 随调用量变吗 |
|---|---|---|
| connector 输出进上下文的 token | 托管模式下已按 ADR-0239 §3 逐次扣平台额度；BYOK 在用户自己的凭证上 | 变，但已计 |
| Worker / DO CPU、子请求 | 每次调用毫秒级 | 可忽略 |
| 交易所东京中继（ADR-0296） | 一台实例 + 3 个 EIP，固定月费 | 不变 |
| Gmail CASA 年审、Google 验证 | 每年固定 | 不变 |
| 条件触发器的拉取（ADR-0297） | 搭现有检查节拍、确定性、不调模型 | 可忽略 |
| v1 首发与带闸 connector 的第三方 API | Google / Notion / Telegram / Binance / Bybit 对用户免费，只有配额 | 不变（但有共享配额） |
| X（推迟项） | 按调用付费，读 $0.005、带链接帖 $0.20 | 变，且单价高 |

真正受调用量威胁的不是钱，是**整个 Sigla 共享的第三方配额**：Google 按项目算的日配额、Notion 按 integration 的速率、中继每个出口 IP 的 Binance 权重。BYOK 所有者的 Run 不受平台额度约束，调用量理论上无界，所以这一层必须单独兜住，而且与档位无关。

**竞品**：

- Claude：远端 MCP 自定义 connector 所有档位可用，Free 只能加 1 个；官方目录 connector 不按档位收费、不按调用计费（[support.claude.com 11175166](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)）。
- ChatGPT：目录里的 app 所有档位可用；自定义 MCP（developer mode）只给付费档 / 企业版（[help.openai.com 12584461](https://help.openai.com/en/articles/12584461-developer-mode-apps-and-full-mcp-client-support-in-chatgpt)）。
- Lindy / Manus：统一 credits 计费，按任务复杂度扣，不另收集成调用费。
- 没有一家按 connector 调用次数向用户单独计价；差异化都落在「自定义 MCP 能加几个」。

## Decision

### 1. connector 调用不扣平台额度，也不另设计量单位

- 官方 connector、自加 MCP、交易所中继出网、条件触发器的拉取，**调用本身都不扣[平台额度]**，也不进[配额]。平台额度的口径保持「托管模型调用 + 云电脑运行」两项（ADR-0255 §1、ADR-0266 §1），本 ADR 只为下面 §4 的计量 connector 开一条口子。
- connector 的成本已经经由两条路被约束：输出进上下文的 token 由托管模型计费扣掉；Run 的次数受 tool 预算（12 次）、Routine 数上限（权益 `bot.routines.max`）与 Routine 日内比例上限约束。再按调用计一次是双重计费，还会让用户在「要不要让 bot 查一下日历」上犹豫，伤的是个人 agent 的核心体验。
- 条件触发器的拉取（ADR-0297）和价格条件一样是确定性检查，不调模型、不计费；命中后发起的 Run 照常计费，照常占 Routine 日内比例。

### 2. 共享第三方配额由运维上限兜住，不按档位

- 每个所有者、每个 connector 一个**每 UTC 日调用上限**，所有档位相同，KV `BOT_CONFIG.connectors.dailyCallsPerOwner`（缺省 2000，可按 connector 覆盖）。超出回 tool 结果 `connector_daily_limit`，模型据此告诉用户，不让 Run 失败。条件触发器的拉取不计入（它的频率已被检查节拍封顶）。
- 交易所中继：每个所有者在每个权重池里至多占可用预算的一个比例（KV，缺省 5%），由中继按 key 标识记账，超出回 429 + `Retry-After`，与 ADR-0296 的按 IP 记账同处实现。
- 这两条是**公平使用的保护**，不是付费差异化：它们挡的是一个所有者把全体用户共享的配额吃光。不进 BILLING_DB、不做权益键。正常用户碰不到，触发即运营告警。
- 不叫「配额」：bot 的[配额]按档位下发，这里刻意不分档。

### 3. 目录里的 connector 所有档位都能用

- 不加 `bot.connectors.<id>` 一类 flag，v1 目录（ADR-0291）的首发与带闸 connector 在 `free` 档全部可用；带闸 connector 只受发布闸控制。
- 理由：connector 是「交易员的个人 agent」这一定位的核心能力（[ADR-0232](./0232-product-positioning-personal-trading-agent-chat-first.md)），也是用户留下来的理由；它们的边际成本≈0（§1 表）。档位决定平台替你付多少可变成本（ADR-0266 §2）——用 connector 越多，托管模型消耗越多，付费的动力自然来自平台额度，不必在能力上设卡。
- Gmail 的 CASA 年审、中继的固定月费属于产品固定成本，不按用户回收。
- 每个 connector 的紧急关停走运维开关（ADR-0291 的发布闸同一个 KV 键），不走权益。

### 4. 计量 connector：按次付费的第三方服务一律扣平台额度

v1 没有计量 connector；本条给 X 这类推迟项定规则，重开时不必再议。

- connector 清单可以声明 `metering: { unitPriceUsd }`（按动作区分的静态单价，宁高勿低，与 `MODEL_CATALOG` 静态价同理，全程 BigNumber）。不声明即不计量。
- 声明了的 connector：调用前查平台额度「可用 > 0」，不足即不执行、回 tool 结果 `connector_allowance_exhausted`；调用后按单价扣，允许透支一次调用。规则与云电脑相同（ADR-0255 §3），同一张「Usage 已用尽」卡，同样计入 Routine 日内比例。
- BYOK 所有者也扣平台额度（同云电脑）：计量 connector 的钱是平台付给第三方的，和模型接入方式无关。不做「自带 X 开发者 key」。
- 每个计量 connector 一个全局日花费熔断，机制同 ADR-0255 §8（KV 预算 + cron 聚合 + 现读 fail-closed），对外「暂时不可用」。
- 由此 ADR-0291 §4 中 X 的「谁付费没定」改为：扣平台额度；X 是否重开只剩「AI 回复须 X 批准」与产品需求两个条件。
- 不沿用网页检索那种「次数配额」口径：单价差 40 倍的动作（读 vs 带链接发帖）用次数计会失真；平台额度是一个池子，ADR-0255 已定不再开第二条进度条。

### 5. 自加 MCP server 数量是唯一的 connector 权益

- 新权益键 `bot.custom_mcp_servers.max`（limit，`enforced_by = 'bot'`）：`free` = 1，`pro` = 10，`max` = 10。取代 ADR-0293 §1 的 KV「每所有者 10 个 server」。
- 每个 server 启用 tool ≤ 40、每个 connector ≤ 5 个连接（ADR-0294）**不分档**，仍是 KV 运维上限：前者约束的是上下文与复核质量，后者约束的是 `connection` 枚举长度，与钱无关。多交易所账户是交易员的正常需求，不拿它卖钱。
- 为什么只分这一项：自加 MCP 是高阶能力，每个 server 每个 Run 都要做漂移比对（ADR-0293），又是外部可达 URL 经 Sigla 出口被调用的唯一入口——免费档收窄到 1 个，同时压低批量注册账号拿 Sigla 当代理的放大倍数。Free 给 1 个而不是 0 个（Claude 的做法，不学 ChatGPT 全拦）：让用户在免费档就能体验「接上自己的工具」，升级动机来自数量。
- **降档**：超出新上限的 server 不删，进入「超出档位」状态：配置、冻结清单、凭证全保留，tool 不可用，调用回 `connection_unavailable`（原因 `plan_limit`），「连接」页标出并让所有者选保留哪几个；所有者没选时按添加时间保留最早的。重新升档自动恢复，不需要重新复核。冻结清单与漂移比对照旧，恢复时如有漂移照 ADR-0293 走 diff 复核。
- 判档读 DO 的[权益快照]（Routine 没有会话时也能判），与托管路由、每日额度同源。

### 6. 对 billing 的接口

- BILLING_DB 迁移一条：`features` 加 `bot.custom_mcp_servers.max`，`plan_features` 种 `free` = 1 / `pro` = 10 / `max` = 10。
- 不加其他权益键、不加表、不上报用量：connector 调用次数只作 bot 侧运营指标，不进 BILLING_DB（ADR-0236 决策 14）。
- 计量 connector 扣的是现有平台额度，不需要 billing 改动。

## Considered Options

- **connector 调用按次扣平台额度（含免费的第三方）**：否决。边际成本≈0，token 已计；按次扣会让用户为「查一下」犹豫，且是双重计费。
- **为 connector 调用新开一种次数配额并按档位下发**：否决。挡的是共享第三方配额，与付费无关；分档后付费用户反而更可能吃光共享配额。
- **部分 connector（Gmail / 交易所）只给付费档**：否决。成本是固定的，不随免费用户增加；能力设卡削弱定位，升级动机已有平台额度承担。要按 connector 卖钱时写新 ADR。
- **自加 MCP 只给付费档（ChatGPT 做法）**：否决。免费档完全体验不到「接自己的工具」；放大攻击用数量 1 已能压住。
- **自加 MCP 不分档（同桌面节点）**：否决。桌面节点用的是用户自己的电脑；自加 MCP 每个 Run 都花 Sigla 出网与漂移比对、并开放任意外部 URL，适合用数量做唯一的分档点。
- **连接数 / 每 server tool 数也分档**：否决，见 §5。
- **计量 connector 允许 BYOK 第三方 key**：否决。X 开发者账号对个人用户门槛高，还要每家各一套凭证表单；统一扣平台额度更简单。
- **降档时删除超额 server**：否决。不可逆，用户重新升档还要重新加、重新复核。

## Consequences

- ADR-0293 §1 的「每所有者 10 个自加 server」由权益 `bot.custom_mcp_servers.max` 取代；「每 server 启用 tool ≤ 40」照旧在 KV。
- ADR-0291 §4 X 的推迟原因去掉「谁付费没定」。
- KV `BOT_CONFIG` 新键：`connectors.dailyCallsPerOwner`（含按 connector 覆盖）、中继的每所有者权重比例；计量 connector 的熔断预算等首个计量 connector 上线时再加。
- 新 tool 结果码：`connector_daily_limit`、`connector_allowance_exhausted`（后者 v1 无调用方）；`connection_unavailable` 新增原因 `plan_limit`。
- 「连接」页（ADR-0295）需要「超出档位」状态与「选保留哪几个」的交互；添加第 2 个自加 server 时，free 档显示升级引导。
- `contexts/bot/CONTEXT.md`「平台额度」「配额」两条注明 connector 调用不计入。

[平台额度]: ../../contexts/bot/CONTEXT.md
[配额]: ../../contexts/bot/CONTEXT.md
[权益快照]: ../../contexts/bot/CONTEXT.md
