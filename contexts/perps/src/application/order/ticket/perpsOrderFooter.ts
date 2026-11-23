/**
 * Perps footer 每格值状态（ADR-0107 Addendum B4，SIGLA-964）——规则的唯一实现。
 *
 * 壳只按 `kind` 分支做格式化；「哪几格出现」仍归各壳设计稿（ADR-0117 / ADR-0061 Axis I）。
 */
import type BigNumber from "bignumber.js";

import type { FooterCell } from "@sigla/trading-kernel";

import {
  projectNetPosition,
  type NetPositionPreview,
} from "../../../domain/calculators/netPositionPreview";
import {
  isScale,
  isTrailingStop,
  isTwap,
  triggerSpec,
} from "../../../domain/calculators/orderDraftSelectors";
import type { Position } from "../../../domain/entities/Position";
import type { OrderDraft, OrderSide } from "../../../domain/value-objects/orderDraftTypes";
import type { OrderMarginEstimate } from "../../margin/MarginService";
import type { OrderFooterEstimate, OrderFooterMarginRequirementKind } from "./estimateOrderFooter";

export interface PerpsOrderTicketFooter {
  /** 当前账户快照下的成交后净仓；条件单 / 分批单明确估算成立的时点。 */
  readonly netPosition: {
    readonly timing: "fill" | "trigger" | "allFills";
    readonly result: FooterCell<NetPositionPreview>;
  };
  /** 下单后净持仓的预估强平价；本单零数量时回落当前仓权威强平价（SIGLA-964）。 */
  readonly liquidationPrice: FooterCell<BigNumber>;
  readonly orderValue: FooterCell<BigNumber>;
  /** `basis`：立即单 = 本单 Cost；条件单 / Trailing Stop = 估算值（条件市价单按 mark 名义额，SIGLA-1117）。 */
  readonly marginRequired: FooterCell<{
    readonly basis: OrderFooterMarginRequirementKind;
    readonly amount: BigNumber;
  }>;
  /** 吃档预估滑点比率（0.0002 = 0.02%）；只对立即执行的普通市价单适用。 */
  readonly slippage: FooterCell<BigNumber>;
  /** 同一 cost price 下的完整保证金估算，供确认页复用；不可估算为 null。 */
  readonly orderEstimate: OrderMarginEstimate | null;
}

export interface PerpsOrderFooterInput {
  readonly side: OrderSide;
  readonly draft: OrderDraft;
  readonly estimate: OrderFooterEstimate | null;
  /** 该侧裁决是否允许预览（无挡预览的 blocker）。 */
  readonly canPreview: boolean;
  /** 已连接钱包：cross 强平价需账户净值，未连接时 accountValue=0 算出的强平价无意义。 */
  readonly connected: boolean;
  /** 已收到账户快照（包括读取错误时保留的 cachedAccount）。 */
  readonly accountAvailable: boolean;
  /** 新净仓预览只认成功加载的账户；错误时的缓存只继续服务既有估算。 */
  readonly accountLoaded: boolean;
  readonly isTradingModeAuthoritative: boolean;
  /** 当前 basis 坍缩并对齐 lot 后，本单数量非有限或 ≤0。 */
  readonly orderSizeZero: boolean;
  readonly position: Position | undefined;
  /** 该侧吃档滑点比率；盘口 / mid / 量任一缺失为 null。 */
  readonly slippage: BigNumber | null;
}

const UNKNOWN = { kind: "unknown" } as const;
const NOT_APPLICABLE = { kind: "notApplicable" } as const;

function cell<T>(value: T | null): FooterCell<T> {
  return value === null ? NOT_APPLICABLE : { kind: "value", value };
}

function liquidationPrice(input: PerpsOrderFooterInput): FooterCell<BigNumber> {
  if (!input.connected) return UNKNOWN;
  if (input.orderSizeZero) {
    if (!input.accountAvailable) return UNKNOWN;
    // SIGLA-964 保留当前仓权威值；HL 快照 null = 当前仓无强平价。
    const { position } = input;
    return position === undefined || position.isFlat
      ? NOT_APPLICABLE
      : cell(position.liquidationPrice);
  }
  if (!input.isTradingModeAuthoritative || !input.canPreview || input.estimate === null)
    return UNKNOWN;
  // null = 下单后净仓归零 / 无解 / 无盘口（ADR-0101）。
  return cell(input.estimate[input.side].liquidationPrice);
}

export function resolvePerpsOrderFooter(input: PerpsOrderFooterInput): PerpsOrderTicketFooter {
  const { estimate, side } = input;
  const preview = input.canPreview ? estimate : null;
  const netPosition =
    input.accountLoaded &&
    input.isTradingModeAuthoritative &&
    !input.orderSizeZero &&
    preview !== null
      ? projectNetPosition(preview[side].orderEstimate.netSignedSize)
      : null;
  return {
    netPosition: {
      timing:
        isTwap(input.draft.tab) || isScale(input.draft.tab)
          ? "allFills"
          : triggerSpec(input.draft.tab) !== null || isTrailingStop(input.draft.tab)
            ? "trigger"
            : "fill",
      result: netPosition === null ? UNKNOWN : { kind: "value", value: netPosition },
    },
    liquidationPrice: liquidationPrice(input),
    // estimate 的 orderValue 为 null = 该订单类型不展示 Order Value。
    orderValue: input.orderSizeZero
      ? NOT_APPLICABLE
      : preview === null
        ? UNKNOWN
        : cell(preview.orderValue),
    // reduce-only 在平仓，不新占保证金（perps glossary）。
    marginRequired:
      input.draft.reduceOnly || input.orderSizeZero
        ? NOT_APPLICABLE
        : (input.connected && !input.isTradingModeAuthoritative) || preview === null
          ? UNKNOWN
          : {
              kind: "value",
              value: {
                basis: preview.marginRequirement.kind,
                amount: preview.marginRequirement[side],
              },
            },
    slippage:
      input.draft.tab !== "market"
        ? NOT_APPLICABLE
        : !input.canPreview || input.slippage === null
          ? UNKNOWN
          : { kind: "value", value: input.slippage },
    // 不过预览门：确认页只在可提交时读它，可提交必然可预览。
    orderEstimate:
      input.connected && !input.isTradingModeAuthoritative
        ? null
        : (estimate?.[side].orderEstimate ?? null),
  };
}
