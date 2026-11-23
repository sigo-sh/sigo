/**
 * 按 tab 发布的必填字段视觉顺序（ADR-0107 Addendum B2 的领域事实，两壳共用）。
 * 提交尝试的 `focus` 取其中第一个仍为空的字段；空必填类问题在尝试前不亮。
 *
 * Chase 距离不在此列：留空按官方口径视为无上限（放行），不是「空必填」（见 `resolveChaseBoundary`）。
 */
import {
  isScale,
  isTrailingStop,
  isTwap,
  needsLimitPrice,
  needsTriggerPrice,
} from "../../../domain/calculators/orderDraftSelectors";
import type { OrderDraft } from "../../../domain/value-objects/orderDraftTypes";
import type { OrderDraftIssueField } from "../../../domain/value-objects/orderIssue";
import { hasOrderSizeInput } from "../submit/OrderSubmission";

function requiredOrderFields(draft: OrderDraft): ReadonlyArray<OrderDraftIssueField> {
  const fields: OrderDraftIssueField[] = [];
  if (needsTriggerPrice(draft.tab)) fields.push("triggerPrice");
  if (isScale(draft.tab)) {
    fields.push("scaleStartPrice", "scaleEndPrice", "scaleOrders", "scaleSizeSkew");
  } else if (needsLimitPrice(draft.tab)) {
    fields.push("price");
  }
  if (isTrailingStop(draft.tab)) {
    fields.push("trailingRetracement");
    if (draft.trailingActivationEnabled) fields.push("trailingActivationPrice");
  }
  fields.push("size");
  if (isTwap(draft.tab)) {
    fields.push("twapDuration");
    if (draft.twapAdvancedEnabled) {
      fields.push("twapTriggerPrice", draft.side === "sell" ? "twapMinPrice" : "twapMaxPrice");
    }
  }
  if (draft.tpsl.enabled) fields.push("attachedTpsl");
  return fields;
}

function isFieldEmpty(draft: OrderDraft, field: OrderDraftIssueField): boolean {
  switch (field) {
    case "triggerPrice":
      return draft.triggerPrice === "";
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
    // Chase 距离不在 `requiredOrderFields` 的字段表里（留空=无上限，见本文件顶部注释），
    // 这里恒假只为满足 switch 穷尽。
    case "chaseDistance":
      return false;
    case "trailingRetracement":
      return draft.trailingRetracement === "";
    case "trailingActivationPrice":
      return draft.trailingActivationPrice === "";
    case "size":
      return !hasOrderSizeInput(draft);
    case "twapDuration":
      return (
        draft.twapRunningDays === "" &&
        draft.twapRunningHours === "" &&
        draft.twapRunningMinutes === ""
      );
    case "twapTriggerPrice":
      return draft.twapTriggerPrice === "";
    case "twapMaxPrice":
      return draft.twapMaxPrice === "";
    case "twapMinPrice":
      return draft.twapMinPrice === "";
    case "attachedTp":
    case "attachedSl":
      // 腿级字段只承载「填错」反馈，不是必填格。
      return false;
    case "attachedTpsl":
      // 每条腿按它当前的输入源（触发价 / 盈亏金额）判空。
      return (
        (draft.tpsl.tpInputSource === "amount" ? draft.tpsl.tpGain : draft.tpsl.tpTriggerPrice) ===
          "" &&
        (draft.tpsl.slInputSource === "amount" ? draft.tpsl.slLoss : draft.tpsl.slTriggerPrice) ===
          ""
      );
  }
}

/** 当前 tab 视觉顺序中仍为空的必填字段。 */
export function emptyRequiredOrderFields(draft: OrderDraft): ReadonlyArray<OrderDraftIssueField> {
  return requiredOrderFields(draft).filter((field) => isFieldEmpty(draft, field));
}
