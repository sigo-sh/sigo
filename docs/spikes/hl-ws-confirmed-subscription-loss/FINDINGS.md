# 已确认的 WS 订阅被 SDK 静默丢弃（SIGLA-1441）

关联：[SIGLA-1441](https://linear.app/forsigner/issue/SIGLA-1441) · 前序 [SIGLA-702](https://linear.app/forsigner/issue/SIGLA-702) / [SIGLA-1115](https://linear.app/forsigner/issue/SIGLA-1115)

## 结论摘要

1. **不是健康判据误报，是账户订阅真断（机制已复现；2026-10-15 原现场的触发属推断，见「未覆盖」）。** `spotState` 协议层仍是约 5s 一帧的定时全量快照，空闲时也推（内容逐字相同照推）。30s 静默阈值有 5 倍余量，判据本身没问题。
2. **断因：** 重连后 SDK（`@nktkas/hyperliquid` 0.33.1）会对已确认的订阅逐条重订。若某条重订在活 socket 上被拒或超时（默认 10s），SDK 会移除这条订阅的 listener，**只通过 `subscribe(..., options).onError` 通知一次**，之后不再投递任何帧（SDK `WebSocketTransport.subscribe` 文档原文：*"After the callback fires, the subscription is removed and no further events or errors follow."*）。仓内全部约 50 处订阅调用点都没传 `options`，所以 `HyperliquidTransport` 一直认为这条 channel 还是 `open`：没有帧、没有错误、也不重订，成了僵尸。账户 feed 30s 后判断流，然后**永久** 60s HTTP 轮询。
3. **为什么偏偏是账户 channel：** 用户维 channel（spotState / clearinghouseState / openOrders / userFills …）的 ack 是整批返回的，明显慢于行情 channel。下面实测有一轮 testnet 用户维 ack 达 6.9s，冷连接单条 mainnet spotState ack 也有 4.8s，已接近 10s 超时；行情 channel 全部 <1s。所以重连时更容易出现“行情重订成功、账户重订超时”——正对应票面现场“盘口实时、isStreamLive=false”。

## 实验证据（2026-11-03，只读，单连接）

### spotState 帧间隔（`spotstate-interval.mjs`，75s）

| 网络 | 地址 | 帧数 | 中位间隔 | min / max | 逐字同上一帧 |
|---|---|---|---|---|---|
| mainnet | HLP vault `0xdfc2…f303`（无现货余额） | 15 | 5062ms | 4494 / 5935 | 14/14 |
| mainnet | `0x…0001`（6 行余额） | 15 | 5065ms | 4495 / 5928 | 14/14 |
| testnet | `0x…0001`（5 行余额） | 16 | 5078ms | 824* / 5643 | 15/15 |
| testnet | `0xa150…b0a0`（无余额） | 16 | 5077ms | 761* / 5643 | 15/15 |

\* ack 后的首个间隔。空闲账户、空余额账户都照推，与 SIGLA-702（2026-09）的结论一致。

### App 内帧 tap（web dev，本分支，testnet，`DEV_AUTO_AUTH=1` 账户 `0x7FEA…d824`，Spot PURR/USDC）

`__hlTap.clear()` 后 35s：`spotState:<addr>` 7 帧，中位间隔 4988ms（最小 1715ms、最大 5058ms）；`clearinghouseState` / `openOrders` / `openOrders:ALL_DEXS` / `twapStates` / `allDexsClearinghouseState` 同为 7 帧，`l2Book:PURR/USDC` 7 帧。console 中没有 `spotState subscription failed`。这说明修复后的转发路径在真实装配下工作正常。

### 僵尸复现（`zombie-resubscribe.mjs`，真 SDK + testnet）

确认 `spotState` + `l2Book(BTC)` 两条订阅后调用 `socket.reconnect()`，并吞掉一次 `spotState` 重订报文（服务器收不到，也就永远不 ack，等价于 ack 慢于 10s）：

- 不传 `onError`：重连后 `l2Book` 帧数从 3 涨到 11，`spotState` 停在 4，此后 40s 没有新帧，也没有任何错误。
- 传 `onError`：吞报文 10s 后收到 `spotState onError → Request timed out after 10000 ms`，这是唯一的信号；此后 `spotState` 帧数停在 3、再无帧，证实 SDK 文档「回调后订阅即被移除」。

### 批量重订 ack 延迟（`resubscribe-ack-latency.mjs`，每网 5 轮 × 15 条订阅）

| channel 类 | mainnet ms | testnet ms |
|---|---|---|
| 行情（allMids / l2Book / trades / bbo / activeAssetCtx / spotAssetCtxs） | 219–831 | 205–456 |
| 用户维（spotState / clearinghouseState / openOrders / userFills / webData3 / twapStates / userFundings / ledger / notification） | 644–1317 | 698–**6897** |

用户维 channel 在每一轮里都几乎同一毫秒一起 ack，看起来服务端是成批处理的，尾部延迟由这一批决定。

## 官方文档

- [WebSocket Subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)：`spotState` 是用户订阅，`l2Book` 是市场订阅，两者是不同 channel。文档没有承诺推帧周期，上面的 ~5s 是实测值。
- [Timeouts and heartbeats](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/timeouts-and-heartbeats)：连接级保活只能说明连接活着，不能说明某条 channel 还在推帧。这也是为什么盘口活着不能当账户流健康的反证。

## 修复落点

- `HyperliquidTransport`：`OpenSubscription` 改为 `(emit, options)`。`options.onError` 收到“已确认订阅丢失”后，作废当前这一代订阅，通知全部 errorHandler，再按与 SIGLA-1115 相同的退避（1s 起翻倍，封顶 30s）重 open；连接被永久终止（`WebSocket connection permanently terminated`）时只通知、不重试。
- `HlRawBookSource`：原先自己把 `{ onError: rejected }` 交给 SDK，绕过了 transport，导致共用 `l2Book:<coin>` 的其它消费者收不到丢失信号。现在改为转交 transport 的 `options`，`rejected` 仍是 transport 的 errorHandler，由 transport 扇出调用，行为不变。
- `ChannelSpec.open` / 直连 `transport.shared` 的调用点：都把 `options` 原样作为 SDK 第三参传下去。
- `FakeSubscriptionClient`：方法调用如果没带 `options.onError` 就直接抛错，19 个集成测试文件因此都兼作漏传护栏；`failConfirmed` 按 SDK 语义先摘 listener 再报错。
- 账户 feed 不用改：errorHandler 收到错误当场切 HTTP（不必等 30s 看门狗），transport 重订成功后第一帧到达时恢复 live。

## perps `useAccountStream` 核查

- 同一机制、同一修复：perps 的 `clearinghouseState` / `spotState`（`subscribeAccountSummary`）、`openOrders`、`userFills`、`userFundings`、`twapStates` 都走 `transport.shared` / `ChannelSpec`，修复前同样会变僵尸，现在同样会自愈。
- perps 的健康判据（12s `STALE_MS`、4s 检查）本身没错：clearinghouseState / openOrders 都是约 5s 一帧（同上实测，两者与 spotState 同批下发）。
- 🔴 判据有一处会掩盖故障：只要 clearinghouseState **或** openOrders 任一条有 tick，就判健康。修复前，如果 clearinghouseState 僵死而 openOrders 活着，判健康就会关掉 HTTP 轮询，账户摘要（保证金 / 仓位）就静默停在旧值。修复后僵尸会在退避窗口（≤30s）内自愈，掩盖窗口有了上界。是否改成逐 channel 判活，本票不扩，留给大佬定。
- 事件流（userFills / userFundings）没有周期帧，看门狗看不见它们断了；修复后它们也会走 transport 的丢失 → 重订路径，重订后的首帧是 `isSnapshot` 快照，现有 `mergeFills` 能正确并入。

## 未覆盖

- 没有在 iOS 模拟器内采集：`window.__hlTap` 只在 web DEV 暴露，mobile 没有采集口；而且采集当日机器负载约 634，有 9 个会话并行。App 内采集改在 web dev 上做（见上），协议层另用 node 探针在 mainnet / testnet 真网实测。
- 原现场的 native `demand.data` 前后台、retain/release 时序没有重建。未实测到 >10s 的 ack，最大是 6.9s；原现场是否就是 ack 超时（而不是被拒或其它重连时序）属于推断。修复覆盖 SDK 文档列出的全部「已确认订阅丢失」路径，与原现场具体是哪一条无关。
