import type { ApprovalReasonCode } from "../entities/approval";
import type { Run } from "../entities/run";
import type { ProfileEntryOrigin } from "../value-objects/proposalProtocol";

// 画像写入的 harness 判定（ADR-0242 §13，SIGLA-2022）：判定在代码，不在模型。聊天 Run、持久污染位为假、不在自定义端点上下文里
// （§14：端点 Run 算污染 Run）、且模型标了 `user_stated` ⇒ 当场写；否则进确认卡，理由码写明为什么要确认。画像与策略闸无关。

export type ProfileWriteDecision =
  | { readonly mode: "auto" }
  | { readonly mode: "approval"; readonly reasonCodes: readonly ApprovalReasonCode[] };

export function profileWriteDecision(input: {
  /** 提出它的 Run；补不出 Run（驱逐重跑等）→ null，按污染 + 端点来源算（fail-closed）。 */
  readonly run: Pick<Run, "source" | "customContext"> | null;
  /** 写意图过闸用的污染位（Run 的持久位，找不到 Run 时按上下文现算）。 */
  readonly tainted: boolean;
  readonly origin: ProfileEntryOrigin;
}): ProfileWriteDecision {
  const { run, tainted, origin } = input;
  const customEndpoint = run?.customContext ?? true;
  const userStated = origin === "user_stated";
  if (run !== null && run.source === "user" && !tainted && !customEndpoint && userStated) {
    return { mode: "auto" };
  }
  return {
    mode: "approval",
    reasonCodes: [
      "persistent_change",
      ...(tainted ? (["tainted_context"] as const) : []),
      ...(customEndpoint ? (["custom_endpoint"] as const) : []),
      ...(userStated ? [] : (["model_inferred"] as const)),
    ],
  };
}
