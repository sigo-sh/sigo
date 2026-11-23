import { useEffect, useRef } from "react";

import type {
  TradingWriteAction,
  WriteRunOutcome,
} from "../../domain/trading-write/tradingWriteAction";
import { useWriteConfirmationHost } from "./useWriteConfirmationHost";

export interface RequiredWriteConfirmationAction<TResult, TReason> {
  readonly action: TradingWriteAction<TResult, TReason>;
  readonly isOpen: boolean;
  readonly confirm: () => void;
  readonly cancel: () => void;
}

/**
 * 给无条件需要确认的破坏性写动作加确认生命周期。
 *
 * 门或动作 blocker 已经存在时直接调用原 action，让它打开门 UI 或返回原因；只有 Ready 动作才打开
 * 确认。用户确认后调用最新 action，确认停留期间的授权、目标与 pending 变化因此会被重新裁决。
 */
export function useRequiredWriteConfirmationAction<TResult, TReason>(
  action: TradingWriteAction<TResult, TReason>,
): RequiredWriteConfirmationAction<TResult, TReason> {
  const confirmation = useWriteConfirmationHost<true>();
  const latestAction = useRef(action);

  useEffect(() => {
    latestAction.current = action;
  });

  const run = async (): Promise<WriteRunOutcome<TResult, TReason>> => {
    const current = latestAction.current;
    if (current.disabled || current.reason !== undefined) return current.run();

    const confirmed = await confirmation.request(true);
    if (!confirmed) return { ran: false };

    confirmation.close();
    return latestAction.current.run();
  };

  return {
    action: { ...action, run },
    isOpen: confirmation.pending === true,
    confirm: confirmation.confirm,
    cancel: confirmation.cancel,
  };
}
