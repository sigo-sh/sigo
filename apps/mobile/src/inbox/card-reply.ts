import type { InboxRequest, QuickReplyKey, StaleRequest } from "@sigo/terminals/contract";

import type { previewInboxRequest, replyInboxRequest } from "../environment-api.ts";
import type { EnvironmentConnection } from "../environment/connection.ts";

/**
 * 卡内回复的结果：已经送出、已过期（不发送）、核对失败（没发送）、结果未知（可能已送达，不重发）。
 * 核对失败和结果未知要分开：只有后者需要用户去终端核对是否重复。
 */
export type CardReplyOutcome =
  | { kind: "sent" }
  | { kind: "stale"; stale: StaleRequest }
  | { kind: "failed" }
  | { kind: "unconfirmed" };

/**
 * 核对后发送一个按键（决策 0036，纯流程）：先走快速回复同一套 `inbox/preview`，请求已过期就不进入
 * `inbox/reply`。发送阶段失败可能已送达，单独报 unconfirmed，不自动重发。
 */
export async function sendCardReply({
  environment,
  request,
  key,
  signal,
  preview,
  send,
}: {
  environment: EnvironmentConnection;
  request: InboxRequest;
  key: QuickReplyKey;
  signal: AbortSignal;
  preview: typeof previewInboxRequest;
  send: typeof replyInboxRequest;
}): Promise<CardReplyOutcome> {
  let checked: Awaited<ReturnType<typeof previewInboxRequest>>;
  try {
    checked = await preview(environment, request, signal);
  } catch {
    // 核对没完成，什么都没发送；不提示用户去核对是否重复。
    return { kind: "failed" };
  }
  if (signal.aborted) return { kind: "failed" };
  if (checked.status !== "current") return { kind: "stale", stale: checked };
  try {
    const result = await send(environment, request, { kind: "key", key }, signal);
    return result.status === "sent" ? { kind: "sent" } : { kind: "stale", stale: result };
  } catch {
    // 超时、断线都一样：不知道有没有送达，不自动重发。
    return { kind: "unconfirmed" };
  }
}
