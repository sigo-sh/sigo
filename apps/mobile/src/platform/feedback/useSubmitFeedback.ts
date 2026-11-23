// 移动端写动作反馈的唯一入口（SIGLA-1044）——Earn / Vault / Staking 等所有写动作 sheet 复用。
//
// 用法（sheet 容器里）：
//   const feedback = useSubmitFeedback();
//   const outcome = await feedback.submit({ run, resolve, resolveError, pendingMessage });
//   if (outcome.status === "success") onClose();        // 成功关不关由调用方（sheet 持有者）决定
//   …
//   <SubmitFeedbackNotice state={feedback.state} />      // 三态内联展示
//   <Button disabled={feedback.isPending} …/>
//
// 三态：pending（内联「Submitting…」或调用方文案）→ success（内联 + toast，toast 随 sheet 退出发布）/
// failure（sheet 内联错误、sheet 不关、输入不丢，用户直接重试）。落地分发规则见 `submitFeedback.ts` 文件头。
//
// ⚠️ 防重入只管本 hook 实例：签名期间关掉 sheet 再重开是新实例，可以再提交一笔。不做模块级全局锁
// ——那会把无关写动作（如 staking pending 时去下单）一并挡掉；同一账户的并发写由协议 nonce 兜底。
import { useEffect, useRef, useState } from "react";
import { useLingui } from "@lingui/react/macro";

import { unconfirmedWriteText } from "@sigla/account/shell";
import { isAmbiguousUserSignedWrite } from "@sigla/shared-kernel";

import { notify } from "./feedback";
import {
  runSubmitFeedback,
  type SubmitFeedbackOptions,
  type SubmitFeedbackOutcome,
} from "./submitFeedback";

type SubmitFeedbackFailure = Extract<
  SubmitFeedbackOutcome<unknown>,
  { readonly status: "failure" }
>;

export type SubmitFeedbackState =
  | { readonly status: "idle" }
  | { readonly status: "pending"; readonly message: string }
  | { readonly status: "success" | "warning"; readonly message: string }
  | SubmitFeedbackFailure;

/** in-flight 期间的重复提交（连点 / 键盘提交键）被谢绝，不入队第二笔。 */
export type SubmitFeedbackSubmitOutcome<T> =
  SubmitFeedbackOutcome<T> | { readonly status: "ignored" };

const IDLE: SubmitFeedbackState = { status: "idle" };

/**
 * 失败落地后宿主多久内卸载，仍视为「用户没来得及看到内联错误」而补发 toast。
 * 覆盖的是「pending 期间用户已开始下拉关 sheet，失败落在关闭动画里」那一窗：落地时组件仍挂载（内联），
 * 动画播完即卸载（内联随之消失）。1s 按 gorhom 时代实测的关闭动画（约 700ms）留余量定；原生 sheet 的
 * 关闭动画未单独测时长（TrueSheet patch 的程序化关闭曲线为 0.5s，见 2026-11-02 FINDINGS），按此推断仍在窗内。
 * 更晚才关的视为用户看过错误后主动放弃，不再重复提示。
 */
const UNSEEN_FAILURE_WINDOW_MS = 1000;

export function useSubmitFeedback() {
  const { t, i18n } = useLingui();
  const [state, setState] = useState<SubmitFeedbackState>(IDLE);
  // 结果未确认后锁死本实例（= 本次 sheet 打开期间）：`reset` 不解锁，关掉 sheet 重开才是新实例。
  const [isLocked, setIsLocked] = useState(false);
  const locked = useRef(false);
  // 防重入走 ref：同一帧内的第二次点击读不到尚未提交的 pending state。
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const lastFailure = useRef<{ readonly message: string; readonly at: number } | null>(null);

  // 宿主存活 = 本组件仍挂载：sheet 被下拉关掉、被无关 sheet 请走都会卸载它（关闭即卸载 body，ADR-0233）。
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const failure = lastFailure.current;
      if (failure !== null && Date.now() - failure.at < UNSEEN_FAILURE_WINDOW_MS) {
        notify(failure.message, "error");
      }
    };
  }, []);

  const submit = async <T>(
    options: SubmitFeedbackOptions<T>,
  ): Promise<SubmitFeedbackSubmitOutcome<T>> => {
    if (inFlight.current || locked.current) return { status: "ignored" };
    inFlight.current = true;
    lastFailure.current = null;
    setState({ status: "pending", message: options.pendingMessage ?? t`Submitting…` });
    try {
      const outcome = await runSubmitFeedback(options, {
        fallbackErrorMessage: t`Submission failed. Please try again.`,
        unconfirmedMessage: unconfirmedWriteText(i18n),
        isHostAlive: () => mounted.current,
      });
      if (outcome.status === "failure" && isAmbiguousUserSignedWrite(outcome.cause)) {
        locked.current = true;
        setIsLocked(true);
      }
      if (outcome.status === "failure" && mounted.current) {
        lastFailure.current = { message: outcome.message, at: Date.now() };
      }
      setState(
        outcome.status === "failure"
          ? outcome
          : { status: outcome.status, message: outcome.message },
      );
      return outcome;
    } finally {
      inFlight.current = false;
    }
  };

  /** 用户改了输入后清掉上一次的落地提示（pending 期间不可清）。 */
  const reset = () => {
    // 结果未确认的提示与锁一起保留到 sheet 关闭。
    if (inFlight.current || locked.current) return;
    lastFailure.current = null;
    setState(IDLE);
  };

  return { state, isPending: state.status === "pending", isLocked, submit, reset };
}
