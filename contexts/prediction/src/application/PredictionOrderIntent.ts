/**
 * PredictionOrderIntent —— 下单草稿的诚实出口，也是 `PredictionOrderSession` 的写入语言。
 *
 * 字段对齐 CLOB 线格式：limit = price + size + GTC；market buy = amount。它属于 application，
 * 因为 headless 负责编辑草稿，而 application 聚合与 infrastructure 写端都要消费最终意图；放在
 * headless 会让 React-free 层反向依赖 React 层。
 */
import type BigNumber from "bignumber.js";

export type PredictionOrderIntent =
  | {
      readonly kind: "limit";
      readonly tokenId: string;
      readonly side: "BUY";
      /** 挂单价（$/share，已对齐 tick 网格）。 */
      readonly price: BigNumber;
      /** 股数。 */
      readonly size: BigNumber;
      /** Expiration = Never → GTC。 */
      readonly orderType: "GTC";
    }
  | {
      readonly kind: "market";
      readonly tokenId: string;
      readonly side: "BUY";
      /** buy 的原生单位 = 要花掉的 pUSD 金额。 */
      readonly amount: BigNumber;
    };
