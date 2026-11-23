import type { KeyFailure } from "@sigla/agent-tooling";

import type { ChatRejectReason, ModelAccessView } from "../../value-objects/chatProtocol";
import { chatAllowanceBlock } from "./chatAllowanceBlock";
import { chatKeyBlock, type ChatKeyBlock } from "./chatKeyBlock";

// 线程输入栏的阻断裁决（两壳同一份）：自带 key 失效优先于额度耗尽，额度耗尽优先于托管熔断——BYOK 不扣额度，两者不会真同时成立，
// 只在刚切换方式、读模型还没刷新的窗口里由这里定先后。零运行时依赖，经 `.` 门给两壳用。

export type ChatInputBlock =
  /** 对话槽的 key 失效：失效卡点名服务商，给「Fix key / Stop using my key」（SIGLA-1948 / SIGLA-1994）。 */
  | ({ readonly kind: "key" } & ChatKeyBlock)
  /** 托管额度耗尽：耗尽卡 + 重置时刻（SIGLA-1945）。 */
  | { readonly kind: "allowance"; readonly resetsAt: string | null }
  /** 托管熔断：busy 卡「Your bot is busy right now」+ 用自己的 key（SIGLA-1951）。 */
  | { readonly kind: "busy" };

/** null = 输入栏可用（其余拒绝码走普通线程提示）。 */
export function chatInputBlock(
  access: ModelAccessView | undefined,
  keyFailures: readonly KeyFailure[] | null | undefined,
  rejectReason: ChatRejectReason | null,
): ChatInputBlock | null {
  const key = chatKeyBlock(access?.mode, keyFailures, rejectReason);
  if (key !== null) return { kind: "key", ...key };
  const allowance = chatAllowanceBlock(access, rejectReason);
  if (allowance !== null) return { kind: "allowance", resetsAt: allowance.resetsAt };
  return hostedBusy(access, rejectReason) ? { kind: "busy" } : null;
}

/**
 * 托管熔断阻断（额度耗尽之后判：熔断解除也救不了今天的额度）。读模型已知时以它为准——熔断解除即解锁，哪怕线程里还留着
 * 拒绝码；还不知道时认刚收到的 `hosted_unavailable`。BYOK 不受影响。
 */
function hostedBusy(access: ModelAccessView | undefined, rejectReason: ChatRejectReason | null) {
  if (access === undefined) return rejectReason === "hosted_unavailable";
  return access.mode === "hosted" && access.hostedUnavailable;
}
