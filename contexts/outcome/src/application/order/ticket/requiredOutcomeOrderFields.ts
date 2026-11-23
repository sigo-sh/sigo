/**
 * 按订单类型发布的必填字段视觉顺序（ADR-0107 Addendum B2 的领域事实，两壳共用）。
 * 提交尝试的 `focus` 取其中第一个仍为空的字段；空必填类问题在尝试前不亮。
 */
import type { OutcomeOrderDraft, OutcomeOrderIssueField } from "../OutcomeOrderAssessment";

function requiredOutcomeOrderFields(
  draft: OutcomeOrderDraft,
): ReadonlyArray<OutcomeOrderIssueField> {
  // 视觉顺序：限价输入在数量井之上。
  return draft.orderType === "limit" ? ["price", "size"] : ["size"];
}

function isFieldEmpty(draft: OutcomeOrderDraft, field: OutcomeOrderIssueField): boolean {
  switch (field) {
    case "price":
      return draft.price === "";
    case "size":
      return (draft.orderBasis === "value" ? draft.valueInput : draft.sizeInput) === "";
  }
}

/** 当前订单类型视觉顺序中仍为空的必填字段。 */
export function emptyRequiredOutcomeOrderFields(
  draft: OutcomeOrderDraft,
): ReadonlyArray<OutcomeOrderIssueField> {
  return requiredOutcomeOrderFields(draft).filter((field) => isFieldEmpty(draft, field));
}
