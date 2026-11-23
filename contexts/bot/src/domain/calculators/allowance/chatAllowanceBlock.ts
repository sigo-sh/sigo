import type { ChatRejectReason, ModelAccessView } from "../../value-objects/chatProtocol";

// 线程输入栏的额度阻断（ADR-0239 §9「耗尽时显示阻断卡」）：零运行时依赖，经 `.` 门给两壳用。

export interface ChatAllowanceBlock {
  /** 下一次重置（ISO）；只知道被拒、还没拿到 `GET /model-access` 时为 null。 */
  readonly resetsAt: string | null;
}

/**
 * 托管模式当日额度已用完 ⇒ 阻断（输入框锁住、显示耗尽卡）；null = 不阻断。判据二选一：服务端用量说耗尽（托管模式），或
 * 刚发的消息被 `allowance_exhausted` 拒了（用量还没刷新）。BYOK 不扣额度、从不阻断。
 */
export function chatAllowanceBlock(
  access: ModelAccessView | undefined,
  rejectReason: ChatRejectReason | null,
): ChatAllowanceBlock | null {
  if (access?.mode === "byok") return null;
  const exhausted = access?.usage.exhausted === true || rejectReason === "allowance_exhausted";
  return exhausted ? { resetsAt: access?.usage.resetsAt ?? null } : null;
}
