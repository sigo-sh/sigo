---
status: accepted
date: 2026-11-13
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0320-trade-execution-environment-own-context-and-worker
codified_in: []
---

# 0285. 策略部署来源的写：经 Bot 写管线、按部署幂等、部署覆盖层与只减仓豁免

Date: 2026-11-13

## Status

Accepted（2026-11-13，SIGLA-2039 对齐结论由大佬拍板全部通过；SIGLA-2041 落地入口与幂等，SIGLA-2042 落地闸的规则）。0xzio 事后 review，可改方案，改了回写本文与 spec §12。

**§1 部分 Superseded by [ADR-0320](./0320-trade-execution-environment-own-context-and-worker.md)**（§1 入口：`StrategyWriteRpc` 删除，strategy 改走 `apps/execution`，且只放行名册内的部署；§2–§8 语义不变，随代码搬进 execution）。

扩展 [ADR-0218](./0218-bot-write-action-pipeline.md)（写管线单入口六段）：新增第三种写意图来源 `strategy_deployment`，管线骨架不变，闸多一层、少几条。以 [ADR-0231](./0231-strategy-tools-adapt-to-existing-bot-tool-framework.md)（strategy 适配 Bot 框架）、[ADR-0224](./0224-trading-strategy-independent-of-bot-routine-boundary.md)（策略脚本运行时不调用模型）、[ADR-0217](./0217-bot-venue-delegation-custody-model.md)（委托授权）为前提。细则与契约见 [`docs/strategy/spec.md`](../strategy/spec.md) §11 / §12、[`docs/strategy/m2-bot-seam.md`](../strategy/m2-bot-seam.md)。

## Context

策略脚本 M2 的实盘部署要在所有者的 HL 主账户上真实下单（spec §11.1）。自建一套签名与风控等于再造一个写管线；Bot 已经有委托 key、风控闸、执行账本、审计和（venue, 网络）串行车道，同一个账户的写也只该有一条车道、一份用量（nonce 单调、地址额度共用）。

但写管线是按「模型在环的 bot」设计的，策略单碰上它有几处不成立（2026-11-06 对着 `writePolicyGate.ts` 核对）：

- 没有 Run、没有模型：闸要求模型来源是预设服务商、上下文未污染，拿不到就转人审——策略单恒被拒。
- 不会有人确认：闸给「需要审批」时 bot 建确认卡等人，策略单按收盘批量下，等不了。
- 额度挡平仓：每分钟 action 硬上限 10、当日名义上限对所有写生效。收盘那一分钟几个部署一起开仓 + 挂止损止盈 + 追踪止损就超；亏损后平仓的名义也超「权益 × 杠杆」。被挡的可能正是平仓。
- 重发：strategy 与 Bot 各自发版，RPC 会断。同一笔不能因为重发下两次，Bot 那边要认得出「这是同一笔」。

## Decision

### 1. 来源与入口

- 写意图来源新增 `strategy_deployment`（`WriteIntentSource`）。没有 bot、没有 Run：审批与执行账本的 `bot_id` 为空、改记部署 id（DO 迁移 v46，`approvals.source_deployment_id` / `venue_executions.deployment_id`，二者与 `bot_id` 至少有一个）；审计 `intent_created` 记来源、部署 id 与幂等键。
- 入口是 `apps/bot` 的命名 RPC 入口 `StrategyWriteRpc`（`readiness` / `submit`），`apps/strategy` 经 `BOT` service binding 调，按所有者（users 的 user_id）转进 BotOwner DO。契约就是 strategy 的写端口 `LiveTradingGateway`，住 `@sigla/strategy/server`：Bot 依赖 strategy，strategy 不知道 Bot。入口按严格 schema 校验请求，认不出回 `denied: invalid_request`，不抛。
- 下单、仓位级止盈止损、追踪止损、撤单、调杠杆复用 bot 写 tool 的管线（同一份报价 / 回执 / 回读），各管线多一个策略入口；与 bot 的写共用同一条签名车道。

