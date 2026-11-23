# SIG-209 分钟行情观察点字段核对

2026-11-20 UTC，对 Hyperliquid mainnet `POST https://api.hyperliquid.xyz/info` 发了只读 `metaAndAssetCtxs` 和 `predictedFundings` 请求。以下是公开行情接口的瞬时样本。

| 字段 | BTC 样本 | 观察点口径 |
| --- | --- | --- |
| `openInterest` | `39914.11834` | BTC 数量。按当时标记价换算的名义 OI 约为 24.55 亿美元。 |
| `markPx` / `oraclePx` | `61500.0` / `61518.6` | 用二者的差除以 oracle 计算基差。 |
| `dayNtlVlm` | `5086954924.1687088013` | 24 小时 USD 名义成交额。 |

基础币 OI 的口径沿用仓库 Perps Ticker 将 `openInterest × markPx` 转为名义价值的实现。HL 文档区分 size 与 notional 两种 OI，`Ntl` 表示美元名义金额，`Px` 表示价格。[HL perp 资产上下文](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-perpetuals-asset-contexts-includes-mark-price-current-funding-open-interest-etc)、[OI 上限](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/hip-3-deployer-actions-1#open-interest-caps)、[字段命名](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/notation)、[mark 和 oracle 定义](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/robust-price-indices)

`predictedFundings` 仅覆盖主 perp DEX。响应按币返回平台对 `[venue, data]`，`data` 携带字符串 `fundingRate`、毫秒 `nextFundingTime`，实测另有可选的 `fundingIntervalHours`。本次 BTC 返回 HL 1 小时、Binance 和 Bybit 8 小时。全市场快照里两个外所都出现了 1、4、8 小时，Binance 也出现了缺周期的行。应按每条快照的周期做换算。缺外所周期返回未知，HL 按官方固定的 1 小时结算。[HL 预测费率](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-predicted-funding-rates-for-different-venues)、[HL 资金费](https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding)、[Binance 资金费参数](https://developers.binance.com/en/docs/catalog/core-trading-derivatives-trading-usd-s-m-futures/api/rest-api/market-data#tag/market-data/GET/fapi/v1/fundingInfo)、[Bybit 合约参数](https://bybit-exchange.github.io/docs/v5/market/instrument)

生产采集日期由 SIG-218 决定。回测报告以每个币和来源在 R2 实际留存的首条样本计算起点。外所费率能否参与某次判断还取决于该分钟是否有该平台的值和周期。
