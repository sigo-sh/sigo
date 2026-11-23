# SIG-204 突破挂单的 Hyperliquid testnet 实测

2026-11-19，UTC。使用专用测试账户和主 DEX 永续，在 testnet 用 HL SDK 签名提交约 16 USDC 的独立开仓触发单。各单用自己的 cloid，对账以交易所返回的 oid 连到 `orderStatus`、`historicalOrders` 和 `userFills`。撤单按 oid，平仓用 reduce-only IOC。

## 协议映射

- 独立开仓单使用 `grouping: "na"`、`r: false`、`t.trigger.tpsl: "sl"`。买入触发价在 mid 上方，卖出在下方。若提交前 mark 已越过触发价，策略按 spec §11.3 提交保护 IOC 或原限价 GTC。 [Exchange endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order) · [Order types](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types) · [Stop Market 与 Stop Limit](https://hyperliquid.gitbook.io/hyperliquid-docs/support/faq/trade-outcome-looks-incorrect/my-tp-sl-did-not-execute-correctly#stop-market-101)
- Stop Market 用 `isMarket: true`，保护价 `p` 为买入触发价 × 1.10 或卖出触发价 × 0.90，向保护区间内取整，和 Sigla 下单区独立 Stop Market 同口径。Stop Limit 用 `isMarket: false`，取用户限价为 `p`，买单向下、卖单向上取整。 [TP/SL](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/take-profit-and-stop-loss-orders-tp-sl) · [Tick and lot size](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size) · [现有滑点 policy](../../../packages/trading-kernel/CONTEXT.md)
- 独立开仓触发单受理回 `resting.oid`，挂单在 `orderStatus` 为 `open`、`isTrigger: true`。触发后状态和成交沿用原 oid。这个 oid 就是部署暂停撤单与记账使用的身份。 [Info endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid)

## 观察结果

| 币 / 单型 | 触发价 / 限价 / 数量 | 交易所结果 |
|---|---|---|
| BTC 多头 Stop Market | 62382 / 68620 / 0.00026 | oid `65594578332` 回 `resting`、`Price above 62382`，随后历史记录依次出现 `triggered`、`filled`。同 oid 在 11:55:06.990 以 62394 买入 0.00026 BTC，reduce-only 平仓 oid `65594597803`。 |
| ETH 空头 Stop Market | 1787.9 / 1609.2 / 0.009 | oid `65594840850` 回 `resting`、`Price below 1787.9`。同 oid 在 12:01:58.128 以 1787.2 卖出 0.009 ETH，账户仓位为 −0.009 ETH。reduce-only 平仓 oid `65594859939`。 |
| ETH 空头 Stop Market | 1755.3 / 1579.8 / 0.009 | oid `65594751463` 回 `resting`，按 oid 撤单回 `success`，回读 `canceled`。 |
| ETH 多头 Stop Limit | 1827.5 / 1809.2 / 0.009 | oid `65594752433` 回 `resting`、`Price above 1827.5`，按 oid 撤单回 `success`，回读 `canceled`。 |
| ETH 多头 Stop Limit | 1789.8 / 1771.9 / 0.009 | oid `65594993958` 在 12:06:04.265 进入 `triggered`。1771.9 的限价未成交，12:06:45.277 按同 oid 撤单。撤后记录为 `canceled`、`TriggerCondition: Triggered`、`isTrigger: false`、`tif: Gtc`，剩余数量仍为 0.009。 |

BTC 第一轮期间账户出现另一张市价开仓成交，故表内 BTC 的触发以本实验 oid 的历史与成交明细为准。随后在 ETH 上按本实验 oid 核对仓位和成交。最终全账户复查 `clearinghouseState`、`openOrders` 和 `frontendOpenOrders` 均无持仓或挂单。

实盘的成交价和时间来自 HL。回测与模拟的 K 线、跳空和同根处理见 [策略 spec §14.4](../../strategy/spec.md#144-动作)。本轮验证了 testnet 协议写入和查询，部署暂停的串联由应用层部署用例验证。

## 反手补验

22:20（北京时间），用 HL testnet ETH 做一次小额空转多。先卖出 0.0067 ETH，oid `65600261302`。挂 0.0134 ETH 非 reduce-only 买入 Stop Market，触发价 1795.8，保护价 1975.3，oid `65600262518`。挂单受理后仓位仍为 −0.0067 ETH。触发后原 oid 一笔成交 0.0134 ETH，成交价 1796.3，HL 给出 `Short > Long`，仓位变为 +0.0067 ETH。最后用 reduce-only IOC 平掉，oid `65600268682`。另一轮多转空的挂单确认原多仓保留，触发价在观察窗内未到，当轮撤单并平仓。最终复查三个账户查询均无仓位、无挂单。 [HL Info](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid)

2026-11-20 00:50 UTC，ETH 逐仓 3×，和部署的杠杆模式一致。先通过 `updateLeverage` 设置 `isCross: false`、`leverage: 3`，`activeAssetData` 回读为 `isolated`、3。以 1742.0 开多 0.0069 ETH，oid `65627562126`。挂非 reduce-only 的卖出 Stop Market 0.0138 ETH，触发价 1741.5、保护价 1567.4，oid `65627562798`。挂单受理后旧多仓仍为 0.0069 ETH。触发后同 oid 以 1740.0 一笔成交 0.0138 ETH，HL 记为 `Long > Short`，净空 −0.0069 ETH，`clearinghouseState` 显示新仓仍为逐仓 3×。最后以 reduce-only IOC 平仓，oid `65627568836`。三个最终账户查询各为 0。 [Update leverage](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#update-leverage) · [Active asset data](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#query-a-users-active-asset-data)

同日两次逐仓空转多未取得成交。一次查询超时，一次观察窗未触发，两轮均撤单和平仓并确认清空。逐仓实测覆盖 HL 真签名的一笔反手；旧仓先离场的改挂、超量减仓与补保护由部署用例覆盖。
