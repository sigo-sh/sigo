/** 举报原因胶囊（照稿）：优先类（scam / impersonation / illegal）红色，其余中性。 */
import { cn } from "@sigla/uikit";

import type { ReportReason } from "../../platform/opsApi";
import { isPriorityReason, REASON_LABEL } from "../../platform/opsLabels";

export function ReasonChip({ reason }: { readonly reason: ReportReason }) {
  return (
    <span
      className={cn(
        "text-caption inline-flex items-center rounded-full px-2 py-px font-medium",
        isPriorityReason(reason)
          ? "bg-destructive/14 text-destructive"
          : "bg-fill-2 text-muted-foreground",
      )}
    >
      {REASON_LABEL[reason]}
    </span>
  );
}
