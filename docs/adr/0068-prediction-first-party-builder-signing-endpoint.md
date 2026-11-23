---
status: accepted
date: 2026-07-18
supersedes: []
amends: []
superseded_by: []
amended_by:
  - 0093-no-first-party-user-session-local-favorites-and-scoped-builder-relayer
codified_in: []
---

# Prediction gasless 授权：Sigla 引入第一方后端（CF Worker 签名端点），破「纯静态第三方客户端」定位

## Status

accepted（2026-07-18）。在 [ADR-0067](./0067-prediction-enable-trading-gate-and-sdk-risk-tiering.md)（下单前置门）之上，解决它落地时撞到的**硬闸**：门的两步「写」（deploy / approve 批）都要一把服务端凭据，而 ADR-0067 假设 Sigla 无后端。

**订正 ADR-0067 两处前提**（实读 `@polymarket/client@0.1.0-beta.17` 源码 + 官方文档，findings 见 [`.scratch/prediction-enable-trading/findings/gasless-authorization-research.md`](../../.scratch/prediction-enable-trading/findings/gasless-authorization-research.md)）：
1. **「无后端静态 SPA 就能跑门」错**——gasless 写硬要凭据（见背景）。
2. **「deploy 零签名」不完整**——beta.17 的 `createSecureClient` 已内联部署，须先签一次 L1 auth（`clients.ts:945`）。deploy 的 **relayer payload** 确无签名字段（ADR-0067 那句没错），但够到它之前要签 L1。⇒ 冷启动首单实际 = **2 次签名**（L1 auth + order），非票 06 预期的 1。

