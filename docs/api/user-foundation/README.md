# Mobile 用户基础：后端架构、数据模型与接口交付

2026-10-22 · 后端实现 v0.1 · **已完成本地验收；2026-10-24 testnet 已部署并通过真实登录闭环（SIGLA-1629），mainnet 未部署；Mobile 尚未接线**。

2026-10-23：后端与最新 Mobile 已在本地 develop 整合；客户端按[渐进接入方案](./mobile-integration.md)从当前钱包主动开通用户开始实施，尚未修改 Mobile 登录行为。

产品范围已按 [ADR-0189](../../adr/0189-mobile-user-foundation-stable-identity-and-social-profile.md) 确认。本文记录已实现的后端契约；时长、字段限制、路径与头像 ID 均已落入代码和测试。接口细节以 [OpenAPI](./openapi.yaml) 为准，数据库生产迁移以 [0001_user_foundation.sql](../../../apps/server/migrations/users/0001_user_foundation.sql) 为准；[schema.sql](./schema.sql) 是同步的阅读与 SQL 自检副本。

**发布前未完成项**：Mobile 原生 master 登录及切账户验收、账户删除流程，以及公开昵称的内容治理范围。账户删除须支持应用内发起，不能仅停用账户；UGC 适用范围与过滤/举报/屏蔽流程需要另行确认，当前代码不提供这些能力。依据：[Apple 账户删除说明](https://developer.apple.com/support/offering-account-deletion-in-your-app/)与 [App Review 1.2](https://developer.apple.com/app-store/review/guidelines/#user-generated-content)。

## 1. 推荐架构

**一个现有 Worker、一个用户 bounded context、一份独立 D1。** 认证、资料、关注在代码里分清职责，共用数据库与部署。当前没有拆微服务、引入 KV/Redis、Durable Objects、队列或事件总线的必要。

```mermaid
flowchart LR
    M[Mobile 原生钱包与页面] -->|HTTPS / Bearer| H[apps/server · Hono API]
    H -->|包的 /server 出口| U[contexts/users · 用户用例]
    U --> D[用户领域规则]
    U --> R[D1 repository]
    R --> DB[(USER_DB)]
    M --> A[既有 account · 交易授权]
    A --> HL[Hyperliquid]
```

`users` 拥有用户身份、用户名与关注的不变量；既有 `wallet` 继续负责本地密钥、备份与原生签名能力，`account` 继续负责交易账户与授权。`user_id` 与一地址一用户的映射固定，后续业务引用 `user_id`。本方案不迁移 Strategy Studio owner，不复用其 JWT、Privy token 或通知管理凭据，Web 不接入。

用户数据库只保存非金融用户数据。登录成功不能转账、下单、同意 builder fee，也不把私钥/助记词交给后端。交易授权仍由原有链路处理。

### 落点与依赖

以下落点已实现：

| 落点 | 负责什么 |
|---|---|
| `apps/server/src/routes/users/` | 路由、请求 schema 校验、Bearer 解析、限流、HTTP 状态及 DTO 投影 |
| `apps/server/src/app.ts` / `bindings.ts` | 注入时钟、D1、可信 SIWE 配置；挂载路由与中间件 |
| `contexts/users/src/domain/` | UserId、Username、改名间隔/保留规则、关注不变量、repository 契约 |
| `contexts/users/src/application/` | 登录兑换、改名、更新资料和关注用例；声明哪些操作必须原子完成 |
| `contexts/users/src/infrastructure/` | D1 prepared SQL、行映射、SIWE 验签与随机凭据实现 |
| `contexts/users/src/server.ts` | 通过 `@sigla/users/server` 暴露服务端用例/装配入口；不导出 SQL 行模型 |
| `apps/server/migrations/users/` | 已落成编号迁移；与通知的迁移目录分开 |

依赖方向是 HTTP → application → domain，infrastructure 实现 domain 的接口。`Hono Context`、Cloudflare `Env`、SQL result 不进入 domain/application。一个用户 repository 暴露需要原子性的业务操作即可，不建立通用 CRUD 框架或每表一套 service/repository。

服务器只能 import `@sigla/users/server`，不能改用 `@sigla/users` 或深路径绕过闸。新 context 保持 `.` 包根，不把服务端适配器从根导出；Mobile 通过 HTTP 对接，不导入 `/server`。不提前建空的 `headless/` 或 `/testing` 出口。`CONTEXT-MAP.md`、包的 `CONTEXT.md` 与 exports 已同步，并通过目录形态、覆盖与出口纯净度检查。

遵守 [四桶落点](../../adr/0102-directory-four-buckets-and-slicing-constitution.md)、[服务端边界](../../adr/0083-apps-server-standalone-hono-cross-origin-api.md) 与 [D1 工程约定](../../adr/0080-user-data-d1-foundation-and-worker-runtime.md)。扩展性来自稳定 ID、模块所有权和明确用例，不依赖提前建 `metadata` JSON、用户类型、角色平台或业务事件总线。

## 2. 首版技术默认值

| 项目 | 实现值 / 语义 |
|---|---|
| 身份 | UUID v4 `user_id`；一个规范化 EOA 地址唯一对应一个用户；不换绑、不合并 |
| 用户名 | 3–20 位 ASCII 字母/数字，输入大小写均可，存储/响应一律小写，不含 `@` |
| 保留字 | 初始精确集合 `admin`、`api`、`sigla`、`official`、`root`、`support`、`system`；大小写归一后检查 |
| 改名 | 当前名取得时间起满 14×24h；首次设名立即可用；同名提交不重置计时 |
| 旧名 | 改名提交时起保留 30×24h，到期可认领；原主人可提前取回，但仍需满足改名冷却 |
| 旧名解析 | 不做跳转；长期链接用 `user_id`。过期后用户名可能属于别人 |
| 公开昵称 | `displayName` 可重复/可为 null；1–40 Unicode code points，NFC，无首尾空白；允许 ZWJ/ZWNJ，拒绝其余 Cc/Cf 控制字符及孤立代理字符 |
| 头像 | `avatar` 联合：`{ kind: "preset", id: "default" }` 或 `{ kind: "upload", url }`（SIGLA-1935）；上传走 `POST /me/avatar`、移除走 `DELETE /me/avatar` |
| 挑战 | 5 分钟有效；至少 128 bit 随机 nonce；UUID v4 challenge ID；只兑一次 |
| 会话 | 32 随机字节、base64url 无填充，固定 30 天；无 refresh token、无滑动续期 |
| 时间 | 注入的服务端时钟；存储/响应均为 `YYYY-MM-DDTHH:mm:ss.sssZ`；相等即到期/可改/可释放 |
| 分页 | 默认 20，最大 50，keyset cursor；无 snapshot 保证 |
| 请求 | JSON body 最大 4 KiB；未知字段拒绝；字段名采用 camelCase |
| 版本兼容 | Mobile 忽略新增响应字段；未知头像显示 default，未知错误按失败兜底。请求与响应校验规则分开 |

用户名规则和头像 ID 是本契约的初始选择；上线前可以调整契约。上线后变更保留字不能自动夺走已分配的名字。公开昵称 `null` 不等于本机钱包备注，不自动上传现有本机备注。

未命名用户仍能登录、改本人资料、查名/设名；公开查询返回 404，不能关注或被关注。不存在「公开钱包地址占位用户」。默认不需要邮箱、手机、密码、`wallet_bindings`、单独 profile 表或昵称历史表。

## 3. 数据库表结构

完整 DDL 见 [schema.sql](./schema.sql)。它是评审和本地校验用的建表文件，**不在当前 migration 目录，不会自动建远端数据库**。无 ORM、JSON 查询、trigger、自增 ID 或对隐式 rowid 的依赖。

```mermaid
erDiagram
    users ||--o{ user_sessions : owns
    users ||--o{ username_registry : claims
    users {
        text user_id PK
        text wallet_address UK
        text display_name
        text avatar_id
        text created_at
        text updated_at
    }
    username_registry {
        text username PK
        text user_id FK
        text acquired_at
        text held_until
    }
    user_sessions {
        text session_id PK
        text access_token_hash UK
        text refresh_token_hash UK
        text user_id FK
        text created_at
        text expires_at
    }
    login_challenges {
        text challenge_id PK
        text wallet_address
        text message
        text created_at
        text expires_at
    }
```

| 表 | 字段与约束 | 查询/生命周期 |
|---|---|---|
| `users` | `user_id` PK；小写 `wallet_address` UNIQUE；`display_name` nullable；`avatar_id` 默认 default；创建/资料更新时间 | 地址精确找身份、ID 找资料；钱包地址不允许更新。`updated_at` 只记录这行资料变化，不替代用户名的时钟 |
| `login_challenges` | `challenge_id` PK；规范地址；服务端完整 `message`；创建/过期时间 | 首次登录前没有 user，因此不设 user FK；nonce/chain/domain 已在 message，不重复成可漂移字段；成功消费即删，过期按索引清理 |
| `user_sessions` | `session_id` PK；`access_token_hash` / `refresh_token_hash` 唯一（ADR-0249）；`user_id` FK；创建/过期时间 | SHA-256 摘要查询当前会话；按 user_id 撤销所有现有会话；过期索引用于清理。不存明文 token、设备指纹或 lastSeen |
| `username_registry` | `username` PK；`user_id` FK；`acquired_at`；`held_until` nullable | null=当前名，非空=旧名保留。部分唯一索引保证每用户最多一个当前名；名字 PK 同时约束当前名与旧名 |

`users` 不重复保存 username 或 followerCount，当前名和冷却从 registry 当前行读取。关注图与关注计数已迁到 SOCIAL_DB `user_follows` / `user_social_counters`（SIGLA-1933，ADR-0235 决策 2）：关注写与计数 ±1 同 batch，资料读面经 social 批量取计数；HTTP 契约（`/me/following/:userId`、`/users/:id/followers|following`、资料的 `followerCount` / `followingCount`）不变。

所有 FK 默认限制删除；没有删除账户的公开接口，也没有软删除/重新注册身份规则。本契约没有完成这部分产品决策，实现时不能通过「删一行 users」暗中定义它。会话撤销只删除 session 行，不删除用户或关注。

## 4. 原子性与一致性

首版 USER_DB 不开启读副本，每个请求从 `withSession("first-primary")` 开始，把鉴权作为第一条相关查询，并沿用同一个 D1 session。不要用进程内缓存/KV 缓存认证结果；也不要把 D1 session 与用户的 Bearer session 混为一谈。Cloudflare 的 session 一致性与副本行为见 [D1 文档](https://developers.cloudflare.com/d1/best-practices/read-replication/)。

### 登录兑换

1. 读取 challenge，检查当前环境的固定用途、domain/URI、chainId、nonce、request ID 和时间，验证 **保存的原文** 的 EOA 签名。客户端只提交 challengeId、signature。
2. 生成候选 user ID、随机 token 及其 SHA-256；生成本次服务端时间和会话到期时间。
3. 一次 batch 执行 [transactions.sql](./transactions.sql) 的 `consume_login`：条件创建用户 → 条件创建会话 → 删除挑战。已有地址保留原用户 ID。
4. 会话插入和挑战删除都必须影响 1 行，事务提交后才把 token 返回；两者为 0 表示挑战已经不可用。异常组合属于内部错误，不能返回 token。

同 challenge 的并发兑换只有第一笔能创建会话；同地址的不同挑战可以各自创建会话，但只有一个用户。会话插入失败会回滚新用户创建与挑战消费。成功响应丢失则重新取 challenge，不能重放签名签发第二个 token，不保存明文用于重取。

挑战的 5 分钟限制的是签名兑换窗口；会话最长 30 天另在 SIWE statement 中明确。SIWE 的结构、签名与地址绑定依据 [ERC-4361](https://eips.ethereum.org/EIPS/eip-4361)，nonce 是认证防重放值，不是交易 nonce。

### 改名

改名用同一 batch 执行 `claim_username`：清理可认领的目标占位 → 旧当前名变为保留名 → 插入新当前名。时间参数固定为 `now`、`now-14天`、`now+30天`。

- 新名占用导致 **普通 INSERT** 唯一冲突，整组回滚，原用户名保持当前状态。
- 冷却未到时更新和插入都为 0 行；读取当前名识别「同名幂等成功」或 `USERNAME_COOLDOWN`。
- 同一用户同时改两个名字，后提交的一笔会遇到新的冷却；两个用户争同名只成功一人。
- 到期名字在认领事务里释放，正确性不依赖 Cron 及时清理。原主人提前取回也检查 14 天。
- 名称可用性查询不锁名，不构成预订；不要用客户端预检查代替数据库约束。

实现可以预读给出友好错误，但最终的 14/30 天检查必须在 SQL 内。**0 行不是数据库错误**，不能以为它会回滚；也不能用 `INSERT OR REPLACE` 或 `DO NOTHING` 替代新名的普通插入。D1 batch 的事务语义见 [官方说明](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)。

### 关注与普通资料

关注用 `INSERT … SELECT` 在同一条写语句中确认双方有当前 username，再 `ON CONFLICT(follower_id, followee_id) DO NOTHING`；自关注由应用校验和数据库 CHECK 双层拒绝。取消关注按双方 ID 删除，没关系也成功；双方是否存在/可公开按接口错误约定处理。写入的 follower_id 永远来自会话。

资料 PATCH 只更新本次提交字段，不做「读整行再写整行」。并发改同一字段采用最后提交值，不加版本锁。撤销会话完成后新鉴权请求失效，已通过鉴权的在途请求可能完成；不承诺终止已经开始的操作。

## 5. API 与 Mobile 对接

将 [openapi.yaml](./openapi.yaml) 导入支持 OpenAPI 3.1 的工具即可查看 schema/生成客户端类型。格式采用 [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html)。`servers` 使用相对路径 `/api/user/v1`；真实 API origin 沿用 Mobile 的环境配置，文档没有可调用的部署 URL。

| 方法与相对路径 | 认证 | 用途 |
|---|---|---|
| POST `/auth/challenges` | 无 | 获取完整 SIWE 消息 |
| POST `/auth/session` | 签名 | 兑换登录，首次创建用户 |
| POST `/auth/refresh` | refresh token（body） | 轮换出新的一对 token，旧 access / refresh 随即失效（ADR-0249） |
| DELETE `/auth/session` | access token | 当前退出（结束整条会话），重复也 204 |
| DELETE `/auth/sessions` | 有效 session | 全部退出，包含当前会话 |
| GET / PATCH `/me` | 有效 session | 读本人 / 改昵称头像 |
| PUT `/me/username` | 有效 session | 首次设名 / 改名 |
| GET `/usernames/{username}/availability` | 有效 session | 检查占用，不预订 |
| GET `/users/by-username/{username}` | 无 | 精确用户名查询 |
| GET `/users/by-address/{address}` | 无 | 完整地址反查公开身份（未公开 / 不存在统一 `null`，ADR-0251） |
| GET `/users/{userId}` | 无 | 公开资料 |
| GET / PUT / DELETE `/me/following/{userId}` | 有效 session，已设名 | 查关注状态 / 关注 / 取消 |
| GET `/users/{userId}/followers` | 无 | 粉丝分页 |
| GET `/users/{userId}/following` | 无 | 关注分页 |

没有全站用户搜索、上传、推荐码或 Agent 接口；地址反查只认完整地址，且仅公开交易表现的命名用户返回身份。公开 DTO 只包含 `userId/username/displayName/avatar/followerCount/followingCount`；本人 DTO 才额外返回 `walletAddress/createdAt/usernameChangeAvailableAt`。公开读忽略 Authorization，不添加 `isFollowing`，个性化关注状态通过专用接口获取。

### 推荐接线顺序

```mermaid
sequenceDiagram
    participant M as Mobile
    participant V as 原生 Key Vault
    participant A as User API
    M->>A: POST /auth/challenges {walletAddress}
    A-->>M: challengeId + message + expiresAt
    M->>V: 受限 SIWE 登录确认
    V->>V: 校验环境/用途/地址/时间，原生展示并确认
    V-->>M: 原文的 EOA 签名
    M->>A: POST /auth/session {challengeId, signature}
    A-->>M: accessToken + accessTokenExpiresAt + refreshToken + sessionExpiresAt + user
    M->>M: refresh token 进安全存储，access 只在内存，按 userId 缓存
    opt username 为 null
        M->>A: PUT /me/username
    end
    M->>A: Bearer 调用资料和关注接口
```

**原生签名现状（SIGLA-1630）**：iOS 原生批签已有 `siweLogin` 步骤（`rust/src/policy/siwe.rs`）——按构建环境的可信配置重建规范原文逐字节比对，nonce / Request ID / 时效（恰好 5 分钟、设备时钟落后容忍 60 s、到期不放宽）不符即拒，签名时挑战已到期同样拒；共享样本由 `rust/tests/siwe_login.rs` 逐条对拍（mainnet 样本因 `open: false` 原生整体拒）。已经内部自检面（`sigla://dev/key-vault` 的 `userLogin`）对 testnet 真实兑换验证。仍缺：`KeyVault` port / `vaultMasterWallet` 的正式登录入口、会话安全存储与切账户编排、Android 原生登录。现有通知 JS 调用 `signMessage` 不能证明本地金库链路已可用。

Mobile 同事需按 [ADR-0178](../../adr/0178-mobile-local-wallet-native-wysiwys-confirmation-and-atomic-batch-signing.md) 补原生受限 SIWE 能力：原生校验预置环境的 domain/URI/chainId、准确用途、当前地址、nonce、时间及消息结构，展示实际签名内容并获取用户确认。不能增加一个任意文本/digest 的静默主私钥签名口，也不能只相信 JS 传入的展示文案。

SIWE 地址必须是 account 当前账户的 master EOA，原生签名 key 必须对应这个地址；交易 agent 不得用于用户登录。导入私钥账户同样按其 master 地址登录，同地址跨设备仍进入同一 userId。观察账户没有控制权证明，不能建立用户会话；关联桌面来源已由 [ADR-0182](../../adr/0182-mobile-built-in-wallet-only-flat-accounts-and-hidden-derived.md) 从 Mobile 目标范围移除。后端只能验证地址控制权，不能判断客户端传入的 EOA 是否是当前账户的 master。Mobile 验收需覆盖 master 签名通过、agent/地址错配拒签，以及原生与服务端共享的规范消息和拒绝向量。

服务端配置 `USER_AUTH_ORIGIN`（可信 HTTPS origin）和 `USER_AUTH_CHAIN_ID`；URI 固定为该 origin + `/api/user/v1/auth/session`，不从请求 Host/Origin 或 body 推断信任。建议 mainnet=1、testnet=11155111、local=31337，仅作为 EOA 身份证明的环境绑定，不触发交易网络切换、不查询链上余额。原生 allowlist 与服务端环境配置须一同核对。本地 HTTP 仅在开发构建允许。示例中的 `api.example.invalid` 不是实际域名。

**原生与服务端共用的规范消息与拒绝样本**（SIGLA-1629）：[siwe-login-vectors.json](./siwe-login-vectors.json)，由 [gen-siwe-login-vectors.mjs](./gen-siwe-login-vectors.mjs) 生成、勿手改。`trustedConfigs` 即原生要信任的配置——按构建环境二选一：testnet `https://api.testnet.sigla.pro` / chainId `11155111`，mainnet `https://api.sigla.pro` / chainId `1`（`open: false`，入口未开放）；domain、URI、statement、version 与 5 分钟 TTL 均由此派生。每条样本给出服务端存的挑战字段（`walletAddress` 即原生侧当前账户 master）、待签原文、公开测试私钥签名、判定时刻与 `accept` / `reject`；拒绝样本覆盖旧用途文案、跨环境/错 domain/错 URI/错 chainId、额外 Resources、缺 Request ID、换行变形、非 EIP-55 地址、地址错配、签名者错配、Request ID 错配、nonce 形态、Issued At 错位、TTL 超长、过期与未生效。服务端由 `contexts/users` 的 `siweLoginVectors.test.ts` 逐条对拍，部署 vars 与 `trustedConfigs` 的一致性由 `apps/server` 的 `userAuthConfig.test.ts` 守；原生策略须对同一份文件得出相同判定。

签名 statement 固定为：`Sign in to Sigla. No trading or fund access.`（与具体功能无关，也不写会话时长——SIGLA-1617 / SIGLA-2064：bot 等模块引用同一会话、或会话寿命策略调整时都不必改原生策略；旧的「for up to 30 days」原文一律拒签） 规范地址以 EIP-55 格式写入 SIWE，入库用小写；不支持智能合约钱包签名扩展。后端不向客户端索要私钥，也不获取可代签交易的密钥。

token 按环境+钱包地址放 Mobile 安全存储；切换钱包时切换对应 session 和查询缓存，不能继续使用前一用户身份。401 清对应 token 并重新签名；退出/本机移除钱包不删除后端用户。后台清理不代表失效：每次鉴权都检查 `expires_at > now`。

### 错误与重试

错误体保持 `{ "error": "CODE" }`，仅校验错误可加 `fieldErrors`，改名冷却加 `retryAt`。Mobile 按 code 本地化，不解析错误文案。所有请求对象拒绝未知字段，不能提交 `userId/followerId/walletAddress` 来覆盖当前会话身份。

声明无 body 的写操作（退出当前/全部会话、关注/取消关注）拒绝任何非空 body，包括 `{}`，返回 `400 VALIDATION_ERROR`。未知 `/api/user/v1/*` 路径返回 `404 ROUTE_NOT_FOUND`；已知用户查询中的不存在/未命名用户仍是 `404 USER_NOT_FOUND`。

| 情况 | Mobile 行为 |
|---|---|
| `401 SESSION_INVALID` | 清 token，重新登录；退出全部后的重复 401 同样当作已退出 |
| `401 SESSION_EXPIRED`（仅 `/auth/refresh`） | 会话闲置过期（mobile 90 天未刷新）或 web / desktop 会话到期：清 token，入口提示「登录已过期」，用户点了再登录 |
| `/auth/refresh` 的 `401 SESSION_COMPROMISED` | refresh token 重用判被盗、会话已结束：清 token，`signed-out(compromised)`，入口提示「为了账户安全已退出登录」，不自动弹签名 |
| 登录的 `CHALLENGE_INVALID` / 网络丢失响应 | 获取新 challenge 再签；不循环重放原签名 |
| `INVALID_SIGNATURE` | 报签名失败，核对当前钱包/消息，不自动换钱包或盲签 |
| `403 USERNAME_REQUIRED` | 引导设用户名，再重试社交动作 |
| `409 USERNAME_UNAVAILABLE` | 名称被占用/保留，提示换名 |
| `409 USERNAME_COOLDOWN` | 使用 retryAt 展示可修改时间，不按本机猜测 |
| `429 RATE_LIMITED` | 遵从 Retry-After，避免重复确认/签名弹窗 |
| PUT 关注、DELETE 取消、同值 PATCH 超时 | 可以重试；以返回状态/重新读取为准 |
| 改名响应丢失 | 先 GET /me 或重试相同目标；不要自动改用另一个候选名 |
| 5xx | 有界退避；登录兑换结果未知时使用新 challenge |

分页按 `(created_at DESC, 对端 user_id DESC)` 排序，SQL 使用 tuple keyset 比较。游标由服务端编码 `v=1、主体ID、followers/following方向、最后时间、最后对端ID` 为 base64url JSON；校验类型/格式/长度及路径匹配。它不承载权限，不需要签名密钥，伪造只能改变公开列表的起点。客户端把它当不透明字符串；取 limit+1 判断是否有下一页。无结果是 `items: []`、`nextCursor: null`，不提供 OFFSET/总页数。

## 6. 运行时、上线影响与扩展

- **D1 配置**：新增 `USER_DB`，local/testnet/mainnet 物理隔离，同一钱包在不同环境的数据也独立。mainnet 库 `sigla-users-mainnet` 由 SIGLA-1722 创建并绑定。缺失存储时返回 503；公开资料/列表不依赖 SIWE 配置，认证/本人接口缺失或非法可信配置时返回 503，不能降级成无鉴权或内存用户。
- **迁移**：新目录只包含用户迁移，不能把通知表迁到 USER_DB。先 local/workerd，再 testnet，再按现有发布流程执行 mainnet；保留备份/恢复演练，后续变更走 expand → migrate → contract。
- **HTTP**：最外层 CORS 先处理 OPTIONS；公开 GET 的 `/api/user/v1/users/` 及其 GET 预检使用 `*`，其他方法与认证/本人接口走现有 allowlist。受控来源允许 Authorization/Content-Type；公开与受控来源均暴露 Retry-After、X-Request-Id。CORS 不是 Mobile 认证门。所有用户响应 `Cache-Control: no-store`，不接现有 edge cache。
- **限流**：复用现有 Worker 限流方式，已配置挑战 10/IP/分钟且 5/地址/分钟，兑换 30/IP/分钟且 10/challenge/分钟，鉴权写操作 60/user/分钟；所有用户请求先受 120/IP/分钟保护。`DELETE /auth/session` 仅受 120/IP 限流，不要求活跃会话、不计 60/user，以保留未知/已撤销 token 重复退出 204。请求所需的 USER_LIMIT_* binding 缺失时返回 503，不回退到内存限流。先做 body/格式检查和廉价限流再验签。平台限流用于防滥用，不作为全球严格计数或身份授权依据；配额可调，契约仅承诺 429/Retry-After。
- **清理**：在既有 Worker 增加定时维护，按 expires_at/held_until 索引分批删过期挑战、会话与旧名；每类单批最多 500 行，单轮最多 1500 行，下一轮继续。登录、鉴权、认领都自行判过期，定时任务延迟不影响正确性。不需要另部署清理服务。
- **日志**：记录 operation 路由模板、method、status、durationMs 与随机 requestId（也在 X-Request-Id 响应头返回）；内部异常仅记录固定 USER_INTERNAL_ERROR；不记录 Authorization、原始 token、签名、完整登录原文或原始请求 body。监测登录失败、429、D1 延迟/错误、用户名冲突，避免把钱包地址当日志标签。

实现影响范围包括新 users context 与包出口、server 路由/绑定/CORS/维护入口、独立迁移、领域与真实 D1 测试、架构文档，以及同事负责的原生签名/安全存储/页面接线。Web 不消费这些接口；现有 CORS 调整必须跑原有公开读与 builder 路由回归。此设计不要求改交易、金融读模型或现有通知表。

将来邀请、聊天、AI 各自新增业务表/用例，只引用稳定 `user_id`，不把新字段一直塞进 users。不提前实现其他数据库 adapter；遇到持续写入/查询瓶颈或真正复杂事务时，再按 ADR-0080 评估托管 PostgreSQL + Hyperdrive。

### 本地启动与交接

在此 worktree 根目录执行：

```sh
pnpm install --frozen-lockfile
pnpm -F server dev
# 端口冲突时：SIGLA_API_PORT=8887 pnpm -F server dev
```

`dev` 先分别执行本地 USER_DB 与现有 NOTIFICATION_DB 的 migration，再启动 API；重复执行不重建/清空表。SIWE origin 会跟随本地 API 端口。单独迁移可执行 `pnpm -F server users:migrate:local`。若使用 `cf:preview`，需先手动迁移两个库（通知库使用同配置下的 `wrangler d1 migrations apply NOTIFICATION_DB --local`）。本地状态只保存在本 worktree 的 `apps/server/.wrangler/`。

同事从 [openapi.yaml](./openapi.yaml) 接口文件和本文第 5 节登录时序开始对接。先验证登录闭环：POST challenge → 原生签署返回的完整原文 → POST session → GET /me；再接用户名、资料和关注。后端不提供私钥接口；现有 Mobile 原生钱包还需另行实现受限 personal_sign 确认与安全 token 存储。

testnet 已绑定专用库 `sigla-users-testnet`（`wrangler.jsonc` 顶层 `d1_databases`，binding `USER_DB`，`migrations_dir` 为 `migrations/users`）并应用 `0001_user_foundation.sql`（SIGLA-1629）。mainnet 绑专用库 `sigla-users-mainnet`，写在 `env.mainnet.d1_databases`（`d1_databases` 不被 env 继承，SIGLA-1722）；两个环境不得共用库，`apps/server/src/routes/users/userAuthConfig.test.ts` 守住这条及 origin/chainId 与共享样本一致。

迁移命令：testnet `pnpm -F server exec wrangler d1 migrations apply USER_DB --remote --env=""`，mainnet 换 `--env mainnet`。部署后用 `USER_SMOKE_PK=0x… node apps/server/scripts/users-smoke.mjs [--expiry]` 复验真实闭环（挑战→兑换→/me→退出、找回、多用户、重放、失效会话、错签、公开字段、限流、过期）。mainnet 上线前另查 5 个 USER_LIMIT_* binding 与每 5 分钟 cron、服务日志及备份/恢复方案。

首版没有引入新队列、事件总线、ORM、缓存层或未来功能的空表；这些能力继续按第 8 节的实际触发条件演进。

## 7. 验证与验收边界

[check_schema.py](./check_schema.py) 在内存 SQLite 执行实际 DDL/事务 SQL，覆盖唯一性、外键、登录重放/失败回滚、14/30 天边界、原主取回、冲突改名回滚和重复关注。运行：

```sh
python3 docs/api/user-foundation/check_schema.py
```

OpenAPI 需通过标准 3.1 校验器、所有 `$ref` 解析和请求/响应示例 schema 校验。文档验证不能证明已上线，SQLite 测试也不能替代 D1 驱动与并发验收。

首次实现验收（`62566bfc9` 的历史记录）：

- `contexts/users`：6 项领域/签名测试，覆盖规范 SIWE、地址校验、错误签名、环境/用途/时效、用户名/昵称规则、公开字段投影。
- `apps/server`：269 项回归全部通过，其中用户面 12 项真实 workerd/D1 测试覆盖一次消费、同地址并发、事务失败回滚、会话撤销/到期、抢名回滚/冷却、保留名取回/释放、资料、关注分页与 HTTP 边界。
- 生产与测试 TypeScript 检查、全仓源码覆盖检查、lint 与相关架构闸通过。
- 本地 `wrangler dev` 实际完成 15 个 API 操作，22 份成功/失败响应全部通过 OpenAPI JSON Schema 校验；真实 rate-limit binding 的第 6 次同地址挑战返回 429/Retry-After；两个本地库迁移、重复运行和 scheduled 入口验证成功。
- Testnet/mainnet Worker dry-run 均成功，仅构建产物，未发布。
- OpenAPI 3.1.1 校验、146 个引用解析；SQL 设计自检 10 项通过。临时 Python 校验环境未增加仓库依赖。

本轮 Review 修复已重跑 server / users 测试、两包生产与测试类型检查、lint、相关架构闸及 SQL 自检；新增回归覆盖公开读配置隔离、未知路由、无 body 写请求、CORS 方法/预检与昵称 Unicode 边界。本地 `pnpm -F server dev` 两库迁移检查和登录→改名→改昵称→公开读→退出冒烟通过。OpenAPI 本轮只重跑 YAML 与本地引用解析，未重跑完整 3.1 校验器、所有响应 schema 校验或 Worker 远端环境 dry-run。

`react-doctor --scope changed` 自动退回全仓扫描（本次无 React 改动），扫描报告 9 errors / 535 warnings，包括未修改的 uikit 编译兼容性与工具脚本问题；这项检查未通过，不作为后端通过证据。本次没有扩大范围修复前端或工具存量。server lint 另有一条现存 prediction 测试文件长度警告，新增代码无 lint error/warning。

2026-10-23 develop 整合验收：server 275 项、users 7 项与 SQL 自检 10 项全部通过；server / users 生产和测试类型检查、Mobile 类型检查、全仓类型覆盖审计、两包 lint 和相关架构闸通过。Mobile 代码与 `origin/develop` 一致；本地陈旧的 Expo 路由类型已用当前 Expo 生成器刷新，未修改路由源码。补齐 design-tokens 已声明的 `@types/node` 锁文件项后，frozen install 通过。React Doctor 因当前在 develop 退回全仓扫描，报告 10 errors / 1099 warnings，包含现有 uikit 与本地输出文件；这项仍未通过。未将本地整合视为部署或原生联调完成。

testnet 远端部署与真实闭环验收见 SIGLA-1629 收尾评论。未执行：mainnet 数据库创建/绑定/迁移/部署、云端负载与恢复演练、Mobile 真机原生确认/安全存储/钱包切换/退出联调。
账户删除/重新注册与公开昵称内容治理尚未实现，按文首的发布前未完成项另行决策和验收。本设计不预建恢复、封禁后台、多钱包、聊天、推荐码、AI、mini-app 或交易授权接口。

## 8. 扩展性：保持哪些边界，未来改哪些地方

目标是把变化限制在相关模块，让旧客户端与既有身份尽量稳定。这里的扩展路线是设计约束与触发条件，不是已经完成的基础设施，也不改变首版产品范围。

### 稳定身份与业务数据归属

业务关系只引用不可变 `user_id`，不使用钱包地址或 username 作新模块的业务外键。钱包地址用于首版登录证明，username 用于公开展示/发现；两者不向外扩散为业务主键。公开资料与私人认证数据继续使用独立投影。

将来新增能力，由新模块持有自己的表和迁移：例如邀请关系引用邀请人与被邀请人的 user_id，聊天成员引用 user_id，自动化任务保存所属 user_id。这些只是边界示例，首版不建对应表、字段、包或接口。其他模块不能直接 UPDATE 用户表，也不能依赖 users 的私有 repository/SQL 行；需要用户信息时，通过显式发布的最小查询能力取得 ID 或公开资料，批量场景提供批量查询。

模块内可按需使用 JOIN；跨模块的业务写入不能靠共享表隐式协作。首版 users 内的认证、资料和关注可以共用事务；只有出现独立规则、数据生命周期或运行负载时才再拆分，不按每个名词建一个微服务。

**多钱包不是当前模型的开关。** 当前 `users.wallet_address NOT NULL UNIQUE` 是有意落实一钱包一用户。将来若产品改为多钱包/其他登录身份，需要新增 identity 关系、回填现有映射、定义主钱包/解绑/恢复策略并迁移登录查询；稳定 user_id 能保住关注等关系，但不能自动解决两个现有用户的合并规则。无钱包注册同样属于产品与模型变更。

### 模块化单体与可替换的外部依赖

首版仍是一个部署单元。`application` 中按 auth/profile/follows 组织真实用例；`domain` 保留身份、命名、关系规则；HTTP、D1、验签库和 Cloudflare 配置在各自适配边界。只为当前真实的外部依赖建立接口，不为假想数据库或消息系统预建实现。

业务调用需要的是「原子完成登录兑换」「原子认领用户名」这样的能力，不能依赖 `D1.batch`、SQL 字符串或多次 CRUD 的调用顺序。登录验证完成后，下游用例接收受信的 userId 与所需业务输入，不处理原始 Bearer token，更不接收客户端自报的身份。

以后同一 API 壳可以挂载新的业务模块；某模块确有隔离需求时，再单独部署该模块并在 API 层保持原有路径。拆服务还需处理认证信任、超时、重试、可观测性和跨库一致性，不承诺「移动目录就拆完」。至少在这些要求出现前，模块间使用明确调用，不引入通用 domain-event 总线。

### Mobile 与服务端独立升级

Mobile 旧版本会持续访问服务端，兼容必须从第一版落地：

| 变化 | v1 处理约定 |
|---|---|
| 新增可选请求字段 | 先部署能接受它的服务端，再发布发送它的 Mobile；旧请求语义不变 |
| 新增普通响应字段 | 先更新服务端输出白名单/schema；旧 Mobile 校验已知字段、忽略额外字段 |
| 新增头像 ID | 先迁移数据库 CHECK 并更新服务端可选项，再发布客户端资源。响应 AvatarId 可扩展，旧端回退显示默认头像；提交可选项 AvatarChoice 独立定义，旧端改昵称时不把未知头像覆盖成默认值 |
| 新增错误码 | Mobile 按 HTTP 类别处理失败，未知 code 走通用失败；不解析文案，不自动重试或认为成功 |
| 改字段名/类型、改变身份含义、收紧已有合法输入 | 视为破坏性变更，保留旧行为并开 v2 或新接口，不在原 v1 路径原地替换 |
| 移除旧 API/字段 | 先通过版本使用数据与支持策略决定停用窗口，不能假设所有用户已升级 |

OpenAPI 中封闭的响应对象用于检查**当前服务端实际输出**，防止私有字段泄漏；它不是要求 Mobile 永远拒绝未知字段。实现时生成客户端应选择允许新增响应字段的解码方式，补一条真实客户端测试：给旧模型增加普通字段、新头像/错误码，确认仍可显示或安全失败。已知必需字段缺失/类型错误仍须拒绝；SIWE 原生签名和授权判断的严格校验不适用宽松解析。

App 新功能通过分步发布接入：先上线后端兼容能力，再发客户端，观察错误率再扩大使用。已有接口无需万能 capabilities 表或配置平台；真正出现灰度需求时，再为具体能力增加开关与回滚流程。能影响权限的开关必须由服务端执行，不能信任客户端版本号。

### 存储与负载如何演进

HTTP Worker 的扩展能力不能等同于数据库写入能力；单库吞吐、热点用户、索引和每请求查询量都需要实测。根据接口延迟、数据库耗时、读写行数、错误/排队与数据增长定位瓶颈，不用未经压测的用户数估算容量。

| 出现的证据/需求 | 优先演进方向 | 尽量保持稳定的部分 |
|---|---|---|
| 公开资料/列表读耗时明显 | 先减少查询和补合适索引；需要时为允许短暂滞后的公开读引入缓存/副本 | 用户 ID、业务用例和 Mobile API |
| 认证或改名正确性要求 | 主库与事务保持权威，不能用滞后缓存决定会话是否有效、用户名是否可认领 | 单次登录、撤销和唯一命名的不变量 |
| 有可靠重试要求的耗时工作 | 针对该任务引入持久任务状态和队列；用 task ID 去重，定义重试/失败恢复 | 普通登录/资料请求不被长任务拖住 |
| 大量实时连接或某模块资源独占 | 把该模块运行时单独设计/部署，控制其数据所有权和认证入口 | 用户身份、公开资料入口 |
| D1 写压力/复杂事务超出所需范围 | 评估托管 PostgreSQL + Hyperdrive，迁移用户存储适配器与数据 | API、user_id、领域规则和用例语义 |

D1 副本只扩展读取，写入仍送主库，不能作为写瓶颈的解决方案，见 [读取复制说明](https://developers.cloudflare.com/d1/best-practices/read-replication/)。Hyperdrive 可以连接 PostgreSQL，见 [官方连接文档](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/)；它不会自动迁移 D1 数据或 SQL。

数据库迁移不只是换连接串：当前 D1 batch、占名唯一约束、条件写和时间比较都需在目标库重新实现并跑同一组业务验收，尤其要验证目标库隔离级别下的并发。搬迁保留 user_id 与有效会话所需的数据，使用 expand → 回填/校验 → 切换 → contract；是否需要短暂停写按 ADR-0080 与当时体量决定，不提前承诺零停机，也不现在实现双写。

若未来采用 Cloudflare Queues，其默认投递可能重复，因此消费者必须幂等，见 [投递保证](https://developers.cloudflare.com/queues/reference/delivery-guarantees/)。数据库提交和发送队列之间也不是天然同一事务；必须按具体任务选择可恢复的持久任务表或 outbox 等机制，不能靠 `waitUntil` 或「先写库再发送一次」承诺可靠性。这是将来任务的设计要求，首版不预建任务平台或消息总线。

### 扩展时必须延续的验收

- 领域规则测试不依赖 Hono/Cloudflare；更换数据库时重跑同一组 repository 语义测试，并增加目标数据库的真实并发测试。
- 持续检查 OpenAPI 兼容差异和旧版客户端解析；破坏性变更需要明确版本方案，不能只通过服务器自身的类型检查。
- 数据库迁移从上一版本有数据的快照演练，核对 ID、关系、约束、会话与回滚/恢复路径。
- 拆模块前用接口耗时、查询成本和故障影响证明收益，再测试超时、重试与部分失败。

这些约定可以从首版建立，不增加业务表或运行组件。后续执行记录应写入对应实现票；本次仅完善设计契约，未创建 CI、队列、缓存、读副本或额外数据库。

## SIGLA-1687 交付补充

收藏与登录设备 API 的契约见 `openapi.yaml` 0.2.0；产品行为见 [Spec](./mobile-favorites-and-login-devices-spec.md)。用户库需依次追加 `0002_user_favorites.sql`、`0003_login_devices.sql`、`0004_session_connections.sql`，通知库追加根目录 `0002_login_device_subscriptions.sql`，之后部署 server → bot → Mobile。Bot DO schema V7 由 SDK 生命周期按迁移追加；旧 WS ticket 没有会话引用，升级后需重新申请。

Mobile 沿用推送的 App 安装标识。新会话兑换与安装登记同事务完成；已有会话恢复先补登记，再开推送。普通资料退出及重新登录保留既有推送；远程退出以独立的撤销代次阻断旧订阅，重新登录不自动恢复它们。远程撤销后保持该用户的 Routine 运行，已经交给 Expo/APNs 的消息无法召回。

此变更未部署 testnet/mainnet。iOS testnet 两安装闭环仍是发布门槛；本地 D1/DO 和原生编译通过不等于该闭环通过。`schema.sql` / `transactions.sql` 保留首版设计自检，扩展以运行时迁移及公开接口集成测试为准。
