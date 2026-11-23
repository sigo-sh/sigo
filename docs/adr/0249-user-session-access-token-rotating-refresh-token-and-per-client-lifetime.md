---
status: accepted
date: 2026-11-06
supersedes: []
amends:
  - 0189-mobile-user-foundation-stable-identity-and-social-profile
superseded_by: []
amended_by: []
codified_in: []
---

# 0249. 用户会话凭据：短期 access token + 轮换 refresh token，寿命按客户端区分

Date: 2026-11-06

## Status

Accepted（PRD [SIGLA-2062](https://linear.app/forsigner/issue/SIGLA-2062) grilling 定案）。曳光弹 [SIGLA-2063](https://linear.app/forsigner/issue/SIGLA-2063) 落地凭据模型、`/auth/refresh`、mobile 存储与两壳共用的会话编排；重用检测与 60 秒宽限归 SIGLA-2065，mobile 闲置 90 天归 SIGLA-2066，statement 去掉时长归 SIGLA-2064，web / desktop 接入轮换并收口过渡形态归 SIGLA-2067（已落地，见 §7）。

修订 [ADR-0189](./0189-mobile-user-foundation-stable-identity-and-social-profile.md) §2（会话凭据与 statement 原文）与 [ADR-0207](./0207-paired-phone-signer-and-phone-sign-requests.md) §5（续期使用的凭据机制）。[ADR-0083](./0083-apps-server-standalone-hono-cross-origin-api.md) 不变：本变更只涉及非金融的用户会话，不影响 HL 交易授权；两者仍是独立的生命周期。

## Context

用户会话原先是一个固定 30 天的不透明 Bearer token：从登录那一刻起算，用得再勤也会在第 30 天失效，失效时没有提示，用户下次点 Bot / 通知 / 资料会被突然弹出的签名确认面打断。主流钱包、交易所、IM 都不让活跃用户感到登录失效。

同时，单一长期 Bearer token 一旦泄露，只要攻击者持续使用就永远不会过期，服务端也无从发现。签名的 statement 写着 `Sign in to Sigla for up to 30 days`，寿命一改就和实际行为不符。

没有存量用户（testnet 内测、mainnet 用户体系未开放），可以不做兼容与迁移。

## Decision

### 1. 凭据模型（所有客户端统一）

- 一个用户会话 = `user_sessions` 一行，会话 ID 稳定（即设备会话 ID）。同一时刻持有：一个当前 access token、一个当前 refresh token、最近一次被换掉的 refresh token 及换掉的时刻（宽限 / 重用判定用）。
- 两种 token 都是 32 字节随机数的 base64url（与原会话 token 同形），服务端只存 SHA-256 hash，从不存储或记录明文。每次请求查库验证，**不引入 JWT**，撤销立即生效。
- access token 有效期 **1 小时**，只在客户端会话 controller 的内存里；refresh token 由客户端存进系统安全存储（mobile Keychain `WHEN_UNLOCKED_THIS_DEVICE_ONLY`），持久化只存 refresh token 与非 secret 元数据（会话所属 API origin、钱包、userId、`sessionExpiresAt`）。
- `POST /auth/refresh { refreshToken }` 每用一次签发一对新的 access + refresh：旧 access 立即失效，旧 refresh 记为「上一个」。判定与写入在**同一个事务**里（D1 batch，见 §2），并发两次刷新同一个 refresh token 最多一次轮换成功，另一次按宽限 / 被盗规则处理。
- 其余所有需要鉴权的接口、Bot 的会话 RPC（`SessionRpc.verifySession`）只认 access token；refresh token 拿来调普通接口一律 401。`DELETE /auth/session` 用 access token 结束整个会话（所有 token）。
- 错误码：`SESSION_INVALID`（不存在 / 形状不对 / 已主动结束）、`SESSION_EXPIRED`（闲置过期或 web / desktop 会话到期）、`SESSION_COMPROMISED`（判定被盗、已撤销）。SIGLA-2063 只返回 `SESSION_INVALID`；`SESSION_COMPROMISED` 已随 SIGLA-2065 启用，`SESSION_EXPIRED` 已随 SIGLA-2066 启用（只在 `/auth/refresh`：会话未结束但已到期；同时命中被盗时以 `SESSION_COMPROMISED` 为准）。

### 2. 60 秒宽限与重用检测（SIGLA-2065 落地）

- 旧 refresh token 在被换掉后 60 秒内再次出现，视为网络重试（响应丢了），**再签发一对新的**并作废上一次签发、客户端没收到的那一对。讨论时说的是「返回同一对」，但服务端只存 hash、原样返回就得存明文，故改为再签一对，对用户效果相同。
- 旧 refresh token 在 60 秒之后再出现，或出现更早的 refresh token：同一事务里结束整个会话（记结束时间与原因），返回 `SESSION_COMPROMISED`，正主的新 token 一起失效。
- **取舍**：宽限防止网络重试把正常用户误判为被盗踢下线；代价是窗口内被盗的旧 token 也能刷新一次。窗口只有 60 秒，且下一次正主刷新会触发重用检测，攻击者最多多拿一个 1 小时的 access。
- **落地细节（SIGLA-2065）**：
  - 边界：换掉后 `< 60 秒` 为宽限，`≥ 60 秒` 判被盗。宽限窗口从原轮换时刻起算，宽限内再签不重置它、也不改「上一个」——窗口内再重试仍落宽限。
  - 「更早的 refresh token」要能认出所属会话，单靠「上一个」一列不够：新增 `user_session_retired_refresh_tokens`（只存摘要，外键随会话行级联删除），收录比「上一个」更早被换掉的、以及宽限里被作废、客户端没收到的那一枚。任一枚再出现即判被盗。代价是活会话每轮换一次多一行（mobile 约每活跃小时一行），随会话行清理。
  - **证据保留 30 天（review 修订）**：退役 refresh 与已结束（退出 / 撤销 / 被盗）的会话行都只留 30 天，由维护清理分批删除；判定本身也只认 30 天内退役的 refresh。退役超过 30 天的 refresh 再出现回 `SESSION_INVALID`，不再判被盗、不结束会话；结束超过 30 天的会话被删后，它的任一 refresh 同样回 `SESSION_INVALID`（正主不再看到「被盗退出」的原因）。**取舍**：不清理时活会话每轮换一次多一行、已结束会话永久留行，表无限增长；代价是 30 天前泄露、早已被换掉的 refresh 被重放时不再触发整条会话作废——它本身已无法换出 token，失去的只是「发现过一次重放」的信号。「上一个」那一列不受 30 天限制，仍按 60 秒宽限判定。
  - 原子性：一个 D1 batch（单事务）按「被盗 → 宽限 → 轮换」三组写入排列，被出示的 token 只可能命中一行的一种身份（当前 / 上一个 / 退役），三组条件互斥，后面的语句不会二次命中前面改过的行；不存在先读后写。
  - 已因被盗结束的会话，其任一 refresh（含正主手里最新那枚）再出现都回 `SESSION_COMPROMISED`，让正主也看到安全退出的原因；因其他原因结束的会话回 `SESSION_INVALID`。access token 在被盗结束后照常 401 `SESSION_INVALID`，客户端按「401 先刷新一次」拿到 `SESSION_COMPROMISED`。
  - 客户端：刷新收到 `SESSION_COMPROMISED` ⇒ 删本机凭据，`signed-out`、`signedOutReason = compromised`；不弹窗、不自动发起签名。
  - **轮换结果写回存储失败**：本机留着的是已被换掉的旧 refresh，冷启动（多半已过 60 秒）重放它会被判被盗、误报安全退出并作废会话。故写回失败时**删掉本机那枚旧 refresh**（按 token 条件删），内存里的新一对本次运行照常可用，下次轮换再写回；若进程在此之前结束，下次重启只是普通未登录。删也失败（存储整体不可用）则无能为力。
  - 客户端从不重放已换掉的 refresh：轮换在同一条会话上单飞，结果先写进活会话再放开，之后的刷新（含迟到的 401 触发的那次）出示的都是最新一枚。仍有一种误判无法在客户端消除：刷新请求已在服务端轮换、响应丢失，客户端 60 秒后才重试——这是宽限窗口的固有边界。

### 3. 寿命按客户端区分

- **mobile**：闲置过期。每次成功刷新把会话到期时间重设为「现在 + 90 天」，**不设绝对上限**——活跃用户永远不需要重新签名；丢在抽屉里的旧手机 90 天后自然失效。不设上限的理由：用户会话不授权交易与资金（交易授权是 HL agent，生命周期独立），长期有效的风险由轮换 + 重用检测 + 设备管理撤销兜底，绝对上限只会周期性地打断活跃用户。已随 SIGLA-2066 落地：钱包证明登录签发的会话（恒为 mobile）登录时即按「现在 + 90 天」起算，轮换与 60 秒宽限内再签都在同一条写入里按 `client` 顺延（web / desktop 不动）；客户端恢复时本机 `sessionExpiresAt` 已过就不发请求，直接 `signed-out(expired)` 并删本机记录。
- **web / desktop 设备会话**：凭据机制与 mobile 相同，但寿命上限仍是 HL 设备 agent 的 30 天有效期，刷新**不延长**到期时间；只有手机签名的待签请求续期（ADR-0207 §5）才延长。续期后同一会话的 refresh token 继续可用到新的到期时间。不做闲置续期：电脑会话活得比 agent 久会出现「已登录但不能交易」。
- 会话到期后 access 与 refresh 都失效。

### 4. 客户端编排（`contexts/users`，两壳共用）

- controller 内存持有 access token；`UserSessionStore` 端口只收 refresh token 与元数据，**从不收到 access token**。
- 恢复会话：读本机 refresh 记录，本地已过 `sessionExpiresAt` 直接 signed-out；否则调 `/auth/refresh`，成功后把新 refresh token 写回存储。临时失败（离线）按本机记录恢复，第一个请求时再刷新。
- access 过期（留 60 秒余量）先刷新再发请求；遇 401 先刷新一次再重试原请求一次。同一会话同一时刻只有一个刷新在途，并发请求共用结果。
- 写回存储前核对身份作用域（会话引用 + revision）：刷新途中切换了钱包 / 退出，结果不换上内存、不发布给新身份；新的一对**写回发起刷新时那条身份（钱包 A）自己的记录**，前提是该记录仍持有出示的那枚 refresh（已被退出 / 失效删掉就丢弃，不复活），**不撤销**——撤销会把 A 的会话一起结束，切回 A 时只能重新签名（review 修订，原为「作废并后台撤销」）。
- **refresh 的出示源是存储里最新的那枚**：每次刷新先重读本机记录，同一用户的 refresh 与内存里的不同（别的执行上下文已轮换）就采用它再刷新。web 同一浏览器的多个标签页各有一份 controller、共用一份 IndexedDB 设备会话：「读最新记录 → 刷新 → 写回」经 controller 依赖 `refreshLock`（壳用 `navigator.locks`）跨标签串行，恢复与轮换同序取锁（刷新锁在外、身份临界区在内）；否则 B 标签会出示 A 标签已换掉的 refresh，超过 60 秒即被误判被盗（review 修订）。mobile 单进程不注入锁。
- 会话外请求方（mobile 的 Bot / 推送 / 待签 / 策略）经 controller 现取 access（`readAccessToken`），401 后经 `refreshAfterRejection` 刷新一次（不循环）；刷新也被拒才结束会话。取用失败的分档与被拒后的收口两壳共用 `contexts/users` 的 `sessionAccessFailureOf` / `settleRejectedSession`：只有预期内的临时失败（离线 / 5xx / 503 / 429）与「期间换了身份」按会话仍在交回，其余错误原样抛出。

### 5. SIWE statement 去掉时长（SIGLA-2064 落地）

statement 改为 `Sign in to Sigla. No trading or fund access.`：服务端生成器、原生 Rust 策略常量、共享测试向量同步修改，旧原文不保留兼容。以后调整寿命策略不用再改原生签名策略。

### 6. 数据库

没有存量用户：USER_DB 迁移 `0002_session_rotation.sql` 直接重建 `user_sessions`（及引用它的 `user_session_connections`），不迁数据，旧 token 一律失效。列：`access_token_hash` / `access_expires_at` / `refresh_token_hash` / `previous_refresh_token_hash` / `refresh_rotated_at`，`expires_at` 沿用为会话到期、语义按 `client` 解释。结束原因随 SIGLA-2065 由迁移 `0003_session_reuse_detection.sql` 加列 `end_reason`（`signed_out` 本人退出 / `revoked` 设备管理、电脑会话、agent 撤销或顶替 / `compromised` 判被盗），与 `ended_at` 同时写；同一迁移新增退役 refresh 表（§2）。

### 7. 过渡形态（SIGLA-2063 → SIGLA-2067 已收口）

先扩展、后收口：SIGLA-2063 只把 mobile 接入轮换，web / desktop 扫码配对会话与 web 开发登录先只取 access token（配对会话 access 寿命 = 会话到期，续期一并延长；开发登录 access 实际 1 小时，过期即掉回登录弹窗）。SIGLA-2067 已删除：`UserSessionRecord` 的「只有 access token」分支、配对会话 access 寿命跟随会话、`renewComputer` 同步延 `access_expires_at`。服务端不再签发这种形态。

**收口后的 web / desktop 形态（SIGLA-2067）**：

- 配对兑换（`POST /pairings/:id/redeem`）与 SIWE 一样返回一对 token（access 1 小时），另带 `userId`；电脑端本机设备会话（IndexedDB，记录 `version: 2`）只存 refresh token、`userId` 与非 secret 元数据，旧的 `version: 1`（存 access token）读回即删、需重新扫码。开发登录同样只存 refresh token，页面开超过 1 小时静默刷新，不再掉回登录弹窗。
- 设备会话是 users 会话 controller 的存储：恢复时刷新、过期前轮换，轮换结果经存储写回同一条设备会话（含服务端给的 `sessionExpiresAt`，续期后随之延长）。电脑侧请求（待签、设备列表、续期、退出、会话通道、预测下单签名）都向 controller 现取 access，遇 401 先刷新一次再重试一次；刷新也被拒才按会话失效收口。
- 设备会话存储的改写以「最近一次写入意图」为底稿：refresh 写回与续期并发时，后一次不会用旧底稿把刚轮换出的 refresh token 盖回旧的（否则下次冷启动重放旧 refresh 会被判被盗）。
- 判被盗时 web / desktop 与 mobile 同口径提示「为了账户安全已退出登录」。

## Consequences

- 泄露的 access token 最多可用 1 小时；refresh token 一旦被重放即可被发现（SIGLA-2065），包括更早的 refresh token。
- 宽限窗口之外的网络重试（轮换已生效、响应丢失、客户端 60 秒后才重试）会被判被盗，正主需重新登录并看到安全退出提示。
- 每次冷启动多一次 `/auth/refresh` 往返；离线冷启动仍可进入 ready，第一个联网请求时补刷新。
- 远端 USER_DB 需在合并后手动 apply 迁移（CI 不跑 D1 迁移），已有会话全部失效，所有客户端重新登录一次。
- `apps/bot` 不感知：仍只拿 access token 经 `SessionRpc` 验证，拿不到 refresh token。

## Rejected Alternatives

- **JWT / 自包含 token**：撤销不即时，需要黑名单，抵消了自包含的好处；服务端本就每次查库。
- **绝对会话上限**：周期性打断活跃用户，而用户会话不授权资金，收益有限。
- **web / desktop 也闲置续期**：会话活过 HL agent 有效期，出现「已登录但不能交易」。
- **宽限窗口内返回同一对 token**：需要存明文，违反「只存 hash」。
