import type { AddApproverVerdict, LocalApprover } from "../../shared/executorChannel";
import type { HardenedConfirm } from "../hardened-confirm/hardenedConfirm";
import type { DesktopNodeState, NodeStore } from "./nodeStore";

/**
 * 「添加审批手机」的最后一步（规格 §4.4 第 3 步，ADR-0275 §5）：执行器验过 `mac` 后请 main 收尾。
 *
 * 🔒 只有加固确认窗报 `added`（七条防线全过的硬件点击）才写入公钥；拒绝 / 关窗 / 超时 / 停止 / 窗不可用一律不写。
 * 开关已关（执行器此刻不该有放宽）也不弹、不写。写入后由调用方把新授权推给执行器（镜像随之上报 DO）。
 */
export async function confirmAndAddApprover(input: {
  readonly requestId: string;
  readonly approver: LocalApprover;
  readonly expiresAt: number;
  readonly store: Pick<NodeStore, "get" | "addApprover">;
  readonly hardenedConfirm: Pick<HardenedConfirm, "confirmAddApprover">;
  readonly onAdded: (state: DesktopNodeState) => void;
}): Promise<AddApproverVerdict> {
  const before = input.store.get();
  if (before.credentials === null || !before.authorization.enabled) return "unavailable";
  const verdict = await input.hardenedConfirm.confirmAddApprover({
    requestId: input.requestId,
    deviceName: input.approver.deviceName,
    expiresAt: input.expiresAt,
  });
  if (verdict !== "added") return verdict;
  // 弹窗期间被关了开关 / 移除了电脑：不写。
  const now = input.store.get();
  if (now.credentials === null || !now.authorization.enabled) return "unavailable";
  input.onAdded(input.store.addApprover(input.approver));
  return "added";
}
