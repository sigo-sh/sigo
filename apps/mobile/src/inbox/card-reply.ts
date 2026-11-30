import type { InboxRequest, QuickReplyKey, StaleRequest } from "@sigo/terminals/contract";

import type { previewInboxRequest, replyInboxRequest } from "../environment-api.ts";
import {
  EnvironmentError,
  InboxConnectionChanged,
  type EnvironmentConnection,
} from "../environment/connection.ts";
import { AccessRefused } from "../environment/join.ts";

/**
 * 卡内回复的结果：已经送出、已过期（不发送）、核对失败（没发送）、访问失效（确定没发送）、
 * 结果未知（可能已送达，不重发）。核对失败、访问失效和结果未知要分开：只有最后一种需要用户
 * 去终端核对是否重复（SIGO-202 A4）。
 */
export type CardReplyOutcome =
  | { kind: "sent" }
  | { kind: "stale"; stale: StaleRequest }
  | { kind: "failed" }
  | { kind: "refused" }
  | { kind: "unconfirmed" };

/** 401 / 撤权是「确定没发送」：不该提示用户可能重复，而是说明访问已失效。 */
function isRefused(error: unknown): boolean {
  return (
    error instanceof AccessRefused ||
    (error instanceof EnvironmentError && (error.status === 401 || error.status === 403))
  );
}

/**
 * 核对进行中先不显示提示条动作：用户可能已经点开了别的终端，迟到的核对结果不能再把导航劫持
 * 回去（SIGO-202 A5）。
 */
export function replyNoticeAction(
  verifying: boolean,
  action: { label: string; onPress: () => void },
): { label: string; onPress: () => void } | undefined {
  return verifying ? undefined : action;
}

/**
 * 核对后发送一个按键（决策 0036，纯流程）：先走快速回复同一套 `inbox/preview`，请求已过期就不进入
 * `inbox/reply`。发送阶段失败可能已送达，单独报 unconfirmed，不自动重发；访问被拒是确定没发送，
 * 报 refused。
 */
export async function sendCardReply({
  environment,
  request,
  key,
  signal,
  preview,
  send,
  canSend,
}: {
  environment: EnvironmentConnection;
  request: InboxRequest;
  key: QuickReplyKey;
  signal: AbortSignal;
  preview: typeof previewInboxRequest;
  send: typeof replyInboxRequest;
  canSend?: (() => boolean) | undefined;
}): Promise<CardReplyOutcome> {
  if (canSend?.() === false) return { kind: "failed" };
  let checked: Awaited<ReturnType<typeof previewInboxRequest>>;
  try {
    checked = await preview(environment, request, signal);
  } catch (error) {
    // 核对没完成，什么都没发送；本就过期 / 撤权要与网络失败分开说。
    return isRefused(error) ? { kind: "refused" } : { kind: "failed" };
  }
  if (signal.aborted || canSend?.() === false) return { kind: "failed" };
  if (checked.status !== "current") return { kind: "stale", stale: checked };
  try {
    const result = await send(environment, request, { kind: "key", key }, signal, canSend);
    return result.status === "sent" ? { kind: "sent" } : { kind: "stale", stale: result };
  } catch (error) {
    if (error instanceof InboxConnectionChanged) return { kind: "failed" };
    // 访问被拒是确定没送出；超时、断线才不知道有没有送达，都不自动重发。
    return isRefused(error) ? { kind: "refused" } : { kind: "unconfirmed" };
  }
}
