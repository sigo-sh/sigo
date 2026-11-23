/**
 * `openOrders` / `frontendOpenOrders` 的 `dex` 参数全 DEX 哨兵值（SIGLA-1290）。
 *
 * 官方 info/WS 文档只写明 `dex` 省略 = 第一个 perp DEX，没有「全部 DEX」的文档化取值。
 * 官方前端 bundle（app.hyperliquid-testnet.xyz，2026-10-09）对 `openOrders` WS 订阅与
 * `twapStates` 订阅都传 `dex: "ALL_DEXS"`；testnet 实测该值被服务端接受（见
 * docs/spikes/hl-open-orders-all-dexs/FINDINGS.md）。与 `usePerpsOpenPositions` 用的
 * `allDexsClearinghouseState`（一条独立订阅方法，无需传参）不同构——`openOrders` /
 * `frontendOpenOrders` 没有对应的 all-dex 方法变体，只能靠这个未文档化的哨兵值。
 */
export const ALL_DEXS = "ALL_DEXS";