### 2. 幂等：按（部署, 幂等键），cloid 两边共用一份派生

- 幂等键 = strategy 给的 `命名空间:K 线:序号`（`liveWriteKeyOf`），记在审批的 `source_tool_call_id`；唯一索引 `approvals_strategy_write (source_deployment_id, source_tool_call_id)`：同一笔至多一张审批。重发时按它找到那张审批收口、原样回结果，**永不重发**（卡在执行中被驱逐的按 cloid 回读）。
- HL cloid = `liveCloidOf(部署, 幂等键, 腿)`（SHA-256 截 16 字节、最高位置 1，种子前缀 `sigla-strategy:`，与 bot 的 `hlCloidOf` 不相撞），strategy 与 Bot 共用这一份：RPC 断了 strategy 自己算得出 cloid 去 `orderStatus` 查单。规则一改，重启前后同一笔就对不上，测试冻结了样例。
- 不用 `docs/data/CONVENTIONS.md` 约定 9 的随机 ULID `operation_id`：cloid 必须两边都派生得出（已登记为约定例外）。

### 3. 闸：模型在环的检查不适用，「要审批」即拒

- 跳过 `tainted_context`、`custom_endpoint` 与 Routine 四条件（策略脚本运行时不调用模型，ADR-0224）。
- 闸给「需要审批」（每笔确认档、超单笔 / 当日名义、强平距离过近……）一律按拒回给 strategy 并带原因，不建审批卡；放行即以 `policy` 当场执行。批准执行前现价重报再过一遍闸，不是放行就不发。

### 4. 部署覆盖层：只会多拒

所有者那层闸照常跑，策略来源另过一层本部署的约束（spec §11.2），所以只能比所有者更严：

| 拒因 | 规则 | 查哪些写 |
|---|---|---|
| `deployment_coin_mismatch` | 写的币不是本部署的币（不分大小写） | 全部（撤单查每个目标） |
| `deployment_order_notional` | 名义 > `override.maxOrderNotionalUsd`（= 部署权益 × 杠杆，strategy 算） | 开仓 |
| `deployment_leverage` | 该币此刻杠杆 / 调杠杆的目标杠杆 > 运行配置的杠杆，或读不到 | 开仓、调杠杆 |
| `deployment_margin_mode` | 不是逐仓（spec §11.2 实盘一律逐仓），或读不到 | 开仓、调杠杆 |

这一层用来兜住引擎 bug，读不到（杠杆、保证金模式）或名义不合法都按越界拒。覆盖层随意图存进审批，批准执行前重报再查；价格动了让开仓越过部署上限就不发（回 `price_moved`，具体的覆盖层拒因只记在审计里）。

### 5. 策略来源的只减仓写免额度

只减仓的写 = reduce-only 下单、撤单、仓位级止盈止损、追踪止损（协议上都只减仓）。来源是策略部署时：

- 不受每日 action 预算、每分钟 action 上限、单笔 / 当日名义上限约束，**也不计入用量**（降风险的写不该被额度挡住，也不该挤掉开仓的额度）；
- 不受每笔确认档约束：所有者切回每笔确认后，策略的开仓被拒、部署很快因连拒暂停，但平仓、撤单、离场单照常——比 kill switch 弱的档位不该比它拦得更多；
- reduce-only 下单不受市场白名单约束（同 `hl__close_position`：白名单改了也得平得掉；实现时补的，0xzio review 时一并看）。

strategy 侧的另一半（spec §12 第 10 条：同一收盘按所有者排队，每分钟提交的开仓类 action 不超过剩余额度，超出顺延到下一分钟并推送）
不在 Bot，由 SIGLA-2342 落地（spec §11.2「开仓按所有者排队」）：Bot 仍只因每分钟额度拒（Bot 自己的写占了额度）时，strategy 也按顺延
处理，用同一个幂等键重发，不计连拒。

