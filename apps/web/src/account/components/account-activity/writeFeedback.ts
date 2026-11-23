/**
 * writeFeedback —— apps/web 壳：成品写动作（ADR-0108）的 toast 反馈生命周期，以 `WriteRunOutcome` 为键。
 *
 * `run()` 门挡 / 已 in-flight / 用户取消时 resolve `{ ran: false }` 而**不抛**（ADR-0108 A1）——
 * 把「resolve 了」当成功（`submitToast` 的语义）就会在授权失效时误报「已撤单 / TWAP 已终止」。
 * 本 module 是壳里唯一把 outcome 翻成 toast 的地方：
 *
 * - 动作快照已表明跑不起来（`disabled` 或带 `reason`）→ 只调 `run()`（由它打开门 UI），不起任何 toast，
 *   免得 loading 一闪而灭；
 * - 否则起 loading（可选）→ `ran: true` 落 success（或按结果分 tone，如改单三态）、
 *   `ran: false`（快照之后门才失效）撤掉 loading、抛错落 error。
 *
 * 文案由调用方传入已本地化串；本 module 不持有 copy。
 */
import type { TradingWriteAction, WriteRunOutcome } from "@sigla/account";
import { toast } from "@sigla/uikit/ui/sonner";
import type { SubmitToastResolution } from "@sigla/uikit/ui/submit-toast";

export interface WriteFeedbackCopy<TResult = unknown> {
  /** 缺省 = 不起 loading toast（只在落地时出一条）。 */
  readonly loading?: string;
  /** 常量串 = 跑成即成功；函数 = 按 `run()` 结果分 tone（如改单 accepted/rejected/unknown）。 */
  readonly success: string | ((result: TResult) => SubmitToastResolution);
  readonly error: (error: unknown) => string;
}

function land(resolution: SubmitToastResolution, options: { id: string | number } | undefined) {
  if (resolution.tone === "error") toast.error(resolution.message, options);
  else if (resolution.tone === "warning") toast.warning(resolution.message, options);
  else toast.success(resolution.message, options);
}

/** 返回 `run()` 的 outcome；抛错时（已落 error toast）返回 `undefined`。 */
export async function runWithWriteFeedback<TResult, TReason>(
  action: Pick<TradingWriteAction<TResult, TReason>, "disabled" | "reason" | "run">,
  copy: WriteFeedbackCopy<TResult>,
): Promise<WriteRunOutcome<TResult, TReason> | undefined> {
  if (action.disabled || action.reason !== undefined) return action.run();

  const id = copy.loading === undefined ? undefined : toast.loading(copy.loading);
  const sameToast = id === undefined ? undefined : { id };
  try {
    const outcome = await action.run();
    if (outcome.ran) {
      land(
        typeof copy.success === "string"
          ? { tone: "success", message: copy.success }
          : copy.success(outcome.result),
        sameToast,
      );
    } else if (id !== undefined) toast.dismiss(id);
    return outcome;
  } catch (error) {
    toast.error(copy.error(error), sameToast);
    return undefined;
  }
}
