import { z } from "zod";

import type { PushGatewayError } from "../contract.ts";

// 网关转发 Expo Push 与回 JSON 的共用部分：环境签名的网关（handler.ts）、推送凭据（credentials.ts）和实时活动（live-activity.ts）都用。

const EXPO_PUSH = "https://exp.host/--/api/v2/push/";
const EXPO_TIMEOUT_MS = 5000;

/** Expo Push 的 ticket / 回执。 */
export interface ExpoTicket {
  status: "ok" | "error";
  id?: string | undefined;
  details?: { error?: string | undefined } | undefined;
}

const ticketSchema: z.ZodType<ExpoTicket> = z.object({
  status: z.enum(["ok", "error"]),
  id: z.string().optional(),
  details: z.object({ error: z.string().optional() }).optional(),
});
export const sendResponseSchema: z.ZodType<{ data: ExpoTicket }> = z.object({ data: ticketSchema });
export const receiptsResponseSchema: z.ZodType<{ data: Record<string, ExpoTicket> }> = z.object({
  data: z.record(z.string(), ticketSchema),
});

export function json(body: object, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function failure(error: PushGatewayError["error"], status: number): Response {
  return json({ error }, status);
}

export function parse<T>(schema: z.ZodType<T>, body: string): T | undefined {
  try {
    const parsed = schema.safeParse(JSON.parse(body));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export async function expo(
  path: "send" | "getReceipts",
  body: object,
  accessToken?: string,
): Promise<unknown> {
  const response = await fetch(EXPO_PUSH + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(accessToken && { Authorization: `Bearer ${accessToken}` }),
    },
    body: JSON.stringify(body),
    // Workers 不支持 redirect: "error"；manual 下 3xx 不是 ok，按失败处理。
    redirect: "manual",
    signal: AbortSignal.timeout(EXPO_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error("Expo Push request failed.");
  }
  return response.json();
}
