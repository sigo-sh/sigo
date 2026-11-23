import {
  chatKeyFailure,
  type KeyFailure,
  type ModelAccessMode,
  type ModelProvider,
} from "@sigla/agent-tooling";

import type { ChatRejectReason } from "../../value-objects/chatProtocol";

// 线程输入栏的自带 key 失效阻断（ADR-0239 §1「不静默回落」，稿 web-bot-chat / mobile-bot-chat · allowance=keyInvalid）：
// 只有对话槽的 key 失效才锁（ADR-0241 §2）。零运行时依赖，经 `.` 门给两壳用。

export interface ChatKeyBlock {
  readonly reason: "invalid_key" | "out_of_credit";
  /** 点名的服务商；只拿到拒绝码、读模型还没回时 null。 */
  readonly provider: ModelProvider | null;
  /** 点名的是自定义端点时它的名称。 */
  readonly endpointName: string | null;
  readonly since: string | null;
}

/**
 * 对话槽的 key 失效 ⇒ 阻断（输入框锁住、失效卡给「Fix key / Stop using my key」）；null = 不阻断。`/me` 的失效列表是读模型，
 * 每轮收尾刷新：知道就以它为准（对话槽在列 → 阻断；不在 → 不阻断，哪怕线程里还留着修 key 之前的拒绝码，否则「Fix key」回来仍锁死）。
 * 还不知道（undefined / null）时才认刚收到的 `invalid_key` / `out_of_credit` 拒绝码。已切回托管（`hosted`）即解除。
 */
export function chatKeyBlock(
  mode: ModelAccessMode | undefined,
  keyFailures: readonly KeyFailure[] | null | undefined,
  rejectReason: ChatRejectReason | null,
): ChatKeyBlock | null {
  if (mode === "hosted") return null;
  if (mode === "byok" && keyFailures != null) {
    const failure = chatKeyFailure(keyFailures);
    return failure === null
      ? null
      : {
          reason: failure.reason,
          provider: failure.provider,
          endpointName: failure.endpointName,
          since: failure.since,
        };
  }
  return rejectReason === "invalid_key" || rejectReason === "out_of_credit"
    ? { reason: rejectReason, provider: null, endpointName: null, since: null }
    : null;
}
