import type { TerminalDirectory } from "@herdbeat/terminals/contract";

import { listTerminals, readApprovalStatus } from "../environment-api.ts";
import { EnvironmentError, type EnvironmentConnection } from "./connection.ts";
import {
  AccessRefused,
  ApprovalPending,
  type AccessRefusal,
  type WaitingApproval,
} from "./join.ts";

// 打开账号下的一台电脑：已受信直接列终端；电脑开了「新设备需批准」时停在等待页（IOSStateApproval），
// 凭 grant 下发的 token 轮询 `/api/approval`：批准后同一 token 直接打开，过期换新码，拒绝后停住。

export type ComputerRefusal = AccessRefusal | "approval_denied";

export type ComputerAccess =
  | { kind: "ready"; directory: TerminalDirectory }
  | { kind: "waiting"; waiting: WaitingApproval }
  | { kind: "refused"; reason: ComputerRefusal };

async function list(
  connection: EnvironmentConnection,
  signal: AbortSignal,
): Promise<ComputerAccess> {
  try {
    return { kind: "ready", directory: await listTerminals(connection, signal) };
  } catch (error) {
    if (error instanceof ApprovalPending) return { kind: "waiting", waiting: error.waiting };
    if (error instanceof AccessRefused) return { kind: "refused", reason: error.reason };
    throw error;
  }
}

/** 等待中的 token 丢了（连接缓存被清掉）时返回 undefined：只能重新请求。 */
async function readStatus(connection: EnvironmentConnection, signal: AbortSignal) {
  try {
    return await readApprovalStatus(connection, signal);
  } catch (error) {
    if (error instanceof EnvironmentError && error.status === 401) return undefined;
    throw error;
  }
}

/** `waiting` 是上一次显示的等待状态；有它时先查批准状态，不重新请求（重新请求会换码）。 */
export async function openComputer(
  connection: EnvironmentConnection,
  signal: AbortSignal,
  waiting?: WaitingApproval,
): Promise<ComputerAccess> {
  const status = waiting && (await readStatus(connection, signal));
  if (waiting && status) {
    if (status.state === "pending")
      return { kind: "waiting", waiting: { ...waiting, expiresAt: status.expiresAt } };
    if (status.state === "denied") return { kind: "refused", reason: "approval_denied" };
    // approved：同一 token 已是 AccessSession；expired：下面重新 join 换一个新码。
  }
  return list(connection, signal);
}
