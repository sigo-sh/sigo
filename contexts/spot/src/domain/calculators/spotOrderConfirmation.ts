/**
 * 现货确认页 view model（ADR-0107 Addendum B4）：覆盖全部 `vars.kind`，生效 TIF、费率档、总量与
 * `Order Value` 都在这里定稿，壳按 `order.kind` 选行模板，只做格式化，不回读 vars / 草稿。
 *
 * 🔴 TIF 不是「用户选了什么」而是「这笔实际按什么生效」：
 * - limit / scale ⇒ 用户选的档
 * - market ⇒ 恒 Ioc（现货市价单在 HL 上就是一张带滑点保护价的 IOC 限价单，见 `resolveSpotMarketPrice`）
 * - chase ⇒ 恒 Alo（每条追价腿都是新的 post-only 单）
 * - twap ⇒ null（母单没有单一 TIF）
 */
import type BigNumber from "bignumber.js";

import { twapSizePerSuborder, type TwapSchedule } from "@sigla/trading-kernel";

import type { SpotMarket } from "../entities/SpotMarket";
import {
  summarizeSpotOrderFee,
  type SpotOrderConfirmationFee,
  type SpotOrderConfirmationFeeRates,
  type SpotOrderConfirmationTif,
} from "./spotOrderFee";

type Side = "buy" | "sell";
type Tif = "Gtc" | "Ioc" | "Alo";

/** 确认页读得到的下单意图形状（ticket 的 `SpotOrderTicketVars` 结构上满足它）。 */
export type SpotConfirmableVars =
  | {
      readonly kind: "limit";
      readonly market: SpotMarket;
      readonly side: Side;
      readonly size: string;
      readonly price: string;
      readonly tif: Tif;
    }
  | {
      readonly kind: "market";
      readonly market: SpotMarket;
      readonly side: Side;
      readonly size: string;
      readonly mid: string;
    }
  | {
      readonly kind: "scale";
      readonly market: SpotMarket;
      readonly side: Side;
      readonly totalChildSize: string;
      readonly startPrice: string;
      readonly endPrice: string;
      readonly totalOrders: string;
      readonly sizeSkew: string;
      readonly tif: Tif;
    }
  | {
      readonly kind: "twap";
      readonly market: SpotMarket;
      readonly side: Side;
      readonly size: string;
      readonly minutes: number;
      readonly randomize: boolean;
      readonly trigger?: { readonly price: string; readonly above: boolean };
      readonly priceBound?: string;
    }
  | {
      readonly kind: "chase";
      readonly market: SpotMarket;
      readonly side: Side;
      readonly size: string;
      readonly boundaryPrice: string | null;
    };

/** 订单类型专属确认行（5 种 `vars.kind` 判别联合）；价格都是会被签掉的那个数。 */
export type SpotOrderConfirmationOrder =
  | { readonly kind: "limit"; readonly price: string }
  | {
      readonly kind: "market";
      /** 预估成交参考价（mid）；仅展示，保护价仍由提交层按滑点坍缩。 */
      readonly referencePrice: string;
    }
  | {
      readonly kind: "scale";
      readonly startPrice: string;
      readonly endPrice: string;
      readonly totalOrders: string;
      readonly sizeSkew: string;
    }
  | {
      readonly kind: "twap";
      readonly minutes: number;
      /** 每子单量估值（客户端按调度估算，真实切片由 HL 决定）；与提交 `m` 同一份调度，非法 / 估不出为 null。 */
      readonly sizePerSuborder: BigNumber | null;
      readonly randomize: boolean;
      /** Advanced 触发条件（参考价 = mid）；未设为 null。 */
      readonly trigger: { readonly price: string; readonly above: boolean } | null;
      /** Advanced 价格边界（Buy=max / Sell=min）；未设为 null。 */
      readonly priceBound: { readonly kind: "max" | "min"; readonly value: string } | null;
    }
  | {
      readonly kind: "chase";
      /** 启动时一次性折出的边界价；null = 不设上限。 */
      readonly boundaryPrice: string | null;
    };

export interface SpotOrderConfirmation {
  readonly side: Side;
  readonly market: SpotMarket;
  readonly order: SpotOrderConfirmationOrder;
  /** 母单数量（base）；Scale 为逐腿 floor-to-lot 后的真实提交合计。 */
  readonly size: string;
  readonly tif: SpotOrderConfirmationTif;
  /** 订单名义价值；算不出时 undefined（确认页照实印 —）。 */
  readonly orderValue: BigNumber | undefined;
  readonly fee: SpotOrderConfirmationFee;
}

function orderOf(
  vars: SpotConfirmableVars,
  twapSchedule: TwapSchedule | null,
): SpotOrderConfirmationOrder {
  switch (vars.kind) {
    case "limit":
      return { kind: "limit", price: vars.price };
    case "market":
      return { kind: "market", referencePrice: vars.mid };
    case "scale":
      return {
        kind: "scale",
        startPrice: vars.startPrice,
        endPrice: vars.endPrice,
        totalOrders: vars.totalOrders,
        sizeSkew: vars.sizeSkew,
      };
    case "twap":
      return {
        kind: "twap",
        minutes: vars.minutes,
        sizePerSuborder: twapSizePerSuborder(twapSchedule),
        randomize: vars.randomize,
        trigger: vars.trigger ?? null,
        priceBound:
          vars.priceBound !== undefined
            ? { kind: vars.side === "buy" ? "max" : "min", value: vars.priceBound }
            : null,
      };
    case "chase":
      return { kind: "chase", boundaryPrice: vars.boundaryPrice };
  }
}

function tifOf(vars: SpotConfirmableVars): SpotOrderConfirmationTif {
  switch (vars.kind) {
    case "limit":
    case "scale":
      return vars.tif;
    case "market":
      return "Ioc";
    case "chase":
      return "Alo";
    case "twap":
      return null;
  }
}

export function summarizeSpotOrderConfirmation(input: {
  readonly vars: SpotConfirmableVars;
  readonly orderValue: BigNumber | null;
  readonly feeRates: SpotOrderConfirmationFeeRates | undefined;
  /** TWAP 调度（与提交 `m` 同源，即 assessment 已派生那份）；非 TWAP / 缺席 ⇒ null。 */
  readonly twapSchedule: TwapSchedule | null;
}): SpotOrderConfirmation {
  const { vars } = input;
  const tif = tifOf(vars);
  const orderValue = input.orderValue ?? undefined;
  return {
    side: vars.side,
    market: vars.market,
    order: orderOf(vars, input.twapSchedule),
    size: vars.kind === "scale" ? vars.totalChildSize : vars.size,
    tif,
    orderValue,
    fee: summarizeSpotOrderFee({ tif, orderValue, feeRates: input.feeRates }),
  };
}
