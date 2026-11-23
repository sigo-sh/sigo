// Routine task 的来源（SIGLA-2027，ADR-0242 §11 / 不变量 17）：对话确认卡落库的 task 是模型写的自由文本，提它的上下文读过第三方文本时
// 就可能是注入串的转写。批准那一刻判定可信与否并落库；不可信的 task 让该 Routine 的 Run 按污染处理、写意图一律人审，直到用户在表单里
// 亲手改过 task。
import type { RoutineTaskSource } from "../../entities/routine";
import { approvalSourceClean } from "../routineView";

/**
 * 确认卡（`propose_routine` / `propose_routine_update`）落库时 task 的来源：提案时的理由码带污染 / 端点（建审批那一刻的上下文判定），
 * 或来源 Run 现在不干净（污染含传递 / 端点来源 / 查不到）→ 不可信。两路都看：理由码记的是提案那一刻，Run 位记的是之后也落盘的持久位。
 */
export function proposedTaskSource(
  approval: {
    readonly sourceRunId: string | null;
    readonly reasonCodes: readonly string[];
  },
  sourceRun: { readonly tainted: boolean; readonly customContext: boolean } | null,
): RoutineTaskSource {
  const flagged =
    approval.reasonCodes.includes("tainted_context") ||
    approval.reasonCodes.includes("custom_endpoint");
  return {
    sourceRunId: approval.sourceRunId,
    untrusted: flagged || !approvalSourceClean(sourceRun),
  };
}
