/**
 * PlaceOrderVars — 下单写侧意图对象（Command / Action intent，ADR-0009）。
 *
 * limit / market / twap / scale / trigger / trailingStop 六形态：market 在提交层经 `computeMarketLimitPrice` 坍缩成 tif=FrontendMarket（IOC 语义）的 limit；
 * twap 走 HL `twapOrder` action（无 cloid / 无 builder，市价滑点执行）；
 * scale 走 HL `order` action（一次签名发 N 个带 cloid 的 limit 子单，阶梯由 `computeScaleLadder` 派生）。
 * 原住 ui/hooks/usePlaceOrder；作为意图对象归 domain，供 application 编排层
 * （OrderSubmission）与 ui 写 hook 共用，避免 application → ui 的反向依赖。
 */
import type { Cloid } from "@sigla/shared-kernel";

import type { Side, TimeInForce } from "../calculators/marketOrder";
import type { PerpMarket } from "../entities/PerpMarket";
import type { TrailingRetracement } from "./trailingStop";

export interface AttachedTpslLeg {
  readonly kind: "tp" | "sl";
  /** 触发价（mark price 基准）。 */
  readonly triggerPrice: string;
  /** 触发后挂出的限价；Market TP/SL 为保护限价。 */
  readonly limitPrice: string;
  readonly isMarket: boolean;
}

export type PlaceOrderVars =
  | {
      readonly kind: "limit";
      readonly market: PerpMarket;
      readonly side: Side;
      readonly size: string;
      readonly price: string;
      readonly tif: TimeInForce;
      readonly reduceOnly?: boolean;
      readonly attachedTpsl?: ReadonlyArray<AttachedTpslLeg>;
      /** 特殊客户端流程可提供可解码 cloid；普通订单仍由 OrderSession 分配。 */
      readonly cloid?: Cloid;
    }
  | {
      readonly kind: "market";
      readonly market: PerpMarket;
      readonly side: Side;
      readonly size: string;
      readonly slippageBps: number;
      readonly mid: string;
      readonly reduceOnly?: boolean;
      readonly attachedTpsl?: ReadonlyArray<AttachedTpslLeg>;
    }
  | {
      readonly kind: "twap";
      readonly market: PerpMarket;
      readonly side: Side;
      /** TWAP 总量（base coin）→ HL `s`。 */
      readonly size: string;
      /** 总时长（分钟，5–10080）→ HL `m`。 */
      readonly minutes: number;
      /** 子单时间随机化 → HL `t`。 */
      readonly randomize: boolean;
      readonly reduceOnly?: boolean;
      /** TWAP 激活条件；above 在提交评估时由可靠 mark 派生。 */
      readonly trigger?: { readonly price: string; readonly above: boolean };
      /** 当前 side 的单一价格边界：buy=max，sell=min。 */
      readonly priceBound?: string;
    }
  | {
      readonly kind: "scale";
      readonly market: PerpMarket;
      readonly side: Side;
      /** 分批总量（base coin）→ 由 computeScaleLadder 按 skew 拆成 N 个子单。 */
      readonly size: string;
      /** 子单数 N（串型整数，提交层经 computeScaleLadder 解析）。 */
      readonly totalOrders: string;
      /** 区间起价（串型）。 */
      readonly startPrice: string;
      /** 区间止价（串型）。 */
      readonly endPrice: string;
      /** Size Skew（末/首大小比，串型）。 */
      readonly sizeSkew: string;
      /** 子单 TIF（Gtc / Alo）。 */
      readonly tif: TimeInForce;
      readonly reduceOnly?: boolean;
    }
  | {
      /**
       * HL 原生 `trailingStop` action（与 `order` 并列的独立一支，服务端持有并追踪水位线）。
       * 契约判官 `.scratch/hl-trailing-stop/FINDINGS.md`（SIGLA-540）；官方文档未发布。
       * 只有 Market 一种执行方式（无 Trailing Stop Limit），故不带限价。
       */
      readonly kind: "trailingStop";
      readonly market: PerpMarket;
      readonly side: Side;
      readonly size: string;
      /** 回撤判别联合 → HL `retracement.pct` / `.px`。 */
      readonly retracement: TrailingRetracement;
      /** 激活价 → HL `activationPx`；未勾选 Activation Price 时为 null。 */
      readonly activationPrice: string | null;
      readonly reduceOnly?: boolean;
    }
  | {
      readonly kind: "trigger";
      readonly market: PerpMarket;
      readonly side: Side;
      readonly size: string;
      /** 触发价（基准 mark）→ HL `t.trigger.triggerPx`。 */
      readonly triggerPrice: string;
      /** 触发后挂出的限价：market 类 = 保护限价（triggerPx×(1±slip)）、limit 类 = 用户输入价。 */
      readonly limitPrice: string;
      /** 市价类（Stop/Take Market）→ HL `t.trigger.isMarket`。 */
      readonly isMarket: boolean;
      /** 止损 sl / 止盈 tp → HL `t.trigger.tpsl`。 */
      readonly tpsl: "sl" | "tp";
      readonly reduceOnly?: boolean;
    };

export interface ChaseOrderVars {
  readonly kind: "chase";
  readonly market: PerpMarket;
  readonly side: Side;
  readonly size: string;
  readonly reduceOnly?: boolean;
  readonly boundaryPrice: string | null;
}

export type OrderDraftVars = PlaceOrderVars | ChaseOrderVars;
