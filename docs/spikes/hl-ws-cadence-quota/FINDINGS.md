# HL WS 推送节奏与订阅配额实测（SIG-61 · ADR-0324 stage 1）

关联：父票 SIG-50 · [ADR-0324](../../adr/0324-realtime-feed-freshness-contract.md) · 前序 [`account-ws-channels-FINDINGS.md`](../hyperliquid-builder/account-ws-channels-FINDINGS.md) / [`hl-ws-confirmed-subscription-loss`](../hl-ws-confirmed-subscription-loss/FINDINGS.md)

- 网络：**只测 testnet**（`wss://api.hyperliquid-testnet.xyz/ws`），2026-11-17 20:29–20:44 UTC，单机单出口 IP。
- 探针：`cadence.mjs`（节奏）、`quota.mjs`（配额 / 拒收回包，原生 WebSocket 看原始帧）、`sdk-rejects.mjs`（真 SDK `@nktkas/hyperliquid@0.33.1` 的 reject 文案）。
- 原始样本：`samples/`。`cadence-*.json` 的 `samples` 是每条订阅每一帧的到达时刻（相对 `startedAt` 的毫秒，本机时钟），`*.log` 是探针原样输出。

## 结论摘要

1. **用户维 channel 全是「~5s 周期快照 + 账户变化时追加推送」**，同一连接上所有用户维 channel 在同一毫秒成批到达。空闲账户 p50 5038ms / p95 5459ms / max 5801ms；活跃账户（testnet 上在跑的做市地址）因事件追加，p50 降到 ~1.9s，max 仍 ≤ 5.15s。`allDexsClearinghouseState`、`activeAssetData`、`twapStates` 与 `clearinghouseState` / `openOrders` / `spotState` 同批，节奏一致——~5s 复核成立。
2. **`allMids`（含 `dex` 参数）在 testnet 是 ~5s 周期快照**，空闲期内容不变也照推（`dex:"test"` 39/39 帧逐字相同）。**`activeAssetCtx`（perp 与 spot）~1s 周期**，内容不变也照推（spot `@1` 191/191 逐字相同）。
3. **文档写的三条按 IP 限额，testnet 一条都没触发**：单连接 60 个 unique user（假地址）、25 个真实地址、16 种用户维 channel 各 15 个 user、单连接 2226 个订阅、同 IP 12 条连接 × 5 user（共 60 user）——全部正常 ack、逐条都在推帧、无 error 帧、无断连。故「第 11 个 user 的回包原文」「哪些 channel 计入 user」「退订后多久释放名额」「多连接是否合并计数」在 testnet **无法观测**（见「偏差 / 未覆盖」）。
4. **非瞬时失败的真实回包**：服务端显式拒收是 `{"channel":"error","data":"<原因>: <请求体>"}`，连接不断；**订阅不存在的 coin 则服务端直接断整条连接（close 1006，无 error 帧）**，SDK 把它报成 `"WebSocket connection closed"`——`subscriptionFailure.ts` 判为瞬时，走 `retry=true`，而不是 `retry=false`。

## 1. 推送节奏（`cadence.mjs`，每轮 ≥200s）

两轮，同一套 10 条订阅，按 lane 分两条连接（同一连接上同名 channel 分不清）。间隔统计去掉了「订阅确认 → 首帧」与「首帧 → 第二帧」两段，只看稳态。

### 1a. 空闲账户 `0x…0001`（2026-11-17T20:40:53Z 起，200s）——`samples/cadence-idle-2026-11-17T20-40-53Z.json`

| channel（订阅） | 回包 channel 名 | 帧数 | p50 ms | p95 ms | min / max ms | 逐字同上一帧 | 判定 |
|---|---|---|---|---|---|---|---|
| `allDexsClearinghouseState` | 同名 | 41 | 5036 | 5458 | 4151 / 5799 | 0/40（含 `time`） | 周期 5s |
| `clearinghouseState` | 同名 | 41 | 5038 | 5459 | 4151 / 5801 | 0/40（含 `time`） | 周期 5s |
| `openOrders` | 同名 | 41 | 5038 | 5459 | 4151 / 5801 | 40/40 | 周期 5s |
| `spotState` | 同名 | 41 | 5038 | 5459 | 4151 / 5801 | 40/40 | 周期 5s |
| `activeAssetData(user, BTC)` | 同名 | 41 | 5037 | 5459 | 4151 / 5801 | 10/40 | 周期 5s |
| `twapStates` | 同名 | 41 | 5038 | 5459 | 4151 / 5801 | 40/40 | 周期 5s |
| `allMids` | `allMids` | 40 | 5042 | 5272 | 4318 / 5744 | 0/39 | 周期 5s |
| `allMids { dex: "test" }` | `allMids`（载荷带 `dex`） | 40 | 5034 | 5160 | 4341 / 5728 | 39/39 | 周期 5s |
| `activeAssetCtx(BTC)` | `activeAssetCtx` | 192 | 1039 | 1156 | 210 / 1925 | 23/191 | 周期 1s |
| `activeAssetCtx(@1)` | **`activeSpotAssetCtx`** | 192 | 1038 | 1152 | 187 / 1953 | 191/191 | 周期 1s |

