// Routine「允许自动下单」写入口（SIG-91，ADR-0320 §7）：授权住执行环境，两壳的 Routine 表单在 bot 存好 Routine 之后经这里开 / 改 / 关。
// token 不进 queryKey，每次请求现从壳的会话存储取。开与调高只在手机会话：服务端按会话判，非手机抛 `phone_required`。
import { useMutation } from "@tanstack/react-query";

import { withOwnerSession } from "../../infrastructure/client/ownerSession";
import {
  closeRoutineGrant,
  openRoutineGrant,
  RoutineGrantError,
} from "../../infrastructure/client/routineGrantApi";
import type { OwnerSessionRef } from "../../infrastructure/client/tradeExecutionRuntime";
import { useTradeExecutionRuntime } from "../providers/tradeExecutionRuntimeSlot";

/** `budgetUsd` 给预算 = 开 / 改；null = 关。 */
export interface RoutineGrantWrite {
  readonly routineId: string;
  readonly budgetUsd: string | null;
}

export function useSetRoutineGrant(session: OwnerSessionRef | null | undefined) {
  const runtime = useTradeExecutionRuntime();
  return useMutation({
    mutationFn: ({ routineId, budgetUsd }: RoutineGrantWrite) =>
      withOwnerSession(runtime, session, {
        run: (origin, accessToken) =>
          budgetUsd === null
            ? closeRoutineGrant(origin, accessToken, routineId)
            : openRoutineGrant(origin, accessToken, routineId, budgetUsd),
        error: (kind) =>
          new RoutineGrantError(kind === "session_invalid" ? "session_invalid" : "unknown"),
        isSessionInvalid: (error) =>
          error instanceof RoutineGrantError && error.failure === "session_invalid",
      }),
  });
}
