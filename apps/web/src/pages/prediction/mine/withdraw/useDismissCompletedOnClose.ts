/**
 * useDismissCompletedOnClose — 关窗即清 `completed` 提现记录。
 *
 * 一笔**完成**的提现只是一次性确认，不是要跨会话留存的东西：关掉弹窗（本 hook 所在组件卸载，
 * Radix 关窗即卸载 DialogContent）= 用户「知道了」⇒ dismiss 掉它，让每次重新打开都是干净的表单。
 * **在途 / 失败不清**——那才是要跨关窗存活、让用户走开再回来还看得见进度的记录（ADR-0082 持久化的本意）。
 *
 * latest-ref 模式：ref 在 effect 里同步（**不在渲染期写 ref**，否则 React Compiler 拒优化），
 * 卸载那一刻的 cleanup 读到的即最后一次 commit 的相位。
 */
import { useEffect, useRef } from "react";

import type { WithdrawalPhase } from "@sigla/prediction";

export function useDismissCompletedOnClose(current: {
  readonly phase: WithdrawalPhase;
  readonly dismiss: () => void;
}): void {
  const ref = useRef(current);
  useEffect(() => {
    ref.current = current;
  });
  useEffect(
    () => () => {
      if (ref.current.phase === "completed") ref.current.dismiss();
    },
    [],
  );
}
