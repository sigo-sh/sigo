# Cloid `orderStatus` 可见延迟实测

关联：[#130](https://github.com/berthlab/berth/issues/130) · 父票
[#129](https://github.com/berthlab/berth/issues/129)

## 协议事实

- Hyperliquid `order` action 支持可选 128-bit hex cloid；一次 order action 可以批量携带多个订单。
  [Exchange endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order)
- `orderStatus` 接受 oid 或 cloid。找到时返回订单与细粒度状态；未找到时返回
  `unknownOid`。官方没有承诺 placement 到该查询可见之间的时延上界。
  [Info endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid)
- `orderStatus` 的 IP rate weight 是 2；REST 聚合额度是每 IP 每分钟 1200 weight。
  [Rate limits](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits)

因此 `unknownOid` 只能解释为“这次查询尚未找到”，不能证明原 placement 未提交。
Transport failure 是查询本身没有取得权威响应；`{status:"order", ...Rejected}` 是权威拒绝；
其它 `order` 状态证明该 cloid 对应的订单曾经存在。四者必须分开记录和分类。

## 实验方法

受控用例：
[`order-status-visibility.testnet-write.ts`](../../../apps/web/e2e/testnet-write/order-lifecycle/order-status-visibility.testnet-write.ts)

1. 用专用、可丢弃且有 testnet 资金的钱包连接 Sigla testnet。
2. 以远离盘口的 BTC GTC limit 制造 resting 单。
3. Playwright `route.fetch()` 把真实 placement 发给 testnet，同时截住响应；应用最终收到
   `timedout`，不会得到 `/exchange` ack。route 只放行恰好携带一个 cloid 的 `order` action；
   缺失/重复 cloid 会在请求发往上游前被安全门 abort。
4. 从唯一一次 order action 捕获原 cloid，自发送时刻起每 250ms 查询一次 `orderStatus`，最长
   10s。实验轮询频率是测量分辨率，不是生产恢复常数。
5. 每次样本记录发送时间、cloid、完整查询序列、首次可查询时间、最终权威状态及 exchange
   placement 次数。用例断言 placement 恰好一次。
6. 测量与清理解耦：`finally` 按 `orderStatus` 已知 oid → 被截断的真实 upstream ack oid →
   原 cloid 再查询的顺序取得 cleanup oid。任一来源可用即精确撤单；若三者都不能证明 oid，测试以
   `CLEANUP_FAILURE` 失败而不伪报已清理。禁止 Cancel All / Close All。

运行：

```bash
E2E_ALLOW_TESTNET_WRITE=1 \
E2E_TESTNET_WALLET_PRIVATE_KEY=0x... \
pnpm -C apps/web exec playwright test \
  -c playwright.testnet-write.config.ts \
  e2e/testnet-write/order-lifecycle/order-status-visibility.testnet-write.ts
```

完整证据作为 Playwright attachment `order-status-visibility.json` 保存；attachment 位于外层
`finally`，测量超时或清理失败也会保留截至失败点的完整查询序列。

## 最终结果：5 个样本完成（2026-08-12）

专用 funded testnet 钱包完成 5 次 BTC resting GTC limit 测量。每次 placement 都只发生一次，均先
返回 `unknownOid`，随后按原 cloid 查到 `open`，并按该样本 oid 精确撤单。测试结束后再次查询
`openOrders` 为 0。

| 样本 | 首次可查询延迟 | 查询次数 | placement | 清理 |
| --- | ---: | ---: | ---: | --- |
| 1 | 1185ms | 2 | 1 | 精确撤单成功 |
| 2 | 1208ms | 3 | 1 | 精确撤单成功 |
| 3 | 961ms | 3 | 1 | 精确撤单成功 |
| 4 | 977ms | 3 | 1 | 精确撤单成功 |
| 5 | 949ms | 3 | 1 | 精确撤单成功 |

观测范围为 949–1208ms；中位数 977ms，最坏值 1208ms。完整查询序列由 2026-08-12
02:17:12 UTC 的 Playwright attachment `order-status-visibility.json` 记录。通过命令：

```bash
E2E_ALLOW_TESTNET_WRITE=1 \
node --env-file=.env.local ../../node_modules/@playwright/test/cli.js test \
  -c playwright.testnet-write.config.ts \
  e2e/testnet-write/order-lifecycle/order-status-visibility.testnet-write.ts
```

## 生产恢复策略

由样本和官方 rate limit 共同约束：

- 相对 placement 的绝对查询时点：`0 / 500 / 1250 / 2500ms`。1250ms 覆盖最坏观测值，2500ms
  作为安全补查；它们不是把 250ms 测量分辨率原样搬进生产。
- 总 deadline：3000ms。调度等待和每次 `orderStatus` 都必须在同一绝对 deadline 内完成；请求永不
  settle 时也安全终止为 `unknown`。
- 最大查询并发：2，限制 Scale 多 child 的瞬时尖峰。
- `orderStatus` 每次固定计 2 weight。恢复在同一 app runtime 内跨提交共享 120 weight/min 的滑动
  窗口，只占 HL 1200 weight/min 总额度的 10%，至少保留 90% 给其它 REST 读取。
- 单个 5-child Scale 在全部 unresolved 的理论最坏值为 `5 × 4 × 2 = 40 weight`。更大 ladder 或
  并发提交耗尽恢复专用预算后不排队越过 deadline，未查询 child 保持 `unknown`，绝不重放 bulk。

局限：样本来自单 runner、单 testnet API 路径且仅覆盖 resting limit；不能把 1208ms 外推为
mainnet SLA。因此 deadline 后仍坚持 `unknown` 安全态，不把缺席误判为拒单。