仍受：禁用动作、价格保护、批准时漂移。bot 自己的 Run / Routine 一条都不变。开仓与调杠杆照常受全部额度。

**kill switch**（SIGLA-2051，spec §12 第 5 条）：拉下后仍放行上面这些只减仓写，**只限策略来源**——所有者拉闸是让 AI 停手，Bot 自己的
Run / Routine 照旧全拦；策略部署在拉闸时就要暂停、撤掉未成交的开仓单，挡住撤单反而留下没人管的开仓单。拉闸那一刻 Bot 经 `StrategyRpc`
的 `killSwitchEngaged` 通知 strategy，strategy 先问 `readiness` 确认确实拉着，再暂停该所有者全部运行中的实盘部署（暂停原因 `kill_switch`，
推送说明）；通知没到的，分钟对账 / 收盘推进问 `readiness` 时一样会暂停。拉着的时候实盘部署不能恢复（409 `KILL_SWITCH`），解除后不自动
恢复。

### 6. 调杠杆

`updateLeverage` 允许策略来源，只调本部署币的**逐仓**杠杆（覆盖层查币与上限）；与现设置相同也照发（开实盘前先调一次，HL 回 ok、无副作用），回 `applied`。bot 的 `hl__set_leverage` tool 仍只给 user 来源。

### 7. 用量合并

策略单与 bot 的写进同一个执行账本、按网络算同一份当日用量：策略的开仓吃掉的单笔 / 当日名义与 action，bot 下一笔照算，反之亦然。当日亏损按账户算，本来就是合并的。

### 8. 委托与回执

- `readiness` 报委托网络、主账户、委托状态（`active` / `rotating` / `inactive`）与到期时刻、所有者的交易策略。strategy 调它时顺带报运行中 +
  暂停中的实盘部署数（`{ liveDeployments }`，SIGLA-2152），Bot 存最新一次，委托 7 天续期提醒注明「N 个实盘部署依赖它」（26 小时内报过、
  大于 0 才带；Bot 不反查 strategy）。续签在途（`rotating`）时 HL 按名字顶替 agent，Bot 不用旧 key 签，这时的写回 `denied: delegation_rotating`，strategy 不计连拒、不暂停部署。
- 回执口径：HL 拒了回 `rejected`（原因给 Bot 的分类码）；发出去了却查不清（回读不出、执行被打断、按 cloid 回读才查到的成交没有均价、离场单只挂上一部分）回 `unknown`，strategy 立即暂停部署；没发出去的（闸拒、覆盖层拒、委托不在、意图不成立、审批没放行就过期）回 `denied`。
- 发往 `/exchange` 的请求（写管线与 approveAgent）计入 `hl_request`，权重按官方 `1 + floor(batch_length / 40)`。

## Consequences

- strategy 不持有任何 key、不自建风控：所有者在 Bot 里设的额度、档位、kill switch 对策略单同样生效，用量与 bot 合并。
- 只减仓写的豁免意味着策略可以在一分钟里发出超过 10 个 action（全是平仓 / 撤单 / 离场单），HL 地址额度与同出口 IP 的余量由开仓类仍受限兜住；`hl_request` 红线照常告警。
- 覆盖层的单笔名义上限由 strategy 算好带来，Bot 不知道部署权益；strategy 算错只会让它更松到所有者那层为止。
- 续签在途的几分钟里策略单发不出去，靠下一根重试；日线策略可能晚一天开仓。
- 撤单整体算只减仓：部署只撤自己记下的单、覆盖层限本部署的币，但同一个币上所有者手动挂的止损理论上也能被撤（strategy 侧的 bug
  会越权），请 0xzio review 时一并看要不要再收窄（比如只认本部署的 cloid / oid）。
- 新写 tool 要支持策略来源，就加一个策略入口和 `strategyFacts`（覆盖层要看的币 / 是否只减仓 / 名义 / 杠杆）；不加的写不会被策略调到。
