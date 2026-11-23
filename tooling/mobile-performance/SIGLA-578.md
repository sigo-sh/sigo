# SIGLA-578 交易页展示生命周期证据

基线为 `101f6e40cc15516f8fe2b182f7beb5d59fbbfd5b`。本票把交易页的展示需求与业务需求分开：tab blur、sheet 展开、App inactive/background 时冻结展示订阅和通知；账户同步、已发请求恢复与 Perps Chase 按各自业务所有权继续。恢复展示只发布当前最新快照，市场身份切换仍由每条 flow 的 generation 隔离。

## 自动化证据

- 全仓测试覆盖真实 public Order Ticket、丢回执后的 cloid/非 cloid 恢复、Perps Chase runner、展示冻结/恢复及 A→B→A 晚到隔离。
- `useSpotOpenOrders` 的 registry 创建和 `getSnapshot` 不产生订阅；首个 `retain` 才启动底层流，最后一个 release 停止并删除 entry。回归同时覆盖中止 render 无泄漏，以及隐藏期业务同步继续但展示对象保持冻结。
- iOS export、全仓 typecheck/lint、架构闸和 React Doctor 均作为提交前闸执行。

## 固定回放

命令：

```sh
node tooling/mobile-performance/run.mjs /Users/ziyi/sigla-evidence/SIGLA-578/trade-final --trade
```

BTC 与 HYPE-USDC 均通过三段需求断言：可见时没有缺失的 market subscription，隐藏时没有残留 per-coin 展示 subscription，返回时没有缺失的 subscription。两份 `demand-comparison.json` 的 `missingVisible`、`retainedHidden`、`missingReturned` 均为空。

| 市场 | ticks | delivered | reconnect 后 recoveredMessages | errors |
|---|---:|---:|---:|---|
| BTC | 1200 | 8902 | 8190 | 0 |
| HYPE-USDC | 1200 | 9547 | 8835 | 0 |

该回放只替换外部输入，使用真实 native 页面、公开 Ticket、领域裁决和 transport；`/exchange` 被强制拒绝，不能当成真实资产写入证据。

## Testnet 原生生命周期

在固定为 testnet 的 iOS dev-client 上运行：

```sh
MAESTRO_CLI_NO_ANALYTICS=1 ~/.maestro/bin/maestro test \
  --test-output-dir /Users/ziyi/sigla-evidence/SIGLA-578/readonly-lifecycle-final \
  apps/mobile/.maestro/sigla-578-display-lifecycle.devclient.yaml
```

Perps 与 Spot 均实测 sheet 展开/关闭、Trade→Markets blur/返回、Safari background/foreground，流程全部通过。该轮只读：测试账户已有真实仓位与两个挂单，旧 Chase 手测流会先执行 Cancel All，因此没有拿用户现有订单冒险做写入。签名、action serialization 与 Terminate 行为本票未改；业务动作的生命周期由真实 runtime/public action 集成测试覆盖。

## 边界与偏差

- 不承诺 iOS 在 background 继续运行；只保证进入 background 时展示需求释放，恢复后按最新状态重建。
- Mobile 没有开放 Spot Chase；本票也没有新增入口。
- Review 中保留了 Perps/Spot 两份薄 React selection binding 与各 context 自有的 Ticket runtime 租约：前者避免让 React 进入 shared-kernel，后者避免跨 bounded context 共享业务所有权。集成测试虽长，但作为单个跨导航、AppState、公开 action 与 Chase 的自包含 harness 保留；后续可做纯结构拆分，不改变本票行为。
- 一个旧的 `markets-nav.devclient.yaml` 因现有 `market-row-BTC` accessibility selector 未命中而失败；屏幕上 BTC 行可见。本票改用专用只读 lifecycle flow 覆盖 AC，没有顺带修改该无关 selector。
- 本地 Node 25 的 experimental global localStorage 会干扰 jsdom，因此 Vitest 使用 `NODE_OPTIONS=--no-experimental-webstorage`；这不改变产品代码。

协议依据：Hyperliquid [WebSocket subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)、[timeouts and heartbeats](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/timeouts-and-heartbeats)、[oid/cloid order status](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid)、[Chase order](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types)、[TWAP](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-a-twap-order)。
