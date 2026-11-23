/**
 * `/api/csp-report/v1` —— web 壳强制 CSP 的违规上报端点（SIGLA-1397）。
 *
 * 为什么要它：CSP 转强制后，漏列的源在用户浏览器里是**静默被拦**（请求失败 / 功能缺一块），只有违规
 * 报告能让我们看见。web 的策略同时写 `report-to`（Chromium，Reporting API，`application/reports+json`
 * 数组）与 `report-uri`（Firefox / Safari，`application/csp-report` 单对象），两种都收。
 *
 * 只做一件事：每条违规打一行结构化 `console.warn`（`event: "csp-violation"`），观察走 `wrangler tail`。
 * 不落库、不鉴权——报告体由浏览器生成、谁都能伪造，它只是诊断信号，不驱动任何业务逻辑。
 * 🔒 URL 只留 origin + path：query / fragment 里可能有地址、配对 token 之类，不进日志。
 */
import { Hono } from "hono";

import type { ServerEnv } from "../../bindings";
import { json } from "../../http";
import { rateLimited } from "../../middleware/ipRateLimit";
import { methodGate } from "../../middleware/methodGate";

/** 一次报告体的上限：浏览器批量投递 Reporting API 报告也远到不了这个量级。 */
const MAX_BODY_BYTES = 64 * 1024;
const MAX_SAMPLE_CHARS = 120;
/** 单个请求最多记几条：Reporting API 一批可装上百条，伪造的批量报告不能把日志灌满。 */
const MAX_LOGGED_PER_REQUEST = 20;

interface CspViolation {
  readonly event: "csp-violation";
  readonly directive: string | null;
  readonly blocked: string | null;
  readonly document: string | null;
  readonly source: string | null;
  readonly sample: string | null;
  readonly disposition: string | null;
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** 去掉 query / fragment；`inline` / `eval` 这类非 URL 关键字原样保留。 */
function stripUrl(value: unknown): string | null {
  const raw = text(value);
  if (raw === null) return null;
  try {
    const url = new URL(raw);
    return `${url.origin}${url.pathname}`;
  } catch {
    return raw;
  }
}

function sourceLocation(file: unknown, line: unknown): string | null {
  const location = stripUrl(file);
  if (location === null) return null;
  return typeof line === "number" && line > 0 ? `${location}:${line}` : location;
}

function violation(fields: {
  directive: unknown;
  blocked: unknown;
  document: unknown;
  sourceFile: unknown;
  line: unknown;
  sample: unknown;
  disposition: unknown;
}): CspViolation {
  return {
    event: "csp-violation",
    directive: text(fields.directive),
    blocked: stripUrl(fields.blocked),
    document: stripUrl(fields.document),
    source: sourceLocation(fields.sourceFile, fields.line),
    sample: text(fields.sample)?.slice(0, MAX_SAMPLE_CHARS) ?? null,
    disposition: text(fields.disposition),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 两种报告格式 → 违规列表；形状不认识返回 null。 */
export function parseCspReports(payload: unknown): CspViolation[] | null {
  // Reporting API（report-to）：报告数组，只取 csp-violation 类型。
  if (Array.isArray(payload)) {
    return payload
      .filter((report) => isRecord(report) && report["type"] === "csp-violation")
      .flatMap((report) => {
        const body = (report as Record<string, unknown>)["body"];
        if (!isRecord(body)) return [];
        return [
          violation({
            directive: body["effectiveDirective"],
            blocked: body["blockedURL"],
            document: body["documentURL"],
            sourceFile: body["sourceFile"],
            line: body["lineNumber"],
            sample: body["sample"],
            disposition: body["disposition"],
          }),
        ];
      });
  }
  // legacy report-uri：`{ "csp-report": { ... } }`。
  if (isRecord(payload) && isRecord(payload["csp-report"])) {
    const report = payload["csp-report"];
    return [
      violation({
        directive: report["effective-directive"] ?? report["violated-directive"],
        blocked: report["blocked-uri"],
        document: report["document-uri"],
        sourceFile: report["source-file"],
        line: report["line-number"],
        sample: report["script-sample"],
        disposition: report["disposition"],
      }),
    ];
  }
  return null;
}

export const cspReportRoutes = new Hono<ServerEnv>();

cspReportRoutes.all("/", methodGate("POST"), async (c) => {
  // 独立配额桶（`csp:` 前缀）：违规风暴不能吃掉同一 IP 在业务端点上的 60 次 / 分钟。
  const clientId = `csp:${c.req.header("CF-Connecting-IP") ?? "unknown"}`;
  if (rateLimited(clientId, c.get("nowMs"))) return json({ error: "rate limited" }, 429);

  // 先看声明长度，超限不读 body；声明缺失 / 撒谎时再按实际字节兜一次。
  const declared = Number(c.req.header("content-length") ?? "0");
  if (declared > MAX_BODY_BYTES) return json({ error: "payload too large" }, 413);
  const bytes = await c.req.arrayBuffer();
  if (bytes.byteLength > MAX_BODY_BYTES) return json({ error: "payload too large" }, 413);

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return json({ error: "invalid report" }, 400);
  }
  const violations = parseCspReports(payload);
  if (violations === null) return json({ error: "invalid report" }, 400);

  for (const entry of violations.slice(0, MAX_LOGGED_PER_REQUEST)) {
    console.warn(JSON.stringify(entry));
  }
  return new Response(null, { status: 204 });
});
