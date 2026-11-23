---
status: accepted
date: 2026-10-30
supersedes: []
amends: []
superseded_by: []
amended_by: []
codified_in: []
---

# 0217. Bot 委托授权：只托管提不了现的委托 key，签名不抽象、tool 碰不到 key

Date: 2026-10-30

## Status

Accepted（[SIGLA-1807](https://linear.app/forsigner/issue/SIGLA-1807) grilling 会话，大佬确认全部推荐项）。尚未实现。spec 见 [`docs/bot/tool-architecture.md`](../bot/tool-architecture.md) §2。

推广 [ADR-0188](./0188-bot-server-hosted-agent-key-execution-topology.md) 到多 venue，**不推翻**：0188 §2.3 / §2.4（HL agent key 的保管、attestation 授权、续签、撤销）是本 ADR 在 HL 上的实例，继续有效。授权入口沿用 [ADR-0197](./0197-bot-on-all-shells-and-client-scoped-session-capabilities.md) / [ADR-0201](./0201-trade-page-bot-tab-in-order-column-and-web-bot-orders-confirm-in-app.md)（启用 / 撤销只在手机签）与 [ADR-0207](./0207-paired-phone-signer-and-phone-sign-requests.md)（Web / 桌面发起走手机待签请求）。

## Context

- 五个 venue 的签名形态互不相同；协议原生代签、且结构上不能提现的只有 HL agent wallet 与 Polymarket Session Key（beta，仅 Deposit Wallet，`validUntil` 须恰为 +180 天，`revokeSessionSigner` 撤销）。predict.fun 的 OAuth 代下单语义文档未写；Uniswap 与 pump.fun 协议本身无代签，只能靠钱包层（EIP-7702 + Calibur key/hook、ERC-7715）或托管全权 key（[SIGLA-1804](https://linear.app/forsigner/issue/SIGLA-1804)，[Polymarket Session Keys](https://docs.polymarket.com/trading/session-keys.md) · [HL Nonces and API wallets](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets)）。
- 业界：AgentKit / GOAT 构造时注入 signer、tool 不碰私钥，但都暴露通用 `signMessage` / `sendTransaction`；AgentKit CDP 钱包与 ElizaOS env 私钥都是全权 key（[SIGLA-1805](https://linear.app/forsigner/issue/SIGLA-1805)）。
- account context 的「签名器」与 `TradingSigner` 已指 master 签名器与交易 context 的签名契约，bot 侧不能再叫 Signer。
- HL named agent mainnet 上限实测 3（SIGLA-1700），`sigla-mobile`、设备 agent、`sigla-bot` 共用。

## Decision

### 1. 托管不变量

服务端只托管**协议层结构上提不了现、转不出资产**的委托 key。永不托管 master 私钥，永不托管能转出资产的 key。bot Worker 被攻破的上限 = 各 venue 委托 key 能造成的损失之和，没有盗走资金这一项。

### 2. 没有原生委托的 venue

Uniswap、pump.fun（以及查实无委托的 predict.fun）：bot 只造交易，用户每笔在手机上用主钱包签（硬件钱包模式，同 ADR-0207）。这类 venue 的 Routine 不能自动写。钱包层委托（7702 / 7715 / Solana 智能钱包）等该 venue 接入时再定。

### 3. 抽象：委托授权统一，签名不统一

- **委托授权（Delegation）** 是 venue 无关实体：`ownerId / venue / network / 被代理账户 / 委托 key 地址 / 协议 scope / validUntil / 状态`。状态机 `requested → submitted → active → revoking → revoked | expired`，签发、确认、续签、撤销的编排只写一份。
- 不提供通用 `sign(bytes)`。每个 venue 的执行适配器在 Worker 内解密委托 key，构造该 venue context `/server` 门发布的签名器（HL = account `TradingSigner` 的服务端等价物）。
- tool 永远拿不到委托 key 与签名器。tool 只产意图，签名只在写操作管线的执行阶段发生。

### 4. 存储

- KEK 与 attestation key 在 Secrets Store；attestation key 各 venue 共用一把，请求带 `venue` 字段区分。
- 每个所有者一份 DEK，每个（所有者, venue, 网络）一把委托 key，密文都在所有者 DO SQLite。
- 明文只在签名那一刻存在于 DO 内存。手机 Keychain、D1、KV、R2、日志都不存任何 bot key。

### 5. 生命周期规则

- **建立**：服务端签发 attested 请求 → 只由 master 在手机上签（Web / 桌面发起时走手机待签请求）→ 服务端提交 → 链上确认后才 `active`。
- **范围**：协议给多大就是多大（HL 全部交易类动作；Polymarket `scope=CLOB`）。更细的限制全部归策略闸。
- **期限**：min(协议上限, 90 天) 滚动，到期前 7 天推送。协议强制固定期限的（Polymarket 恰 180 天）照协议。
- **续签**：换 key，地址永不复用。
- **撤销**：服务端销毁委托 key 即生效，链上撤销随后收口。kill switch 只停写、不碰链。

### 6. 云电脑

sandbox 永不持有委托 key、KEK、attestation key、用户会话 token，不挂签名绑定（延续 ADR-0216 §5）。

### 7. HL 特有

- 一个所有者一把 `sigla-bot` key，名下全部 bot 共用（ADR-0188 §2.1）。占一个 named agent 槽；满额时授权确认面沿用 [ADR-0208](./0208-pairing-login-minimal-one-tap-native-confirmation.md) 的顶替选择，并讲清开 bot 后可登录的电脑数会减少。
- 只代理 master 账户本身，不传 `vaultAddress`，不替 subaccount / vault 下单。

## Considered Options

- **托管全权 key（含 master / EOA / Solana 热钱包）**：把 T4 上限变成盗走资金，Sigla 成托管方。否决。
- **每笔都推手机由 master 签（含 HL）**：Routine 与离线执行全废，也与 ADR-0201 应用内确认冲突。只作无原生委托 venue 的兜底。
- **通用 `Signer.sign(bytes)` 原语（GOAT / AgentKit 式）**：注入后任意 payload 可签，且 venue 签名形态各异，通用口只会退化成裸字节。否决。
- **委托 key 放手机 Keychain、服务端只中继**：手机不常驻，24/7 执行不成立（ADR-0188 §1）。否决。
- **开放 subaccount 代操作**：subaccount 共享 nonce 集合、另有独立 agent 槽，改动「一所有者一 key 一条 nonce 流」拓扑。MVP 不做，另开票。

## Consequences

- `contexts/bot` 新增「委托授权」语言；ADR-0188 的 `ExecutionEnvironment` 持有若干委托授权而非恰一把 agent key。
- Polymarket 回归时按 Session Key 套本模型，需 Builder API key 与 Deposit Wallet；predict.fun、Uniswap、pump.fun 接入前须先定钱包层委托。
- 开 bot 的新用户大概率占满 HL named agent 槽，Web / 桌面登录会被顶替选择打断。
