---
status: accepted
date: 2026-11-13
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0295-connections-page-owner-hub-and-per-shell-auth-handoff
  - 0301-defer-cex-exchange-connectors-out-of-v1
  - 0302-connection-authorization-bound-to-initiating-client-via-completion-code
codified_in: []
---

# 0289. 连接的认证与凭据：自建，凭据信封加密存在所有者 DO，所有者 DO 负责授权、刷新与撤销

Date: 2026-11-13

## Status

§2「明文生命周期」中 ADR-0296 加的中继句**部分 Superseded by [ADR-0301](./0301-defer-cex-exchange-connectors-out-of-v1.md)**：中继不建，回到原文。§8 交易所 key 规则保留待重开。

§4 第 3–4 步**修订于 [ADR-0302](./0302-connection-authorization-bound-to-initiating-client-via-completion-code.md)**：新外部账号的回调只把凭据暂存进草稿，发起端凭只经自己通道送回的完成码确认后才落连接（授权流绑回发起端，RFC 6749 §10.12）。

Accepted（[连接的认证与凭据保管：自建还是托管](https://linear.app/forsigner/issue/SIGLA-2366)，map [Connector：交易员个人 Agent 接入外部服务](https://linear.app/forsigner/issue/SIGLA-2360)。大佬授权 agent 按最佳实践代拍，不考虑存量负担）。尚未实现。

承接 [ADR-0288](./0288-connector-manifest-native-or-mcp-runtime-in-owner-do.md) §7（凭据只在 `ConnectorHttp` 句柄注入）。信封加密沿用 [ADR-0188](./0188-bot-server-hosted-agent-key-execution-topology.md) §2.3 的 KEK → DEK 结构，不另起密钥体系。

依据：[CF 栈 MCP client 与 OAuth 调研](https://github.com/berthlab/berth/blob/research/connector-cf-auth/docs/research/connector-cf-auth.md)（SIGLA-2363，提交 `b7c3e9f9db`）、[竞品 connector 架构调研](https://github.com/berthlab/berth/blob/research/connector-competitors/docs/research/connector-competitors.md)（SIGLA-2362）、[v1 候选 connector 接入事实](https://github.com/berthlab/berth/blob/research/connector-candidates/docs/research/connector-candidates.md)（SIGLA-2364）。

## Context

ADR-0288 已定：connector tool 全部在所有者的 `BotOwner` DO 里执行，凭据只在 `ConnectorHttp` 一层注入。剩下的问题：

- 认证与凭据自建，还是交给托管平台（Composio / Nango / Pipedream Connect / Arcade）。
- 凭据存在哪、怎么加密、密钥分几层。
- 谁刷新 token，包括 Routine 在后台跑、所有者不在线的时候。
- 撤销与过期怎么传到 bot。
- 多账号怎么区分。
- OAuth app 由谁注册。

调研给出的事实：

- **托管方案**：四家托管云都把用户 token 存在美国、平台能解密。不花 Enterprise 钱又要凭据留在我方，只剩 Nango 免费自托管（仅 Auth + Proxy），但它要 Postgres 等独立服务，跑不进 Workers。Pipedream 已被 Workday 收购，刷新失败不发 webhook。Composio 的 redirect 固定在它自己的域名。
- **OAuth app 绕不开**：Google 的 sensitive / restricted scope 无论走哪家，用自有 app 都要自己过 Google 验证（restricted 还要每年 CASA）；用托管方的共享 app 则授权页是别人的品牌，而且 Google 条款对数据流向 LLM 的约束仍落在我们身上。托管省不掉合规，只省掉 token 交换与刷新这层不难的代码。
- **竞品**：Claude、ChatGPT 自己做 OAuth client（Claude 在到期前 5 分钟主动刷新，401 后再被动刷新）。Grok Bot 把 token 放在自家后端。MausBot、Hermes 托管给 Composio / 自家网关。OpenClaw 明文存 SQLite，自家威胁模型评为 High。
- **本仓已有**：BYOK 模型凭证的信封加密（`credentialEnvelope.ts`，Secrets Store KEK + 每份凭证一把 DEK，AAD 绑所有者），以及同一份 KEK 经 HKDF 按用途派生 MAC key 的做法（WS ticket、桌面节点）。Secrets Store 每账户 100 个 secret，只够放平台级主密钥。

## Decision

### 1. 自建，不接托管平台

授权、token 交换、刷新、撤销全部由 `apps/bot` 自己做，凭据只存在所有者 DO。托管平台既不作运行时（ADR-0288 已否），也不作凭据来源。

理由：

- Sigla 是交易产品，HL 委托 key 与 BYOK 已经在所有者 DO 里托管；把邮件、交易所 key 这类凭据交给一个能解密的美国第三方，等于多一个我们控制不了的泄露面。
- 官方目录 v1 只有个位数的 OAuth 服务（[v1 connector 目录](https://linear.app/forsigner/issue/SIGLA-2370)），授权码 + PKCE + 刷新是标准件，自建代码量小。
- 托管解决不了真正贵的部分（Google 验证、CASA、各家条款），反而带来按连接计费、厂商被收购的风险。
- 所有者 DO 是单线程 actor，刷新互斥、状态机、推送通知都已有现成落点。

### 2. 认证方式

清单 `auth` 取值（修订 ADR-0288 §2 的枚举）：

| `auth` | 用于 | 连接里存什么 |
|---|---|---|
| `none` | 公开数据 tool | 不建连接 |
| `oauth2` | Google、Notion、Slack、X，及需要 OAuth 的 MCP | access token、refresh token、到期时间、实际授予的 scope |
| `api_key` | 交易所只读 key、只支持静态 bearer 的 MCP | key 材料（见 §8） |
| `account_link` | 平台持凭据、所有者证明外部账号归属：Telegram 等由 Sigla 平台 bot 代发的服务 | 外部账号 id（非 secret，如 chat_id） |
| `delegation` | HL agent wallet（ADR-0217） | 不变 |

`account_link` 的平台凭据（如 Sigla 的 Telegram bot token）是 Worker secret，不进连接。

### 3. 存储与密钥层级

- **位置**：所有者 DO SQLite 的自有表。`connections` 存非 secret 元数据：id、connector、别名、外部账号标识、授予的 scope、状态、到期时间、凭据代际 `generation`。`connection_secrets` 一行一份密封凭据。不进 D1、KV、R2，不发给任何客户端。
- **两层密钥**：沿用现有 KEK ring（Secrets Store `BOT_CREDENTIAL_KEK_*`，带版本，轮换窗口内允许 previous），每份凭据一把独立 DEK，AES-256-GCM。不新建 Secrets Store secret。
- **AAD 绑定**：两层 AAD 都绑定用途、所有者和连接：`sigla-bot/connection-secret/v1/<ownerId>/<connectionId>`。密文挪到别的所有者或别的连接下解不开。`credentialEnvelope.ts` 泛化为按用途传 AAD，模型凭证保持原 AAD 不变。
- **每次写入换新 DEK**：token 刷新会频繁重写，每次写都生成新 DEK 与新 IV，不在同一 DEK 下累计 IV 次数。
- **KEK 轮换**：读时发现旧版本即重包（同 `rewrapSealedKey`），不批量迁移。
- **删除即粉碎**：断开连接时删除 `connection_secrets` 行，DEK 随之消失。
- **明文生命周期**：明文只在 `ConnectorHttp` 发请求的那一次调用里解出，不缓存在 DO 内存，不进日志、错误文本、tool 结果、Run 记录、Sentry。交易所 connector 经 Sigla 自有出口中继出网，API key 标识、单次签名与响应会经过中继，secret 仍不出 DO（[ADR-0296](./0296-exchange-connector-egress-via-sigla-tokyo-relay.md) §2 修订）。
- **OAuth app 的 client secret**：Sigla 自己各服务的 OAuth client secret 是 `apps/bot` 的 Worker secret，按环境分别配置。

### 4. 授权流（OAuth 2.1：授权码 + PKCE S256）

1. 客户端（三端任一）带用户会话请求 `POST /connections/:connectorId/authorize`。所有者 DO 建一条 `authorizing` 连接草稿，生成 PKCE verifier 与一次性 nonce 存 DO，返回授权 URL。
2. 客户端在系统浏览器里打开授权 URL：iOS 用 `ASWebAuthenticationSession`（Expo `openAuthSessionAsync`），桌面用系统默认浏览器，web 用新窗口。不用内嵌 WebView（Google 禁止）。
3. 所有用户共用一个回调：`https://<bot 域名>/connect/callback`。`state` 是 Worker 用 KEK 经 HKDF 派生的用途密钥（`connect-oauth-state/v1`）加密的信封，含 ownerId、草稿 id、nonce、预期 issuer、10 分钟过期。Worker 解开 `state` 后路由到所有者 DO，DO 核对 nonce（一次性）与 issuer（RFC 9207），用 verifier 换 token。
4. token 只在 DO 内落库。回调最后 302 到一个固定的「已完成」页（或 `sigla://connections/done` 深链），URL 里不带任何凭据或连接细节。客户端从所有者状态推送得知连接已就绪，不依赖回跳参数。
5. 草稿 10 分钟未完成即丢弃。

**远端 MCP** 按 MCP 2026-07-28 授权规范：RFC 9728 发现授权服务器，带 RFC 8707 `resource`。client 身份优先 CIMD：每个环境发布一份 client metadata 文档（`https://<bot 域名>/oauth/client-metadata.json`，`redirect_uris` 即上面的共用回调）。授权服务器不支持 CIMD 时退回 DCR，注册结果按 server origin 存在该连接下。两者都不支持时只能用静态 bearer（`auth: api_key`）。官方目录走 MCP 的项可以用预注册 client。所有者自带 OAuth client 不在 v1。

### 5. Scope：起步最小，按需升级

- 连接时只请求只读 scope。对外写的 scope 在所有者给某个 bot 开了该 connector 的对外写之后才请求（Google 用 `include_granted_scopes=true` 增量授权）。档位怎么开归 [影响级别与审批](https://linear.app/forsigner/issue/SIGLA-2367)。
- 连接记录**实际授予**的 scope（用户可能在同意页取消勾选）。tool 调用前按清单声明的所需 scope 检查；不够即返回 `connection_needs_scope`，附「补授权」卡，不发请求。

### 6. 刷新由所有者 DO 在调用前主动做

- **时机**：`ConnectorHttp` 每次发请求前，若 `expiresAt - now < 5 min` 先刷新。请求仍收到 401 时，强制刷新一次后重试一次，再 401 即判失效。不设定时扫描全部连接的后台刷新：只刷要用的，Routine 用到时同样走这条路径，所有者在不在线无关。
- **互斥**：每个连接在 DO 内存里只有一个进行中的刷新（single-flight，同一连接的并发调用等同一个 Promise）。落库时比对 `generation`，代际已变就丢弃本次结果、改读库里的新 token，防 DO 驱逐或交错 await 造成的覆盖。
- **轮换型 refresh token**：新 refresh token 先落库，再使用新 access token。
- **失败分类**：
  - `invalid_grant`、刷新后仍 401，或 refresh token 缺失：连接转 `needs_reauth`。
  - 网络错误、5xx、429：连接保持 `active`，本次返回 `connector_unavailable`，按 ADR-0288 §8 退避。

### 7. 连接状态与撤销、过期的传播

连接状态：`authorizing` → `active` ⇄ `needs_reauth` → `disconnected`。`needs_scope` 不是连接状态，是单次调用的结果（§5）。

- **察觉途径**：v1 只在使用时察觉（§6 的刷新与 401）。Google RISC、Slack `tokens_revoked` 等厂商撤销事件不在 v1。
- **到 bot**：
  - 进 `needs_reauth` 时，该连接的 tool 仍然暴露，调用返回 `connection_unavailable`，附跳「连接」页的重新授权卡（ADR-0288 §11）。模型因此能告诉所有者原因，而不是看着 tool 凭空消失。
  - Routine 里撞上时，该 tool 调用失败，Run 照常继续，同时给所有者发推送 `connection_needs_reauth`（所有者级，按连接去重，24 h 内同一连接只推一次）。
  - `api_key` 若有已知到期时间（如交易所 key），到期前 7 天推送 `connection_expiring`，与 `delegation_expiring` 同一套机制。
- **所有者主动断开**：删除密封凭据即生效，连接转 `disconnected`；随后尽力调用厂商撤销端点（Google `oauth2.googleapis.com/revoke`、Slack `auth.revoke` 等），失败不回滚、不重试到底。`disconnected` 行保留别名与 connector，以便历史线程里的卡片仍能显示是哪个账号；不再出现在 `connection` 枚举里。
- **重新授权**：对 `needs_reauth` 的连接重走 §4，结果写回同一个连接 id，别名与 bot 授予不变。

### 8. 交易所 key：不让所有者经手私钥

- 交易所支持 Ed25519 key（Binance）时，由所有者 DO 生成密钥对，只把公钥给所有者去交易所登记，私钥从不离开 DO、不过客户端。
- 只支持 HMAC / RSA 的交易所，所有者粘贴 key 与 secret：客户端只经 TLS 直送 `apps/bot`，不在客户端落盘，不进草稿与日志。
- **保存即验活**（同 BYOK）：调一个只读端点证明可用，并读交易所的 key 权限，**含交易或提现权限的 key 一律拒收**。只读的连接只收只读 key，Sigla 不替所有者保管能动资金的交易所凭据。
- 固定出口 IP 仍在 map 的「Not yet specified」，不影响本条。

### 9. 多账号

- 同一 connector 可以有多个连接。外部账号标识（Google `sub`、Notion workspace id + bot id、Slack team + user、交易所 UID）在同一所有者、同一 connector 下唯一：同一个账号再授权一次，等于对已有连接重新授权，不新增连接。
- 别名必填，默认取外部账号的邮箱或名字，所有者可改，同一 connector 内唯一，`[a-z0-9-]{1,32}`。tool 入参的 `connection` 枚举即别名（ADR-0288 §5），无默认。

### 10. OAuth app 由 Sigla 注册，按环境分开

- 官方目录的每个 OAuth 服务由 Sigla 注册自己的 OAuth app，testnet（staging）与 mainnet（生产）各一套；Google 每套一个独立 Cloud 项目，client 勾选「AI-powered agent」。授权页显示 Sigla 品牌。
- 验证（Google brand / sensitive / restricted、CASA）只在生产 app 上做；staging 保持 Testing 状态（refresh token 7 天过期、100 测试用户），这是已知的 staging 限制，不在 staging 模拟长期连接。
- 哪些服务进 v1、谁等验证归 [v1 connector 目录](https://linear.app/forsigner/issue/SIGLA-2370)。

## Considered Options

- **托管平台（Composio / Pipedream Connect / Arcade 云版）**：否决。token 存在美国、平台能解密；按连接或调用计费；验证与合规仍由我们承担；Composio redirect 绑在它的域名，Pipedream 刷新失败不通知。见 §1。
- **Nango 自托管作凭据来源**：否决。凭据能留在我方，但要在 Workers 之外运维 Postgres + Nango 服务，所有者 DO 每次调用还要跨服务取 token，与 ADR-0288 §6「凭据与调用同在所有者 DO」冲突。省下的只有 token 交换与刷新这几百行代码。
- **凭据集中存在 D1 或独立 vault Worker**：否决。会造出一个跨所有者的凭据集中点，失去「每所有者一个 DO、AAD 绑所有者」的隔离；DO SQLite 已是唯一需要凭据的执行点。
- **每个连接一把 Secrets Store secret**：否决，每账户 100 个上限。
- **只在 401 后被动刷新（MCP SDK 默认）**：否决。每次过期都多一次失败往返；轮换型 refresh token 下更容易撞并发。
- **定时扫描、提前刷新全部连接**：否决。连接多时空跑，还会把从没用过的连接也刷新；使用前刷新已能覆盖 Routine。
- **连接失效时把 tool 从模型面前拿掉**：否决。模型不知道原因，会编造或绕路；保留 tool 并返回结构化的 `connection_unavailable`。
- **接收所有者粘贴的可交易 / 可提现交易所 key**：否决，见 §8。交易所资金写若要做，按 venue 另起，走写管线。

## Consequences

- `credentialEnvelope.ts` 改为按用途传 AAD；新增 HKDF 用途 `connect-oauth-state/v1`。
- `apps/bot` 新增公开路由 `/connect/callback` 与 `/oauth/client-metadata.json`，以及鉴权路由 `POST /connections/:connectorId/authorize`、连接的列出 / 改别名 / 断开。
- 新增推送 intent `connection_needs_reauth`、`connection_expiring`；新增错误码 `connection_needs_scope`。
- ADR-0288 §2 的 `auth` 枚举加 `account_link`。
- 生产上线依赖各家 OAuth app 的注册与验证，时间线进目录票与实现切片。
- security-review 范围扩大到连接凭据：它和委托 key 同级处理。
