// 策略闸与用量口径认的 venue 无关写意图形状（SIG-87：domain 不再 import `venues/hl` 的协议，venue 协议反过来取这里的词）。

/** 方向。 */
export type OrderSide = "buy" | "sell";
/** 市价 / 限价。 */
export type OrderType = "market" | "limit";
/** 永续 / 现货。 */
export type MarketType = "perp" | "spot";
