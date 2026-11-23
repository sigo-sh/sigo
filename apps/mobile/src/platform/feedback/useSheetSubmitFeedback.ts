// 写动作 sheet 的提交反馈接线（SIGLA-1048 起于 Earn，SIGLA-1051 提到平台层供 Vault 存取复用）——
// 统一 `useSubmitFeedback` 三态 + 「成功即关 sheet」。宿主已不在（签名期间被下拉关掉 / 换号已关）就不再 dismiss，免得误关随后打开的别的
// sheet；那时的落地反馈由 `useSubmitFeedback` 自己补发 toast。
//
// 关闭归 sheet 的持有者（ADR-0233）：body 传持有者给的 `close`（通常 `controller.confirm`），必填。
//
// ⚠️ 与 web 的已知差异：web Dialog 在 pending 期间拒绝关闭，mobile 原生 sheet 没有「pending 锁」，
// 签名期间仍可下拉关掉——失败落地后由 `useSubmitFeedback` 的宿主卸载分支补发 error toast（SIGLA-1044 决策 3/4）。
import { useEffect, useRef } from "react";

import type { SubmitFeedbackOptions } from "./submitFeedback";
import { useSubmitFeedback } from "./useSubmitFeedback";

export function useSheetSubmitFeedback(close: () => void) {
  const feedback = useSubmitFeedback();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** 跑一次写动作：success 关 sheet；返回落地结果（failure / 重入被谢绝 ⇒ undefined）。 */
  const submitAndClose = async <T>(options: SubmitFeedbackOptions<T>): Promise<T | undefined> => {
    const outcome = await feedback.submit(options);
    if (outcome.status === "success" && mounted.current) close();
    return outcome.status === "success" || outcome.status === "warning"
      ? outcome.result
      : undefined;
  };

  return { feedback, submitAndClose };
}
