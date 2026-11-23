/**
 * `POST /api/ops/v1/alerts/sentry`：Sentry 告警 → 飞书运营群的中继（ADR-0317 §6，SIG-60）。
 *
 * 门 = Sentry webhook 签名，不走运营台的会话门（`opsAccess`）：Sentry 是服务端到服务端调用，拿不到运营台会话。
 * 故本路由挂在 `opsRoutes` 之前、不限主机名；`Sentry-Hook-Signature` = 以内部集成的 client secret（`SENTRY_WEBHOOK_SECRET`）
 * 对**原始请求体**做 HMAC-SHA256 的 hex（https://docs.sentry.io/organization/integrations/integration-platform/webhooks/），
 * 常量时间比较；secret 未配 = 503（fail closed），签名不对 = 401。
 *
 * 转发体只含白名单四项：标题、项目、级别、链接（链接只放 `*.sentry.io`）。事件详情、栈、tag、用户一律不转。
 * 飞书未配（`FEISHU_REDLINE_WEBHOOK`）= 只记结构化日志、回 202，不让 Sentry 当成投递失败反复重试。
 */
import { Hono } from "hono";

import { maskText } from "@sigla/observability";

import type { ServerEnv } from "../../bindings";
import { json } from "../../http";
import { methodGate } from "../../middleware/methodGate";
import { postFeishuText } from "../../platform/feishu";

export const SENTRY_SIGNATURE_HEADER = "Sentry-Hook-Signature";
export const SENTRY_RESOURCE_HEADER = "Sentry-Hook-Resource";

/** 转发给飞书的全部字段。 */
export interface SentryAlertDigest {
  readonly title: string;
  readonly project: string;
  readonly level: string;
  readonly link: string | null;
}

const TITLE_MAX = 200;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const field = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined);

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value !== ""
    ? value
    : typeof value === "number"
      ? String(value)
      : undefined;

function sentryLink(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    const trusted =
      url.protocol === "https:" &&
      (url.hostname === "sentry.io" || url.hostname.endsWith(".sentry.io"));
    return trusted ? `${url.origin}${url.pathname}` : null;
  } catch {
    return null;
  }
}

/**
 * 三类告警资源各取四项（payload 形状见 Sentry 文档 webhooks/metric-alerts、issue-alerts、issues）；
 * 其余资源（installation 等）回 `null` = 不转发。
 */
export function digestSentryAlert(resource: string, payload: unknown): SentryAlertDigest | null {
  const data = field(payload, "data");
  let title: string | undefined;
  let project: string | undefined;
  let level: string | undefined;
  let link: unknown;
  switch (resource) {
    case "metric_alert": {
      const incident = field(data, "metric_alert");
      const rule = field(incident, "alert_rule");
      const projects = field(incident, "projects") ?? field(rule, "projects");
      title = text(field(data, "description_title")) ?? text(field(rule, "name"));
      project = Array.isArray(projects) ? projects.map(text).filter(Boolean).join(",") : undefined;
      level = text(field(payload, "action"));
      link = field(data, "web_url");
      break;
    }
    case "event_alert": {
      const event = field(data, "event");
      title = text(field(event, "title"));
      project = text(field(event, "project"));
      level = text(field(event, "level"));
      link = field(event, "web_url");
      break;
    }
    case "issue": {
      const issue = field(data, "issue");
      title = text(field(issue, "title"));
      project = text(field(field(issue, "project"), "slug"));
      level = text(field(issue, "level"));
      link = field(issue, "web_url") ?? field(issue, "permalink");
      break;
    }
    default:
      return null;
  }
  return {
    title: maskText(title ?? "(untitled)").slice(0, TITLE_MAX),
    project: maskText(project ?? "unknown"),
    level: maskText(level ?? "unknown"),
    link: sentryLink(link),
  };
}

export function formatSentryAlert(digest: SentryAlertDigest): string {
  return [
    `[Sentry · ${digest.level}] ${digest.title}`,
    `项目：${digest.project}`,
    ...(digest.link === null ? [] : [digest.link]),
  ].join("\n");
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[0-9a-f]{64}$/i.test(hex)) return null;
  const bytes = new Uint8Array(32);
  for (let index = 0; index < 32; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

/** HMAC-SHA256(secret, rawBody) 与头里的 hex 比对；`crypto.subtle.verify` 自带常量时间比较。 */
export async function verifySentrySignature(
  secret: string,
  rawBody: ArrayBuffer,
  signature: string | undefined,
): Promise<boolean> {
  const expected = signature === undefined ? null : hexToBytes(signature.trim());
  if (expected === null) return false;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify("HMAC", key, expected, rawBody);
}

export const opsSentryAlertRoutes = new Hono<ServerEnv>();

opsSentryAlertRoutes.all("/sentry", methodGate("POST"), async (c) => {
  c.header("Cache-Control", "no-store");
  const secret = c.env.SENTRY_WEBHOOK_SECRET;
  if (!secret) return json({ error: "alerts relay not configured" }, 503);

  const rawBody = await c.req.raw.arrayBuffer();
  if (!(await verifySentrySignature(secret, rawBody, c.req.header(SENTRY_SIGNATURE_HEADER)))) {
    return json({ error: "invalid signature" }, 401);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(rawBody));
  } catch {
    return json({ error: "invalid json" }, 400);
  }
  const resource = c.req.header(SENTRY_RESOURCE_HEADER) ?? "";
  const digest = digestSentryAlert(resource, payload);
  if (digest === null) return c.body(null, 204);

  const webhookUrl = c.env.FEISHU_REDLINE_WEBHOOK;
  if (!webhookUrl) {
    console.warn(JSON.stringify({ event: "sentry_alert_unrouted", resource, level: digest.level }));
    return json({ forwarded: false }, 202);
  }
  try {
    await postFeishuText(
      { url: webhookUrl, secret: c.env.FEISHU_REDLINE_SECRET },
      formatSentryAlert(digest),
      c.get("nowMs"),
    );
  } catch (error) {
    // 不进 onError / reportError：上报会生成新 issue，「新 issue」规则又回推到本中继，飞书持续失败时自激成环（SIG-45 review #7）。
    // 只打结构化日志 + 502，让 Sentry 记一次投递失败。
    console.error(
      JSON.stringify({
        event: "sentry_alert_forward_failed",
        resource,
        errorClass: error instanceof Error ? error.name : typeof error,
      }),
    );
    return json({ forwarded: false }, 502);
  }
  return json({ forwarded: true }, 200);
});
