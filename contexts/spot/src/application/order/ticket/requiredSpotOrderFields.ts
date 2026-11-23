/**
 * 按订单类型发布的必填字段视觉顺序（ADR-0107 Addendum B2 的领域事实，两壳共用）。
 * 提交尝试的 `focus` 取其中第一个仍为空的字段；空必填类问题在尝试前不亮。
 *
 * Chase 距离不在此列：留空按官方口径视为无上限（放行），不是「空必填」（见 `resolveChaseBoundary`）。
 */
import {
  isTwapDurationEmpty,
  type SpotOrderDraft,
  type SpotOrderIssueField,
} from "../SpotOrderAssessment";

function requiredSpotOrderFields(draft: SpotOrderDraft): ReadonlyArray<SpotOrderIssueField> {
  const fields: SpotOrderIssueField[] = [];
  if (draft.orderType === "limit") fields.push("price");
  if (draft.orderType === "scale") {
    fields.push("scaleStartPrice", "scaleEndPrice", "scaleOrders", "scaleSizeSkew");
  }
  fields.push("size");
  if (draft.orderType === "twap") {
    fields.push("twapDuration");
    if (draft.twapAdvancedEnabled) {
      fields.push("twapTriggerPrice", draft.side === "sell" ? "twapMinPrice" : "twapMaxPrice");
    }
  }
  return fields;
}

function isFieldEmpty(draft: SpotOrderDraft, field: SpotOrderIssueField): boolean {
  switch (field) {
    case "price":
      return draft.price === "";
    case "scaleStartPrice":
      return draft.scaleStartPrice === "";
    case "scaleEndPrice":
      return draft.scaleEndPrice === "";
    case "scaleOrders":
      return draft.scaleTotalOrders === "";
    case "scaleSizeSkew":
      return draft.scaleSizeSkew === "";
    // Chase 距离不在 `requiredSpotOrderFields` 的字段表里（留空=无上限），这里恒假只为满足 switch 穷尽。
    case "chaseDistance":
      return false;
    case "size":
      return (draft.orderBasis === "value" ? draft.valueInput : draft.sizeInput) === "";
    case "twapDuration":
      return isTwapDurationEmpty(draft);
    case "twapTriggerPrice":
      return draft.twapTriggerPrice === "";
    case "twapMaxPrice":
      return draft.twapMaxPrice === "";
    case "twapMinPrice":
      return draft.twapMinPrice === "";
  }
}

/** 当前订单类型视觉顺序中仍为空的必填字段。 */
export function emptyRequiredSpotOrderFields(
  draft: SpotOrderDraft,
): ReadonlyArray<SpotOrderIssueField> {
  return requiredSpotOrderFields(draft).filter((field) => isFieldEmpty(draft, field));
}