### 1b. 活跃账户 `0x23c0…2aea`（testnet 做市地址，持 BTC/ETH 仓、有挂单；2026-11-17T20:29:46Z 起，210s）——`samples/cadence-active-2026-11-17T20-29-46Z.json`

| channel | 帧数 | p50 ms | p95 ms | min / max ms | 逐字同上一帧 |
|---|---|---|---|---|---|
| `allDexsClearinghouseState` | 96 | 1865 | 4212 | 79 / 5136 | 0/95 |
| `clearinghouseState` | 96 | 1887 | 4060 | 75 / 5148 | 0/95 |
| `openOrders` | 96 | 1886 | 4211 | 75 / 5148 | 73/95 |
| `spotState` | 96 | 1887 | 4211 | 75 / 5148 | 49/95 |
| `activeAssetData(user, BTC)` | 96 | 1887 | 4211 | 75 / 5148 | 15/95 |
| `twapStates` | 96 | 1886 | 4211 | 75 / 5140 | **95/95** |
| `allMids` / `allMids{dex:"test"}` | 42 / 42 | 5019 / 5010 | 5234 / 5129 | 4300 / 5857、4330 / 5850 | 0/41、41/41 |
| `activeAssetCtx(BTC)` / `(@1)` | 203 / 203 | 1036 / 1035 | 1216 / 1181 | 283 / 1967、304 / 1946 | 12/202、202/202 |

读法：

- 用户维 channel 帧数 96 ≈ 41 个周期帧 + ~55 个事件追加帧；6 条用户维 channel（`clearinghouseState` / `openOrders` / `spotState` / `allDexsClearinghouseState` / `activeAssetData` / `twapStates`）前 10 帧的同序号到达差最大 93ms（空闲账户 4ms），**成批推送**，所以 `twapStates` 没变化也跟着事件批推（95/95 逐字同上一帧）。
- 活跃账户最大间隔 5148ms 与空闲账户 5801ms 同量级：事件推送只会让间隔变短，**周期帧是间隔上界**。
- 所有 channel 首帧都**不带** `isSnapshot`（`[null, null, null]`），每帧都是全量快照，不是增量。
- 首帧到达（距 ack，`subAcks` 字段）：用户维与 `activeAssetCtx` 0–207ms，**即时补快照**；`allMids` 46–1905ms（空闲轮 46 / 137ms，活跃轮 1751 / 1905ms），**不保证即时补快照**，最坏要等到下一个周期 tick（≤ 一个周期）。冷订阅首帧 ≤ 一个周期，落在 `staleAfterMs` 之内。

### 1c. 节奏表建议值（kernel `channelCadence`，`staleAfterMs = ceil(2.4 × cadenceMs)`）

| channel 类型 | 建议 | staleAfterMs | 依据 |
|---|---|---|---|
| `clearinghouseState` / `openOrders` / `spotState` | `{ kind: "periodic", cadenceMs: 5000 }` | 12000 | 1a/1b，max 5801ms，余量 2.07× |
| `allDexsClearinghouseState` | `{ kind: "periodic", cadenceMs: 5000 }` | 12000 | 同批推送，max 5799ms |
| `activeAssetData` | `{ kind: "periodic", cadenceMs: 5000 }` | 12000 | 同批推送，max 5801ms |
| `twapStates` | `{ kind: "periodic", cadenceMs: 5000 }` | 12000 | 同批推送，max 5801ms；没有 TWAP 也照推 |
| `allMids`（含 `dex`） | `{ kind: "periodic", cadenceMs: 5000 }`（⚠️ 仅 testnet 实测） | 12000 | max 5857ms；mainnet 节奏未测，见「未覆盖」 |
| `activeAssetCtx`（perp）/ `activeSpotAssetCtx`（spot） | `{ kind: "periodic", cadenceMs: 2000 }` | 4800 | 实测周期 ~1s，但 max 1967ms；按 1000 算 staleAfterMs 2400 只剩 1.22× 余量，会误报 stale，故**建议按 2000 登记**（余量 2.44×，与 5s 档 2.07× 同量级） |

注意：节奏表若按**回包 channel 名**索引，spot 的 `activeAssetCtx` 回包名是 `activeSpotAssetCtx`；transport 若按**订阅 key**（订阅 `type`）计时则无此问题。

## 2. 订阅配额（`quota.mjs`）

文档（<https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits>，按 IP）：1000 订阅 / 10 unique user（user-specific 订阅）/ 10 连接。

