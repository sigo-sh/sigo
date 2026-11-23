import {
  openRoutineWebhookPath,
  routineWebhookTokenHash,
  sha256Hex,
  WEBHOOK_DEDUPE_KEY_MAX_CHARS,
  WEBHOOK_MAX_BODY_BYTES,
  WEBHOOK_RETRY_AFTER_SEC,
  webhookDuplicateBody,
  type WebhookRequestMeta,
} from "@sigla/routines/server";

import type { Env } from "../bindings";
import { BotMetrics } from "../platform/metrics";
import { routineWebhookKeyRing } from "../platform/routineWebhook";

// Routine 入站 webhook 入口（SIGLA-2439，ADR-0305 §2）：只挂在 hooks 主机名上（`index.ts` 按 Host 分流），不挂 CORS、会话、WS。
//
//   POST /v<n>/<user_id>.<raw>.<mac>
//
// 处理顺序固定，靠前的检查不读 body：
//   1. 方法不是 POST → 405 + `Allow: POST`；
//   2. 路径形状不对 / MAC 不过 → 404（不进任何 DO）；
//   3. 突发限流（Worker `ratelimits`：每地址 10 / 60 s、每所有者 30 / 60 s）→ 429 + `Retry-After: 60`，不进 DO、不记来件，只打 AE
//      `webhook_rate_limited`（边缘层是 WAF，只作用于 hooks 主机名，见 runbook）；
//   4. body > 64 KiB（`Content-Length` 或流式读超）→ 413；
//   5. DO 内令牌哈希查不到 / 已作废 / Routine 已不是 webhook → 404，与第 2 步**字节级相同**（作废未满 30 天的旧令牌在 DO 里记 `unknown_token`）；
//   6. Routine 不生效 → 409 `ROUTINE_INACTIVE` + reason（`paused` / `owner_inactive` / `allowance` / `credential`）；
//   7. 该 Routine 当日接受量已满 → 429 `DAILY_LIMIT`，`Retry-After` 到下一个 UTC 0 点；
//   8. 信号 `time` 早于收到 > 5 min 或晚于 > 60 s → 422 `SIGNAL_STALE`；
//   9. 窗口内重复 → 200 `{ deliveryId, runId, duplicate: true }`（原 runId）；原件没起 Run 就结案（stale / inactive）→ 200
//      `{ deliveryId, duplicate: true, outcome }`，不带 runId；
//  10. 该 Routine 的 FIFO 已满 → 429 `ROUTINE_BUSY` + `Retry-After: 60`；
//  11. 接受 / 入队 → 202 `{ deliveryId, runId }`（runId 此刻已定；Run 由 DO 内部异步按到达顺序逐个派活）。
// 4–11 都记来件（4 只在令牌认得出时记 `too_large`）。
// 签名头（`webhook-signature` / `X-Hub-Signature-256` / `Stripe-Signature`）与 `webhook-timestamp` 一律不读（ADR-0305 §3，v1 不验签）；
// `Idempotency-Key` / `webhook-id` 只当去重键。
// 凭据只认路径令牌：body 的 `secret`、`Authorization` header 都不收。内容问题永远不回 5xx；响应体不回显请求内容、不带 CORS 头。
// 🔒 日志纪律：这里与 DO 的处理链永不记录请求路径与令牌（`webhookLogging.test.ts` 守）——只记结局码与 user_id 级元数据。

const JSON_HEADERS = { "content-type": "application/json" } as const;

/** 404 恒是这一份字节：MAC 错、令牌不存在、路径不对都一样（不泄露哪一步没过）。 */
const NOT_FOUND_BODY = JSON.stringify({ error: "NOT_FOUND" });

function notFound(): Response {
  return new Response(NOT_FOUND_BODY, { status: 404, headers: JSON_HEADERS });
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...headers } });
}

/**
 * 突发层（ADR-0305 §7）：MAC 通过后、进 DO 前，先按地址（令牌哈希，不拿原文当键）再按所有者过 Workers Rate Limiting binding。
 * 被拒的那一层名；都放行 = null。按地址被拒不再消耗所有者的额度。
 */
async function burstLimited(
  env: Env,
  userId: string,
  tokenHash: string,
): Promise<"address" | "owner" | null> {
  if (!(await env.WEBHOOK_ADDRESS_LIMITER.limit({ key: tokenHash })).success) return "address";
  if (!(await env.WEBHOOK_OWNER_LIMITER.limit({ key: userId })).success) return "owner";
  return null;
}

