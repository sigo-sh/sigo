---
status: accepted
date: 2026-11-14
supersedes:
  - 0296-exchange-connector-egress-via-sigla-tokyo-relay
amends:
  - 0288-connector-manifest-native-or-mcp-runtime-in-owner-do
  - 0289-connection-auth-self-built-sealed-in-owner-do
  - 0291-connector-v1-catalog
  - 0295-connections-page-owner-hub-and-per-shell-auth-handoff
  - 0297-connector-conditions-pulled-in-check-tick
  - 0298-connector-billing-no-metering-only-custom-mcp-tiered
superseded_by: []
amended_by: []
codified_in: []
---

# 0301. 中心化交易所 connector 推迟出 v1：Binance / Bybit 不进 v1，东京出口中继不建

Date: 2026-11-14

## Status

Accepted（大佬拍板，2026-11-14；map [Connector：交易员个人 Agent 接入外部服务](https://linear.app/forsigner/issue/SIGLA-2360)）。

**完全取代** [ADR-0296](./0296-exchange-connector-egress-via-sigla-tokyo-relay.md)（交易所出口中继）。**部分取代** [ADR-0291](./0291-connector-v1-catalog.md) §1 / §3.7 / §6（`binance`、`bybit` 从「v1 带发布闸」移到「推迟」），并撤销 ADR-0296 对 [ADR-0288](./0288-connector-manifest-native-or-mcp-runtime-in-owner-do.md) §8 与 [ADR-0289](./0289-connection-auth-self-built-sealed-in-owner-do.md) §2 的修订；[ADR-0295](./0295-connections-page-owner-hub-and-per-shell-auth-handoff.md)、[ADR-0297](./0297-connector-conditions-pulled-in-check-tick.md)、[ADR-0298](./0298-connector-billing-no-metering-only-custom-mcp-tiered.md) 中涉及交易所 connector 与中继的条目随之失效。

## Context

ADR-0291 把 `binance`、`bybit` 只读 connector 放进 v1，发布闸是「固定、非美国的出口 IP」。ADR-0296 为此定了方案：在 AWS 东京自建 3 实例出口中继，3 个 EIP 对用户公布且不换不减，DO → 中继走 Cloudflare Tunnel + Access 服务令牌，中继按 IP 记 Binance 权重。

这条方案的代价全部落在 v1 之外的维度上：

- 仓库多一个非 Workers 的可部署单元，外加一套 AWS 账户、补丁、告警与 SSM 运维。
- 3 个出口 IP 一旦公布就是对每个用户的长期承诺，释放 EIP 不可逆。
- 中继能看到 API key 标识、单次签名与响应，凭据边界从「只在 DO」扩到一台自有主机。
- 上线前还有 5 项未证实的事实要实测（ADR-0296 §7），包括交易所条款是否允许第三方 SaaS 代持只读 key。

相对地，v1 的核心是让个人 agent 接上日程、笔记、邮件与消息；交易所只读仓位是「跨交易所合并看风险」这一个用例。用这些固定成本和长期承诺换一个用例，在 v1 不划算。

## Decision

### 1. `binance`、`bybit` 移到推迟档

- ADR-0291 §1 的目录改为：首发 `hl`、`google_calendar`、`google_drive`、`notion`、`telegram`；v1 带发布闸只剩 `gmail`；推迟档加入 `binance`、`bybit`（与已在推迟档的 `okx` 一起，统称中心化交易所 connector）。
- §3.7 的 tool 范围、key 规则保留为重开时的起点，不实现。§6 实现顺序删去第 7 步。
- 推迟期间，所有者可以经自加远端 MCP（ADR-0293）自行接入交易所，受该 ADR 的边界约束；Sigla 不为此提供固定出口。

### 2. 不建交易所出口中继

- ADR-0296 全文作废：不开 AWS 账户、不建 Tunnel 与 Access 服务令牌、不分配 EIP、不新增 `apps/egress-relay`。
- ADR-0288 §8 的出网边界回到「只在 `ConnectorHttp` 一处、从 Workers 直接出网」，没有经中继的出口。
- ADR-0289 §2「明文生命周期」回到原文：凭据明文与签名只出现在 DO 内那一次请求里，没有自有中间主机。
- ADR-0289 §8「交易所 key：不让所有者经手私钥」不改，作为重开时的规则保留。

### 3. 连带失效的条目

- ADR-0295 §7「交易所只读 key」那一条连接表单不实现。
- ADR-0297 §7 表中「Binance / Bybit 仓位、成交」一行的再议条件改为本 ADR §4 的重开。Gmail 的「收到邮件」条件不受影响：交易所发来的预警邮件照样可以触发 Routine。
- ADR-0298 中「交易所东京中继」成本行与 §2「交易所中继：每个所有者在每个权重池里至多占可用预算的一个比例」作废。

### 4. 重开条件

满足任一条，重新评估中心化交易所 connector，届时另写 ADR：

- Cloudflare 为 Workers / DO 出站提供固定、可选地区的专用出口 IP，并写进文档。
- [workerd #6903](https://github.com/cloudflare/workerd/issues/6903) 修好，生产可经 CONNECT + `startTls` 做端到端 TLS（中继只见密文），自建出口的凭据边界代价消失。
- 出现足够的用户需求，证明「跨交易所合并看风险」值得一套自有出口基础设施的固定成本。

[调研：交易所 connector 的固定非美国出口 IP](https://linear.app/forsigner/issue/SIGLA-2374) 的结论（出口国排除名单、Cloudflare 无自助方案、托管代理的 IP 共享问题、竞品都是共用一组公布 IP）仍有效，重开时直接引用，不重调。

## Considered Options

- **按 ADR-0296 实施**：否决（v1）。理由见 Context：固定运维成本、不可逆的 IP 承诺与扩大的凭据边界，只换来一个用例。
- **用一台已有的个人日本服务器顶中继**：否决。出口 IP 是对用户的长期承诺，必须归公司账户；单机没有可用区冗余；单一用途主机的凭据边界无法保证。
- **先用 Workers 共享出口上线**：仍否决（同 ADR-0291）。418 封禁连累全体用户，Bybit key 90 天过期。
- **永久不做中心化交易所 connector**：否决。「跨交易所合并看风险」对交易员是真实需求，只是不值得在 v1 付出这套成本；保留重开条件。

## Consequences

- v1 不再有非 Workers 的可部署单元，也不需要 AWS 账户。
- 「连接」页、计费、条件触发器的实现都不必处理交易所分支；ADR-0289 §8 的 Ed25519 自生成 key 机制留待重开。
- 对外文案不承诺交易所接入；「我在 Binance 还有仓位，合起来看风险」在 v1 只能经自加 MCP 由所有者自行解决。
