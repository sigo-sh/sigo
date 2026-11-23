import { z } from "zod";

import type { ExpoPushGateway, ExpoReceipt, ExpoSendResult } from "../../application/ports";
import type { ExpoMessage } from "../../domain/pushMessages";

const ticketSchema = z.object({
  status: z.enum(["ok", "error"]),
  id: z.string().optional(),
  details: z.object({ error: z.string() }).optional(),
});
const responseSchema = z.object({ data: z.union([ticketSchema, z.array(ticketSchema)]) });

async function sendExpoPush(
  accessToken: string | undefined,
  message: ExpoMessage,
): Promise<ExpoSendResult> {
  if (!accessToken) return { kind: "failed" };
  // 低于 Expo 600/s 的项目级上限；429 / MessageRateExceeded 走 Queue 退避重试。
  try {
    const response = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ priority: "high", sound: null, ...message }),
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 429) return { kind: "retry" };
    if (response.status >= 500) return { kind: "unknown" };
    if (!response.ok) return { kind: "failed" };
    const parsed = responseSchema.safeParse(await response.json());
    if (!parsed.success) return { kind: "unknown" };
    const ticket = Array.isArray(parsed.data.data) ? parsed.data.data[0] : parsed.data.data;
    if (ticket?.status === "ok" && ticket.id) return { kind: "accepted", ticket: ticket.id };
    if (ticket?.details?.error === "DeviceNotRegistered") return { kind: "invalid-token" };
    if (ticket?.details?.error === "MessageRateExceeded") return { kind: "retry" };
    return { kind: "failed" };
  } catch {
    // 外部提交结果不明时不能重发；否则超时或崩溃会造成可见重复。
    return { kind: "unknown" };
  }
}

async function getExpoReceipts(
  accessToken: string | undefined,
  ids: readonly string[],
): Promise<Record<string, ExpoReceipt>> {
  const response = await fetch("https://exp.host/--/api/v2/push/getReceipts", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ ids }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("receipt request failed");
  const parsed = z
    .object({ data: z.record(z.string(), ticketSchema) })
    .parse(await response.json());
  return parsed.data;
}

/** 真 Expo（`https://exp.host`）。没配 access token = 一律 `failed`（不重试）。 */
export function createExpoPushGateway(accessToken: string | undefined): ExpoPushGateway {
  return {
    send: (message) => sendExpoPush(accessToken, message),
    receipts: (ids) => getExpoReceipts(accessToken, ids),
  };
}
