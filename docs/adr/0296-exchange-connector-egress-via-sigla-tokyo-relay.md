---
status: superseded
date: 2026-11-14
supersedes: []
amends:
  - 0288-connector-manifest-native-or-mcp-runtime-in-owner-do
superseded_by:
  - 0301-defer-cex-exchange-connectors-out-of-v1
amended_by: []
codified_in: []
---

# 0296. 交易所 connector 经 Sigla 自有东京出口中继出网：3 个固定 IP、DO 内签名、中继管按 IP 限速

Date: 2026-11-14

## Status

🔴 **Superseded by [ADR-0301](./0301-defer-cex-exchange-connectors-out-of-v1.md)**（2026-11-14）：中心化交易所 connector 推迟出 v1，本 ADR 的东京出口中继不建。调研结论保留，作重开时的依据。

Accepted（[调研：交易所 connector 的固定非美国出口 IP](https://linear.app/forsigner/issue/SIGLA-2374)，map [Connector：交易员个人 Agent 接入外部服务](https://linear.app/forsigner/issue/SIGLA-2360)。大佬授权 agent 按最佳实践代拍，不考虑存量负担）。尚未实现。

满足 [ADR-0291](./0291-connector-v1-catalog.md) §3.7 `binance` / `bybit` 的发布闸（方案层面；上线前实测清单见 §7）。**修订** [ADR-0288](./0288-connector-manifest-native-or-mcp-runtime-in-owner-do.md) §8（出网边界加一条「经中继」的出口）与 [ADR-0289](./0289-connection-auth-self-built-sealed-in-owner-do.md) §2「明文生命周期」（交易所请求的 API key 标识与响应经过 Sigla 自有中继）。

依据：[交易所固定出口调研](https://github.com/berthlab/berth/blob/develop/docs/research/exchange-fixed-egress.md)（SIGLA-2374，含本地 CONNECT + startTls spike）。

## Context

ADR-0291 把 Binance、Bybit 只读 connector 的上线条件定为「固定、非美国的出口 IP」，理由：Binance 按 IP 限速，超限 429 后继续请求即 418 封 IP（2 分钟递增到 3 天），共享出口会被别的租户连累；两家都拦美国 IP；Bybit 不绑 IP 的 key 90 天过期。

调研查清的约束：

- **Cloudflare 没有自助方案**。DO `locationHint` / jurisdiction 只约束 DO 运行与存储的位置，出站 IP 仍是共享池。Gateway 专用出口 IP 要 Zero Trust Enterprise 加购，且文档没写 Worker / DO 的流量会走它。
- **端到端 TLS 经代理今天线上不可用**。Workers `fetch()` 不支持 HTTP proxy；`connect()` + HTTP CONNECT + `startTls({ expectedServerHostname })` 本地 `wrangler dev` 能通（spike 实测，代理只见密文），但生产边缘不发 SNI（[workerd #6903](https://github.com/cloudflare/workerd/issues/6903)，open），workerd 还合入了在生产传这个选项就抛错的 autogate。
- **托管静态 IP 代理（QuotaGuard 等）便宜档是多客户共用 IP**，Binance 限速隔离不了；独占档 $219/月起。
- **出口国**：Bybit 排除名单含新加坡、香港、法国、加拿大、澳大利亚、美国、中国大陆；Binance 禁止名单含美国、加拿大、荷兰与制裁地区。两份都不含日本。Bybit 撮合在 AWS 东京，Binance 很可能也在。
- **竞品**（Kubera、Gainium、Cryptohopper 等）一律是全体用户共用一组公布的固定 IP，没有每用户一个 IP 的做法；不支持白名单的（Koinly）让用户每 30–90 天重建 key。

## Decision

### 1. 自建出口中继，放 AWS 东京

- 新的可部署单元 **交易所出口中继**（exchange egress relay），跑在 AWS `ap-northeast-1`，**3 个实例跨 AZ 主主，每个绑一个 Elastic IP**。基础设施即代码，与 Workers 一样按 testnet / mainnet 两个环境各一套。
- **对用户公布的就是这 3 个 IP**，首发即全量公布，之后**不换不减**（换 IP 要每个用户重改交易所白名单）。扩容优先纵向；必须加 IP 时走「先公布、等用户补白名单、再启用」，新 IP 不承载未补白名单的连接。释放 EIP 属于不可逆动作。
- 只服务交易所类 connector（v1：`binance`、`bybit`；以后的交易所 venue 也走这里）。其余 connector 照旧从 Workers 直接出网。
- 不给 `BotOwner` DO 加 `locationHint`：hint 对整个 DO 生效，为一类只读 connector 挪所有者 DO 不划算；多出的 DO → 东京 RTT（欧美所有者约 100–250 ms）对只读查询可接受。

### 2. 签名留在 DO，中继只转发已签好的请求

- `ConnectorHttp` 照旧在 DO 内解封凭据、签名（Binance Ed25519、Bybit RSA，二者都由 DO 生成密钥对、所有者只登记公钥，延续 ADR-0289 §7；Bybit 不接 HMAC key），把 method / path / query / 已签 header 交给中继。**长期 secret 从不离开 DO。**
- 中继用自己的 TLS 连交易所，原样回传状态码、header 与 body。
- 由此修订 ADR-0289 §2「明文生命周期」：对交易所 connector，**API key 标识、单次签名（带 timestamp / `recvWindow`，过期即失效）和响应数据会经过中继**。接受这一层的理由：key 已被验活拒收交易与提现权限，签名短时且只能重放只读请求；中继是 Sigla 自有、无状态的单一用途主机，不是第三方。中继按下列规则当作凭据边界的一部分对待：
  - 不落盘，不记录 header 与 body；访问日志只记（时间、上游 host、path 模板、状态码、耗时、所用出口 IP、权重），不记 query。
  - 不持有任何用户凭据，也不持有 Sigla 的 KEK / DEK。
  - 主机最小化：只开 cloudflared 出站，不开公网入站端口；SSH 关闭，运维走 SSM。
- `recvWindow` 统一设 5000 ms。

### 3. DO → 中继：Cloudflare Tunnel + Access 服务令牌

- 中继上跑 `cloudflared`，以 Tunnel 发布一个内部主机名，前面挂 Cloudflare Access，只放行 `apps/bot` 的服务令牌（存 Workers secret）。这是文档明确支持的 Worker → Tunnel 路径，不依赖 DO 能否用 Workers VPC binding（未证实）。
- 以后确认 DO 可用 Workers VPC binding 时可换过去，属实现细节，不改本 ADR。

### 4. 中继只做白名单转发

- 上游只允许 `api.binance.com`、`fapi.binance.com`、`dapi.binance.com`、`api.bybit.com`，只允许清单里只读 tool 用到的 **GET path 白名单**（逐条列，不用前缀通配）；其余一律 403。这是 ADR-0288 §8「各 venue 写端点一律拒」在中继侧的第二道闸：即使 DO 侧被绕过，中继也发不出写请求。
- 不跟随重定向。上游超时 15 s。

### 5. 按 IP 限速归中继

- 中继是每个出口 IP 对 Binance 权重的**唯一记账方**：读响应头 `X-MBX-USED-WEIGHT-1M`（现货池、合约池分开）维护每个 IP 的已用权重，每次请求挑余量最大的 IP 发出，**只用上限的 50%**（现货 3000 / 分钟、U 本位 2400 的一半）。预算不够或上游 429 时**不发**，直接回 429 + `Retry-After`，绝不让任何一个 IP 走到 418。
- 实例之间按 IP 分工：每个实例只用自己绑的 EIP 出网，权重计数在本实例内存里即可，不需要共享状态。DO 侧把请求均匀发到 Tunnel 后的实例，由 cloudflared 负载均衡。
- Bybit（每 IP 5 秒 600 次、每 UID 50 次/秒）同样按 IP 记账，403 封禁信号同样不重试。
- 中继的 429 在 DO 侧映射成 `connector_rate_limited`（ADR-0288 §11）。DO 侧原有的（所有者, connector）令牌桶照旧在前面挡单个所有者。
- 防止单个用户吃光共享预算：成交历史（`myTrades` 按 symbol 计权重）必须在 DO 内缓存并增量拉取，tool 不暴露「全量拉历史」。

### 6. 用户侧

- 添加 Binance / Bybit 连接时，「连接」页（ADR-0295）的引导写明：创建只读 key、**把这 3 个 IP 加进白名单**。保存时验活：未绑 IP、或白名单不含全部 3 个 IP、或带交易 / 提现权限，一律拒收并说明原因。
- Bybit 绑 IP 后不再 90 天过期，ADR-0289 的过期提醒对它只在交易所真返回过期时触发。

### 7. 上线前必须实测（发布闸的剩余部分）

方案定了，以下事实未证实，**全部实测通过才开放这两个 connector**，结果记进实现票：

1. 东京 EIP 访问 `api.binance.com`、`fapi.binance.com`、`api.bybit.com` 只读端点均 200。
2. Binance 白名单 IP 上限、只读 key 绑 IP 后的有效期；Bybit 绑 IP 后 `/v5/user/query-api` 不再返回 `deadlineDay`。
3. Bybit 自生成 RSA key 的创建与验签走得通（只读权限）。
4. Binance / Bybit API 条款对「第三方 SaaS 代持只读 key + 固定出口」有无额外要求（条款正文未读）。
5. 合约不带 symbol 的 `openOrders`、`positionRisk` 实际权重；用真实快照频率校准容量（调研估算：单 IP 半预算约每分钟 30 次全量快照，按需调用约撑几十个同时活跃用户）。

### 8. 重开条件

- **workerd #6903 修好**（生产 `startTls({ expectedServerHostname })` 发 SNI，且 autogate 不再拒收）：DO 侧改为经中继 HTTP CONNECT + `startTls` 端到端 TLS，中继只见密文，撤销 §2 对 ADR-0289 的修订。中继届时加 CONNECT 端口（host:443 白名单同 §4，path 白名单失效，写端点拦截回落到 DO 侧）；现在不预先实现。
- Cloudflare 给 Workers / DO 出站提供可选城市的专用出口 IP 并写进文档：评估替换中继。

## Considered Options

- **DO `locationHint` / jurisdiction**：否决。只决定 DO 放哪，出口 IP 仍共享、不固定。
- **Cloudflare Gateway 专用出口 IP + Workers VPC**：否决（v1）。要 Enterprise 加购，且 Worker / DO 流量是否走专用 IP 文档没写，不能当发布闸。列为 §8 重开条件。
- **托管静态 IP 代理（QuotaGuard / Fixie）**：否决。便宜档共享 IP，Binance 限速隔离不了；第三方会看到 key 标识与响应；Fixie 东京地区不确定。
- **经 CONNECT 隧道 + `startTls` 端到端 TLS**：否决（今天）。线上不发 SNI，且生产会拒收该选项。列为 §8 重开条件。
- **DO 内用户态 TLS（Rustls WASM / subtls）**：否决。subtls 自述不适合生产，Rustls-WASM 只有第三方说法；在 DO 里自维护 TLS 栈，风险大于「中继看到短时签名与只读响应」。
- **每用户一个出口 IP**：否决。竞品都不这么做；IP 成本与运维随用户数线性涨，换来的隔离用中继记账就能拿到。
- **新加坡 / 香港 / 法国出口**：否决，在 Bybit 排除名单。**荷兰**：在 Binance 禁止名单。
- **先用 Workers 共享出口上线**：ADR-0291 已否决。

## Consequences

- 仓库多一个非 Workers 的可部署单元（中继服务 + AWS 基础设施代码），以及一套 AWS 账户、告警与补丁运维。代码落点与语言在实现票里定。
- 交易所请求多一跳（DO → Tunnel → 东京 → 交易所），对只读查询可接受；交易所 venue 以后若走写，必须先过 §8 的端到端 TLS 或另起 ADR，不能沿用「中继见签名」的取舍。
- 3 个 IP 是对用户的长期承诺，变更要走公告流程。
