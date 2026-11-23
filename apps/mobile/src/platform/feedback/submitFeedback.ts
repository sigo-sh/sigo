// 写动作反馈的 React-free 内核（SIGLA-1044）——语义对齐 web `@sigla/uikit` 的 `submitToast`：
// `run()` 跑写动作，`resolve(result)` 把「promise 成功」再分成 success / warning / error 三档落地
// （「promise 成功但业务失败」不等于成功），`resolveError(err)` 把抛出映射成已本地化摘要。
//
// 与 web 的两处刻意分叉，都由移动端的 sheet 宿主决定：
//
// 1. **成败走判别联合，不靠返回值是否 `undefined`**。web 调用方为此各自造哨兵（staking 的
//    `SUBMITTED` Symbol：mutation 的 `T` 本身可能是 `undefined`，成功会被误判成失败、弹窗关不掉）；
//    这里把哨兵收进类型——`outcome.status === "success"` 即判据，调用方不再各造一份。
// 2. **失败不发 toast，除非宿主已不在**。`notify` 在 sheet 存活期间暂存到 sheet 退出才发布
//    （defer-until-idle，SIGLA-623 G4）；失败时 sheet 恒不关，toast 会一直憋到用户放弃关掉时才冒出来，
//    此时它已是过期信息、还可能紧跟在重试成功的 toast 之后。故失败由宿主内联展示
//    （`SubmitFeedbackNotice`），只有宿主已卸载（签名期间被下拉关掉 / 被无关 sheet 请走）才落成
//    toast——同 `InternalTransferSheet` 的先例。宿主存活由调用层按「发起提交的组件是否仍挂载」判定，
//    不读 sheet 开关信号：`subscribeSheetIdle` 只认 content 有→无，sheet 被直接换成另一个时不会触发。
//    success / warning 一律 toast：success 时调用方多半关 sheet，toast 随 sheet 退出发布；
//    warning（如「状态未知，请核对余额」）无论调用方关不关都该留下记录。
import { isAmbiguousUserSignedWrite } from "@sigla/shared-kernel";

import { notify, type FeedbackSeverity } from "./feedback";

export type SubmitFeedbackTone = Extract<FeedbackSeverity, "success" | "warning" | "error">;

export interface SubmitFeedbackResolution {
  readonly tone: SubmitFeedbackTone;
  /** 已本地化的落地文案。 */
  readonly message: string;
}

export interface SubmitFeedbackOptions<T> {
  /** 实际写动作（通常 `mutation.mutateAsync(...)`）。 */
  readonly run: () => Promise<T>;
  /** 把 resolve 出的结果分档成落地 tone + 文案（`run` 不抛也可能是业务失败，由这里判 error）。 */
  readonly resolve: (result: T) => SubmitFeedbackResolution;
  /** 把抛出的异常（拒签 / 网络 / 协议拒绝）映射成已本地化摘要。缺省由调用层给通用文案。 */
  readonly resolveError?: (error: unknown) => string;
  /** pending 态文案（已本地化，如 `Supplying USDC…`）。缺省由调用层给通用「Submitting…」。 */
  readonly pendingMessage?: string;
}

/**
 * 一次写动作的落地结果。`failure` 的 `cause` 是原始异常或「业务失败」的 resolve 结果，
 * 供内联渲染按 Display Verbose Errors 追加技术原因（`PresentationErrorText`）。
 */
export type SubmitFeedbackOutcome<T> =
  | { readonly status: "success"; readonly result: T; readonly message: string }
  | { readonly status: "warning"; readonly result: T; readonly message: string }
  | { readonly status: "failure"; readonly message: string; readonly cause: unknown };

export interface SubmitFeedbackHost {
  /** 缺省 `resolveError` 的通用摘要（已本地化）。 */
  readonly fallbackErrorMessage: string;
  /** 「结果未确认」摘要（已本地化）：`run` 抛出已标注 ambiguous 的用户自签写失败时盖过 `resolveError`。 */
  readonly unconfirmedMessage: string;
  /** 落地那一刻宿主是否仍在、能内联展示失败。 */
  readonly isHostAlive: () => boolean;
}

/**
 * 跑一次写动作并发布落地反馈。缺省错误摘要不像 web 回落 `err.message`：原始异常文本可能带
 * 签名载荷 / 地址，摘要只给稳定文案，技术原因交给 `PresentationErrorText` 的 allowlist 决定露不露。
 */
export async function runSubmitFeedback<T>(
  options: SubmitFeedbackOptions<T>,
  host: SubmitFeedbackHost,
): Promise<SubmitFeedbackOutcome<T>> {
  const fail = (message: string, cause: unknown): SubmitFeedbackOutcome<T> => {
    // 宿主还在：失败由它内联展示，sheet 不关、输入不丢；宿主不在：只剩 toast 能告诉用户。
    if (!host.isHostAlive()) notify(message, "error");
    return { status: "failure", message, cause };
  };

  try {
    const result = await options.run();
    const { tone, message } = options.resolve(result);
    if (tone === "error") return fail(message, result);
    notify(message, tone);
    return { status: tone, result, message };
  } catch (error) {
    // 结果未确认不能被讲成普通失败：用户会以为没发出去而再点一次 = 第二笔真实转账。
    if (isAmbiguousUserSignedWrite(error)) return fail(host.unconfirmedMessage, error);
    return fail(options.resolveError?.(error) ?? host.fallbackErrorMessage, error);
  }
}