判官 = [docs.polymarket.com](https://docs.polymarket.com)（**非** HL 文档）。凡「文档不写、只 SDK 源码可知」的结论逐条标注来源。

> **部分 superseded by [ADR-0093](./0093-no-first-party-user-session-local-favorites-and-scoped-builder-relayer.md)**（2026-08-11）：不再用 Privy access token 或第一方 JWT 保护 Builder Relayer，也不建设用户 session。当前 Addendum 的 Privy 门是待 #124 安全替换的存量实现；在严格限域的 Relayer capability/proxy 落地前，禁止直接 fail-open。Builder secret 留服务端与 gasless 需要 Builder HMAC 的协议事实继续有效。

> 📌 **用途表述由 [ADR-0082](./0082-prediction-withdraw-two-step-single-signature.md) 扩展**：本端点服务的
> 不再只是「gasless **授权**」（deploy / approve），而是「gasless **钱包写动作**」——提现的 pUSD 转账
> 走的是**同一个端点、同一把密钥、同一条 relayer 路径**，**零代码改动**。本 ADR 的全部决策不受影响，
> 只是「它是干什么用的」这句话要跟上。

## 背景

ADR-0067 决策 3 把门的执行托给 `@polymarket/client`（beta，MIT），并假设整条路径跑在无后端的静态 SPA 里。实读 beta.17 证伪：

- **deploy 与 approve 批两条写路径都撞同一个 `invariant`**：`invariant(client.supportsGasless, 'Gasless transactions require a Relayer API Key or Builder API Key')`（`actions/gasless.ts:286`/`:384`）。
- `supportsGasless = apiKey?.supportGasless`，而 `apiKey` 只有两种构造（`authorization.ts`）：
  - `relayerApiKey({key, address})` —— 一把**明文密钥**，官方文档明写 **"Never expose your Relayer API Key in client-side code"**（[trading/gasless](https://docs.polymarket.com/trading/gasless)）。
  - `remoteBuilderSigning({url})` —— 打一个**我们自己的服务端端点**，每请求返 `POLY_BUILDER_*` HMAC 头。
- **不存在纯浏览器路径**：relayer **拒收未鉴权的 `WALLET-CREATE`**；官方所有模板都是全栈 Next.js（`Polymarket/privy-safe-builder-example` 的 `/api/polymarket/sign`）。「Builder credentials are stored server-side」是官方钦定形态。

⇒ **要做门的「写」，Sigla 必须有一个第一方服务端。** 这直接撞上 [CLAUDE.md](../../CLAUDE.md) 开篇「`app.hyperliquid.xyz` 第三方客户端」+「React-free 业务内核 + 两个可部署静态壳」的定位。本 ADR 是承认并限定这个例外的地方。

> **好消息**（缩小了例外面）：**门状态解析不需要这把凭据**——只有两个「写」需要。deploy 查是免鉴权 GET（relayer `/deployed`）；approve 缺口查走 SecureClient（仅 L1 签名）+ public RPC `eth_call`。故 ADR-0067 票 02 的读侧已在无后端下落地（commit `7e7dbe10`），本 ADR 只为那两个「写」引后端。

## 决策

### 1. 引入第一方后端，但**限定为一个签名端点**——定位是「受限例外」不是「转全栈」

Sigla 增加**唯一一个**服务端表面：`POST /api/builder/sign`，实现 SDK 的 `remoteBuilderSigning` 契约。**它只签、不代发**：`@polymarket/client` / relayer 调用仍**全在客户端**，只有「用 builder 密钥算的每请求 HMAC 签名」向这个端点讨。密钥留服务端、永不进 bundle。

**为什么不是全代理**（后端代发所有 relayer 请求）：那要把 deposit-wallet 部署 / approve 批 / gasless 编排整条搬上服务端，代码面翻数倍且偏离 SDK 钦定形态（`remoteBuilderSigning` 就是为「浏览器 app + 别泄密钥」设计的）。最小签名端点是 docs 背书的最小面。

**为什么不是明文 relayer key 进 bundle**：官方明文禁止（"Never expose … in client-side code"），且 builder 密钥是**组织级机密**——进 bundle = 泄漏给每个用户，任何人可盗用我们的 relay 配额 + 冒用我们的 builder 归因。

> **定位如实记**：本仓仍是「第三方客户端」——协议/撮合/资金仍全在 Polymarket，我们不托管任何用户资产、不做撮合。新增的服务端**只为一件事**：替客户端保管一把归因密钥并 HMAC 签名。它是「客户端 + 一把不能进浏览器的密钥」的最小补丁，不是「Sigla 变成有后端的应用」。**若哪天 Polymarket 给出纯客户端路径（如无鉴权 WALLET-CREATE、或客户端安全的 attestation），本决策应复议、退回无后端。**

### 2. 落点 = `apps/web` 前置 Worker 脚本，沿用 ADR-0064 双 Worker 拓扑

CF 现状（ADR-0064）：`apps/web` = Workers **Static Assets 纯静态**，双 Worker（`sigla-testnet` 默认 / `sigla-mainnet` = `env.mainnet`），一份 `wrangler.jsonc`，**无 Worker 脚本、无 `main`**。

- 加 **`apps/web/worker/index.ts`**：`/api/builder/sign` 走 Worker 逻辑，其余一律 `env.ASSETS.fetch(request)` 回落静态资源。
- `wrangler.jsonc` 加顶层 `"main": "./worker/index.ts"` + `assets.binding: "ASSETS"` + `"run_worker_first": ["/api/*"]`（否则 `not_found_handling: single-page-application` 会把 `/api/*` 吞成 SPA 壳）。双 env 共用该 Worker，`env.mainnet` 只覆写 `name`（同 ADR-0064 差异面）。
- **同源**：端点与 SPA 同域（`testnet.sigla.pro` / `sigla.pro`）⇒ CORS 同源即可防外站盗用（决策 3），且 SDK 的 `remoteBuilderSigning` 支持根相对路径 `"/api/builder/sign"`。

**为什么不翻 TanStack Start server 模式**：那把部署产物从静态 `dist/client` 改成 Start server build，动到整个 SPA-mode 前提 + `cf-postbuild` + assets-only 假设，blast radius 大得多。ADR-0064 刻意选了「静态、无 SSR」；前置 Worker 是对它扰动最小的加法。

### 3. 密钥是**运行时** secret，绝不走 Vite `define`；防滥用 MVP = CORS 同源 + 限流

- 🔴 **HMAC 密钥 = `wrangler secret`（Worker `env` 运行时绑定）**，**绝不进 `vite define` 白名单**——那条路把值 bake 进公开客户端 bundle（ADR-0064 §5：define 是构建期、公开）。这是本仓**首次**用 wrangler secret / Worker `env` 绑定。secret 名（建议 `POLY_BUILDER_SECRET` / `POLY_BUILDER_API_KEY` / `POLY_BUILDER_PASSPHRASE`）+ 注入是 ops 步（`wrangler secret put`，per-env）。
- **端点用我们的 builder 密钥签名 ⇒ 每次消耗 Unverified tier 100/天 relay 配额 + 归到我们 builder。** 现阶段防滥用 = **CORS 同源 + 基础限流**（够跑通票 03~06 + mainnet 冒烟）。**公开 launch 前硬化**：Privy 会话门控（Worker 验调用方 Privy token 才签）——记为跟进项，不在本期。

### 4. 用 **Builder API key**（非 Relayer API key）——一把凭据同时兑现授权 + 归因

两种凭据都能开 gasless；选 Builder key 因为：

- 它**同时**是 gasless 授权 + builder 归因（`isBuilderKey=true`）⇒ 一套机制两用，deploy/approve 的 relayer 归因随之免费兑现（与订单侧 `builderConfig.builderCode` 各管一条表面：relayer vs clob）。
- 它能用**我们的 builder signer 本地 L2 签名铸出**（`createBuilderApiKey` 要 L2 auth = signer+creds，`/auth/builder-api-key`），**不必网页会话**——ops 可脚本化（票 06 的 mint 脚本）。
- 形态 = `{key, secret, passphrase}`；HMAC-SHA256：`message = timestamp+method+path+(body??"")`，`key = base64decode(secret)`，输出 base64url（保留 padding）。**照 SDK `hmac.ts` 的 `buildHmacSignature` 逐字节复刻**（CF Worker 原生 `crypto.subtle` 即可，无需引包）。返 `POLY_BUILDER_{API_KEY,TIMESTAMP,PASSPHRASE,SIGNATURE}` 四字段（`authorization.ts` 的 `RemoteBuilderSigningResponseSchema`）。

订单侧的 `builderConfig.builderCode`（bytes32、公开、进 bundle）**不受影响**——那是链上归因标识、本就该公开（ADR-0067 订正正确），与本端点的机密 builder 密钥是两回事。

## Consequences

- **定位**：Sigla 从「纯静态第三方客户端」变为「静态客户端 + 一个第一方签名端点」。**受限例外**，非转全栈（决策 1 的红框）。CLAUDE.md 该加一句指针。
- **新 infra**：本仓**首个 Worker 脚本** + **首个 wrangler secret**。`apps/web/wrangler.jsonc` 加 `main`/`assets.binding`/`run_worker_first`；本地开发经 `wrangler dev`（`cf:preview` 已在）跑 Worker，`.dev.vars` 放 dev 密钥。
- **ops 依赖**（票 06 前必须）：铸 Builder API key（builder signer L2-auth）→ `wrangler secret put` 两 env + 本地 `.dev.vars`。**我不持 builder signer 私钥**——写 mint 脚本交 ops 跑。
- **安全**：MVP 防护 = CORS 同源 + 限流；**公开 launch 前硬化 Privy 会话门控**（跟进项）。密钥全程只在 Worker `env`，不落客户端。
- **testnet 债不变**（ADR-0067 决策 6）：CLOB 无 Amoy host ⇒ 写路径永久无 testnet，仍靠 mainnet 小额真钱冒烟。CF 侧「先 workers.dev 冒烟再绑域名」的闸（ADR-0064）叠加于此。
- **可逆性**：Polymarket 若给纯客户端路径 ⇒ 退回无后端（决策 1 红框）。选 Builder key 若不合用可改 Relayer key，但那把只授权、不归因，且更难本地铸。

## 刻意不做

- **后端全代理 relayer**（决策 1：只签不代发）· **明文 key 进 bundle**（官方禁止）· **TanStack Start server 模式**（决策 2：blast radius）。
- **Privy 会话门控**——本期 MVP 用 CORS + 限流，硬化留公开 launch 前（决策 3）。
- **把签名端点做成通用 API 网关**——它只干 `remoteBuilderSigning` 一件事，别长成第二个后端（YAGNI；真需要别的服务端能力时另起 ADR 评）。
- **动 HL 侧任何东西**——本端点只服务 prediction / Polymarket。

## Addendum（2026-07-22）：Privy 会话门控落地——决策 3 的「跟进项」到期兑现，并否掉「钉一把公钥」

**本文上面三处写着会话门控「不在本期」/「留公开 launch 前」（决策 3、Consequences 安全条、刻意不做条）——那个 launch 就是现在**（SIGLA-10 票 03，web 上 mainnet 生产）。以下订正它们，正文不改（保留当时的判断记录）。

**做了什么**：`POST /api/builder/sign` 在**同源 → 方法 → 限流**三道之后、**builder 密钥检查之前**加一道 Privy 会话门（`worker/index.ts` `rejectWithoutPrivySession`）。客户端经 SDK `remoteBuilderSigning({ headers })` 的 **thunk** 附 `Authorization: Bearer <privy access token>`（每请求现取 ⇒ token 过期自动换新）。

**为什么门排在密钥检查之前**：匿名调用方连「服务端配没配 builder 密钥」都探不到，且一步碰不到解析/签名。代价是「密钥未配 → 500」这条既有契约的用例要带一个有效会话才测得准——已照改，500 没有被门吞成 401（两者是两类错，不可混淆）。

🔴 **否掉「每个 env 钉一把 verification PEM」**（本 ADR 起草时的默认设想）：实测两个 Privy app 的 JWKS **各常驻 2 把 ES256 key**（`https://auth.privy.io/api/v1/apps/<id>/jwks.json`）⇒ 钉死单把，等 Privy 用另一把 kid 签 token 就是全站 401 风暴，且没有任何告警会提前说，只能靠重新部署救。改走 jose `createRemoteJWKSet`（自管 kid 选择 / 缓存 / 轮换重取），resolver 按 appId 缓存在 isolate 内。

**配置面**：只需 `PRIVY_APP_ID`——**公开值、非机密**，故进 `wrangler.jsonc` 的 `vars`（两个 env 各一份，且 wrangler 具名 env **不继承**顶层 `vars`，mainnet 必须重声明），不是 `wrangler secret`。**必须与该 env 构建期喂客户端的 `PRIVY_APP_ID` 同值**，否则 aud 对不上 = 全线 401。**缺失时返 500、绝不静默放行**——门自己没配好是服务端配置错，不是调用方没登录。

**仍未兑现**：`rateLimited` 依旧是 per-isolate best-effort（真限流仍需 DO/KV），这条硬化项**没**随本次一起结案。签名活路径的 mainnet 小额真钱冒烟归本期票 07，本 Addendum 不代它签字。

## Addendum（2026-08-11）：会话门退出目标架构，Relayer 边界独立收窄

[ADR-0093](./0093-no-first-party-user-session-local-favorites-and-scoped-builder-relayer.md) 已否决“为了 Builder Relayer 建通用用户 session”。Prediction CLOB 下单只用公开 `builderCode`，不经过本端点；gasless deploy/approve/withdraw 需要的是 builder-level HMAC，不要求 Privy。

实现迁移见 [#124](https://github.com/berthlab/berth/issues/124)：优先把通用 `{method,path,body}` 远程签名器收窄成服务端 Relayer proxy/capability，验证允许操作与动作已有的钱包签名，并单独约束无签名的 deterministic deploy。**本 Addendum 是目标边界，不授权先删 `privySessionGate`**；安全替代完成前继续 fail-closed。
