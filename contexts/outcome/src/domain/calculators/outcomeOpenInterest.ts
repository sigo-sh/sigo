import BigNumber from "bignumber.js";

/**
 * 一个可交易 outcome token 侧（Yes 或 No）在未平仓名义额里的两项输入。
 *
 * `circulatingSupply` 是该侧已铸出的 share 数、`markPx` 是该侧标记价（0~1）——两项都取自
 * HL `spotMetaAndAssetCtxs` 的 outcome ctx，不是 `allMids`。
 */
export interface OutcomeOpenInterestSide {
  readonly circulatingSupply: BigNumber;
  readonly markPx: BigNumber;
}

/**
 * 未平仓名义额（官方 CoinSelector outcome tab 的 `Open Interest` 列）。
 *
 * 口径 = **每一侧** `circulatingSupply × markPx` 后合计，Yes / No 两侧都算。
 * HL wire 上 outcome ctx **没有** `openInterest` 字段（官方也是自己乘的），别去找。
 *
 * 2026-08-29 对拍官方 testnet：`NFL Preseason W3: ATL v MIA` 431.00 / UI $431；
 * `SEA v KC` 370.00 / UI $370；`World Cup: Saudi Arabia vs Uruguay` 17,881 / UI $17,883；
 * `2026 World Cup champion` 44,789 / UI $44,847（差值为 30s 轮询窗口内的自然漂移）。
 *
 * 哪些腿进这个集合由调用方决定：question 侧是「未结算的 named 腿 + fallback 腿」，
 * 少算 fallback 会系统性偏低（Saudi/Uruguay 少 50）。
 */
export function outcomeOpenInterest(sides: ReadonlyArray<OutcomeOpenInterestSide>): BigNumber {
  return sides.reduce(
    (total, side) => total.plus(side.circulatingSupply.multipliedBy(side.markPx)),
    new BigNumber(0),
  );
}