| 测试 | 时间（UTC） | 做法 | 结果 | 样本 |
|---|---|---|---|---|
| A 单连接 unique user | 20:34:12 | `clearinghouseState` × 20 个假地址 | 20/20 ack（ack 225–282ms），无 error、无断连 | `samples/quota-users.log` |
| A' 同上加到 60 | 20:34:38 | × 60 个假地址，之后 12s 逐 user 数帧 | 60/60 ack；60 个 user **每个都推了 3 帧**（~5s 周期），没有「ack 了但静默不推」 | `samples/quota-users-60.log` |
| A'' 真实地址 | 20:37:13 | testnet `recentTrades` 收集的 25 个真实交易地址 | 25/25 ack，逐 user 12s 内 2–6 帧，无一静默 | `samples/quota-users-real.log` |
| B 逐 channel 口径 | 20:35:22 | 16 种带 `user` 的 channel，每种独立连接各订 15 个 user | 15 种全部 15/15 ack；`webData2` 第 1 个即被拒（`Error parsing JSON into valid websocket request`，testnet 已不认这个 type，与配额无关） | `samples/quota-channels.log` |
| D 第 1001 个订阅 | 20:37:48 / 20:38:22 | 单连接 `candle`（159 coin × 14 interval） | 第 996–1005 个逐个 ack；再推到 2226 个也全部 ack、0 error；超过 1000 后订用户维 channel 也 ack | `samples/quota-subs.log`、`samples/quota-subs-2226.log` |
| E 多连接同 IP | 20:39:03 | 同 IP 开 12 条连接（文档上限 10），每条订 5 个新 user（同 IP 共 60 user） | 12 条全部 open；60 个订阅全 ack；之后 12s 每条连接都收到 15 帧，无断连 | `samples/quota-multiconn.log` |
| SDK 客户端闸 | 20:39:59 | 真 SDK 逐个订 16 个 user | 第 16 个被 **SDK 本地**拒：`WebSocketRequestError: "Cannot track more than 15 total users."`，请求根本没发出 | `samples/sdk-rejects.log` |

结论：

- **testnet 不执行文档的三条 WS 限额**（至少到 60 user / 2226 订阅 / 12 连接）。因此「第 11 个 user 的回包原文」「哪些 channel 计入 user-specific」「退订后名额释放秒数」「多连接是否合并计数」在 testnet 观测不到；`quota.mjs` 的 `users` / `channels` / `subs` / `multiconn` 已能直接用于 mainnet 复测，原计划的「退订释放」用例因前提不成立已删掉，mainnet 复测时再按 A 的套路补。
- 次级源（非官方文档，仅供参考）：SDK 0.33.1 `_subscriptionManager.js` 注释称「the server rejects the excess without echoing the request」，并把本地闸设为 **15** 个 user（不是文档的 10）、1000 个订阅，**按连接**计。若 mainnet 真是「不回显的静默拒收」，客户端只会看到订阅 10s 超时（`Request timed out after 10000 ms`），走 `retry=false`。

### 2a. 配额本地上限建议（stage 2 配额子票）

- **unique user 取 10，订阅取 1000，不为多标签页打折**——维持 ADR-0324 §5 原判断。理由：
  1. testnet 拿不到任何越限行为，打折没有数据支撑；文档值是唯一判官。
  2. transport 只看得见本连接，多标签页同 IP 叠加在客户端本来就无法精确计数；真要防叠加只能靠服务端回包反应式处理。
  3. Sigla 一个标签页的稳态用量远低于上限：自身账户 1 个 user + vaults 按地址订阅（需另计）。
- 由于 mainnet 的超限形态未知（可能是静默不 ack），stage 2 的 transport 应把「用户维订阅 ack 超时」也当成可能的配额信号上报，而不只认 error 帧。
- mainnet 实测（本票「不做」）若需要，作为 stage 2 前置另开票：`quota.mjs users 12` / `channels 11` / `multiconn 3` 三条足以回答剩下的问题。

## 3. 非瞬时失败（`HyperliquidTransport.failChannel` 的 `retry=false` 分支）

### 3a. 服务端原始回包（`quota.mjs rejects`，2026-11-17T20:40:53Z）——`samples/quota-rejects.log`

每个 case 独立连接，之后再订一条合法 `allMids` 探活：

| 场景 | 原始回包 | 连接 |
|---|---|---|
| 重复订阅同一 key | `{"channel":"error","data":"Already subscribed: {\"type\":\"trades\",\"coin\":\"BTC\"}"}` | 存活 |
| 不存在的 `type` | `{"channel":"error","data":"Error parsing JSON into valid websocket request: {\"method\":\"subscribe\",\"subscription\":{\"type\":\"nopeChannel\"}}"}` | 存活 |
| 非法 `user`（`0x123`） | `{"channel":"error","data":"Error parsing JSON into valid websocket request: {…\"user\":\"0x123\"}}"}` | 存活 |
| 未订阅就退订 | `{"channel":"error","data":"Already unsubscribed: {\"type\":\"bbo\",\"coin\":\"ETH\"}"}` | 存活 |
| **不存在的 coin**（`l2Book NOPE_COIN`） | **无回包**，~220ms 后服务端关闭连接（close 1006，reason 空） | **断开** |