/** 读 body 至多 64 KiB：超了 → `{ tooLarge: 字节数 }`（413）。`Content-Length` 声明超限的不读。 */
async function readCapped(
  request: Request,
): Promise<{ readonly body: Uint8Array<ArrayBuffer> } | { readonly tooLarge: number }> {
  const declared = request.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > WEBHOOK_MAX_BODY_BYTES) {
    return { tooLarge: Number(declared) };
  }
  if (request.body === null) return { body: new Uint8Array(0) };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > WEBHOOK_MAX_BODY_BYTES) {
      await reader.cancel();
      return { tooLarge: total };
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { body };
}

/** 去重键 header：trim 后为空 = 没有；超长按 `sha256:<hex>` 存，库里不留任意长的外部串。 */
async function dedupeHeader(request: Request, name: string): Promise<string | null> {
  const value = request.headers.get(name)?.trim() ?? "";
  if (value === "") return null;
  if (value.length <= WEBHOOK_DEDUPE_KEY_MAX_CHARS) return value;
  return `sha256:${await sha256Hex(new TextEncoder().encode(value))}`;
}

/** 来源 IP + 国家（投递记录排查泄露用，ADR-0305 §3）：CF 边缘注入，本地 / 测试里可能没有。 */
function sourceOf(request: Request): Pick<WebhookRequestMeta, "sourceIp" | "sourceCountry"> {
  const ip = request.headers.get("cf-connecting-ip")?.slice(0, 64) ?? null;
  const country = (request as Request<unknown, IncomingRequestCfProperties>).cf?.country;
  return {
    sourceIp: ip === "" ? null : ip,
    sourceCountry: typeof country === "string" ? country.slice(0, 8) : null,
  };
}

/** hooks 主机名上的全部请求都进这里。 */
export async function handleWebhookRequest(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") {
    return new Response(JSON.stringify({ error: "METHOD_NOT_ALLOWED" }), {
      status: 405,
      headers: { ...JSON_HEADERS, allow: "POST" },
    });
  }
  const opened = await openRoutineWebhookPath(
    await routineWebhookKeyRing(env),
    new URL(request.url).pathname,
  );
  if (opened === null) return notFound();
  const tokenHash = await routineWebhookTokenHash(opened.raw);
  const limited = await burstLimited(env, opened.userId, tokenHash);
  if (limited !== null) {
    new BotMetrics(
      env.BOT_METRICS,
      () => opened.userId,
      () => "",
    ).webhookRateLimited(limited);
    logOutcome("rate_limited", opened.userId);
    return json(429, { error: "RATE_LIMITED" }, { "retry-after": String(WEBHOOK_RETRY_AFTER_SEC) });
  }
  const owner = env.BOT_OWNER.getByName(opened.userId);
  const meta: WebhookRequestMeta = {
    tokenHash,
    contentType: request.headers.get("content-type")?.slice(0, 200) ?? null,
    ...sourceOf(request),
  };
  const read = await readCapped(request);
  if ("tooLarge" in read) {
    await owner.routines().recordOversizedWebhookDelivery({ ...meta, bytes: read.tooLarge });
    logOutcome("too_large", opened.userId);
    return json(413, { error: "PAYLOAD_TOO_LARGE" });
  }
  const { body } = read;
  const outcome = await owner.routines().acceptWebhookDelivery({
    ...meta,
    bytes: body.byteLength,
    bodySha256: await sha256Hex(body),
    // 不看 Content-Type，一律按 UTF-8 解码（非法字节替换）；gzip 不支持，按原始字节降级（ADR-0305 §2）。
    body: new TextDecoder("utf-8", { fatal: false }).decode(body),
    idempotencyKey: await dedupeHeader(request, "idempotency-key"),
    webhookId: await dedupeHeader(request, "webhook-id"),
  });
  logOutcome(outcome.kind, opened.userId);
  switch (outcome.kind) {
    case "not_found":
      return notFound();
    case "inactive":
      return json(409, { error: "ROUTINE_INACTIVE", reason: outcome.reason });
    case "stale":
      return json(422, { error: "SIGNAL_STALE" });
    case "duplicate":
      return json(200, webhookDuplicateBody(outcome));
    case "daily_limit":
      return json(429, { error: "DAILY_LIMIT" }, { "retry-after": String(outcome.retryAfterSec) });
    case "busy":
      return json(
        429,
        { error: "ROUTINE_BUSY" },
        { "retry-after": String(WEBHOOK_RETRY_AFTER_SEC) },
      );
    case "accepted":
      return json(202, { deliveryId: outcome.deliveryId, runId: outcome.runId });
  }
}

/** 🔒 只记结局码与 user_id，不记路径 / 令牌 / 内容。 */
function logOutcome(outcome: string, userId: string): void {
  console.log(JSON.stringify({ event: "routine_webhook_request", outcome, user_id: userId }));
}