另：订阅回显会**规范化**——`clearinghouseState` / `openOrders` / `twapStates` 补 `"dex":""`，`spotState` 补 `"ignorePortfolioMargin":false`，`candle` 字段顺序变化（`samples/quota-users.log`、`samples/cadence-*.json` 的 `subAcks`）。按回显逐字匹配请求会匹配不上。

### 3b. 真 SDK 下的 reject 与 transport 分支（`sdk-rejects.mjs`，2026-11-17T20:39:59Z）——`samples/sdk-rejects.log`

| 场景 | SDK 抛出 | `subscriptionFailure.ts` 判定 |
|---|---|---|
| 不存在的 coin | `WebSocketRequestError: "WebSocket connection closed"`（1084ms） | **瞬时 ⇒ `retry=true`** |
| 非法 user 地址 | `ValidationError: "× Invalid length: Expected 42 but received 5 → at user"`（0ms，本地参数校验，未发请求） | `retry=false` |
| 第 16 个 user | `WebSocketRequestError: "Cannot track more than 15 total users."`（本地闸） | `retry=false` |
| 第 11 个 user | 成功（服务端不限，见 §2） | — |

**连坐实测**：同一 SDK 连接上 `l2Book(BTC)` 已确认后再订 `NOPE_COIN`——服务端断开整条连接，SDK 重连 1 次并重订已确认订阅；`l2Book(BTC)` 没有收到 `onError`，30s 内继续收到 6 帧。坏订阅因未确认，不在 SDK 的重订集合里。

对 stage 2 的含义（代码路径推断：实测只覆盖了 SDK 层的 1 次断连 + 重连，transport 层的反复退避重订未实跑，也未在 App 内端到端复现）：

- 「订阅不存在的 coin」在协议层是**断连**，SDK 层看起来与真断线一模一样，现行判据会走 `retry=true` 退避重订（1s→2s→…→30s 封顶，永不放弃）。每次重订都会让服务端再断一次**共享连接**，同连接的所有 channel 跟着重连一轮。App 内是否有路径会订到不存在的 coin（例如已下架 / 手输 coin 的路由），本票没查，按潜在风险交 stage 2。
- 真正落到 `retry=false` 的服务端拒收只有 `Already subscribed`（SDK 正常不会触发，见 `subscriptionFailure.ts` 关于超时孤儿订阅的注释）、`Error parsing JSON…`（SDK 本地校验通常先拦）、以及 SDK 本地限额 / 超时。

## 偏差 / 未覆盖

- **配额四问（第 11 个 user 的回包、user-specific 口径、退订释放秒数、多连接合并）在 testnet 无法回答**：testnet 不执行这些限额。票面「不做 mainnet」，故未去 mainnet 复测；`quota.mjs` 已准备好直接复跑。
- **`allMids` 节奏只在 testnet 测到 ~5s**。mainnet 的 `allMids` 可能按区块推送（本票未测）；节奏表若两网共用，按 5s 周期会把 mainnet 的「更快」当成正常，不会误报 stale，方向安全。
- `twapStates` 的样本账户都没有在跑的 TWAP；「有 TWAP 时是否额外按切片推送」未测，但周期帧是间隔上界这一点不受影响。
- 单机单出口 IP；测量期间本机是否另有 HL WS 连接未逐一排查。另外探针之间有一次重叠：`quota.mjs rejects`（20:40:53.481Z 起）跑在空闲账户 `cadence.mjs`（20:40:53.105Z 起，200s）期间，同 IP，且 rejects 的「不存在的 coin」case 让服务端断了它自己那条连接；cadence 的两条连接未受影响（无 close、帧间隔 max 5801ms）。由于 testnet 根本不执行限额，这些都不影响结论。
- **`retry=false` 的服务端回包没有经 SDK 走一遍**：§3a 的服务端 `channel:error` 原文来自原生 WebSocket 探针；SDK 层拿到的 `retry=false` 样本（`ValidationError`、15 user 本地闸）都是 SDK 本地产生的。SDK 的参数校验会先拦住非法参数，`Already subscribed` 只在超时孤儿订阅时才可能出现，本票没构造出能经 SDK 收到服务端 error 帧的用例。`sdk-rejects.mjs` 的 `branch()` 是 `isTransientSubscriptionFailure` 的手抄对照，逻辑一致，但没有直接调用运行时代码。
