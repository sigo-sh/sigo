// @vitest-environment node
/**
 * Sentry 告警 → 飞书中继（SIG-60）：签名门（缺 secret 503 / 签名错 401）与转发体白名单（只有标题、项目、级别、链接）。
 * 飞书 webhook 用替身 fetch 接住，断言发出去的 body。
 */
import { createHmac } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { reportError } from "@sigla/observability/cloudflare";
import { CANARIES, leakedCanaries } from "@sigla/observability/testing";

import { createServerApp } from "../../app";
import type { Env } from "../../bindings";

// 断言飞书失败时不走 reportError（防自激回路）：包一层 spy，行为照旧
vi.mock("@sigla/observability/cloudflare", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sigla/observability/cloudflare")>();
  return { ...actual, reportError: vi.fn(actual.reportError) };
});

const SECRET = "sentry-client-secret-test";
const FEISHU = "https://open.feishu.cn/open-apis/bot/v2/hook/test-hook";
const NOW = 1_752_800_000_000;
const ENV: Env = {
  SENTRY_WEBHOOK_SECRET: SECRET,
  FEISHU_REDLINE_WEBHOOK: FEISHU,
  FEISHU_REDLINE_SECRET: "feishu-sign-secret",
};

const METRIC_ALERT = {
  action: "critical",
  actor: { type: "application", id: "sentry", name: "Sentry" },
  data: {
    description_title: "Critical: trade.order.submit 10m failure rate > 5%",
    description_text: `failure rate 7% ${CANARIES.masterAddress} ${CANARIES.email}`,
    web_url: "https://sigla.sentry.io/alerts/rules/details/1/?alert=9&token=canary-query-secret",
    metric_alert: {
      alert_rule: { name: "trade.order.submit", projects: ["sigla-web"], query: CANARIES.chatBody },
      projects: ["sigla-web"],
    },
  },
  installation: { uuid: "x" },
};

function sign(body: string, secret = SECRET): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

function relay(
  payload: unknown,
  init: { resource?: string; signature?: string | null; env?: Env } = {},
): Promise<Response> {
  const body = JSON.stringify(payload);
  const headers = new Headers({ "content-type": "application/json" });
  headers.set("Sentry-Hook-Resource", init.resource ?? "metric_alert");
  if (init.signature !== null) headers.set("Sentry-Hook-Signature", init.signature ?? sign(body));
  const request = new Request("https://api.testnet.sigla.pro/api/ops/v1/alerts/sentry", {
    method: "POST",
    headers,
    body,
  });
  return Promise.resolve(
    createServerApp({ now: () => NOW }).request(request, undefined, init.env ?? ENV),
  );
}

function stubFeishu() {
  const posted: { url: string; body: Record<string, unknown> }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      posted.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      return Promise.resolve(Response.json({ code: 0, msg: "success" }));
    }),
  );
  return posted;
}

afterEach(() => vi.unstubAllGlobals());

describe("POST /api/ops/v1/alerts/sentry —— 签名门", () => {
  it("签名错 → 401，不转发", async () => {
    const posted = stubFeishu();
    const res = await relay(METRIC_ALERT, { signature: sign("other body") });
    expect(res.status).toBe(401);
    expect(posted).toEqual([]);
  });

  it("用错 secret 签 / 缺签名头 / 非 hex → 401", async () => {
    stubFeishu();
    const body = JSON.stringify(METRIC_ALERT);
    expect((await relay(METRIC_ALERT, { signature: sign(body, "wrong") })).status).toBe(401);
    expect((await relay(METRIC_ALERT, { signature: null })).status).toBe(401);
    expect((await relay(METRIC_ALERT, { signature: "zz" })).status).toBe(401);
  });

  it("secret 未配 → 503（fail closed）", async () => {
    stubFeishu();
    const res = await relay(METRIC_ALERT, { env: { FEISHU_REDLINE_WEBHOOK: FEISHU } });
    expect(res.status).toBe(503);
  });

  it("不走运营台会话门：公共 API 主机上、无 cookie 也能进（门是签名）", async () => {
    stubFeishu();
    expect((await relay(METRIC_ALERT)).status).toBe(200);
  });

  it("非 POST → 405", async () => {
    const res = await createServerApp({ now: () => NOW }).request(
      "https://api.testnet.sigla.pro/api/ops/v1/alerts/sentry",
      undefined,
      ENV,
    );
    expect(res.status).toBe(405);
  });
});

describe("POST /api/ops/v1/alerts/sentry —— 转发体白名单", () => {
  it("metric alert：飞书只收到标题 / 项目 / 级别 / 链接（链接去 query），带飞书签名", async () => {
    const posted = stubFeishu();
    const res = await relay(METRIC_ALERT);

    expect(res.status).toBe(200);
    expect(posted).toHaveLength(1);
    expect(posted[0]?.url).toBe(FEISHU);
    const body = posted[0]!.body;
    expect(Object.keys(body).sort()).toEqual(["content", "msg_type", "sign", "timestamp"]);
    expect(body["timestamp"]).toBe(String(NOW / 1000));
    expect(body["content"]).toEqual({
      text: [
        "[Sentry · critical] Critical: trade.order.submit 10m failure rate > 5%",
        "项目：sigla-web",
        "https://sigla.sentry.io/alerts/rules/details/1/",
      ].join("\n"),
    });
    expect(leakedCanaries(JSON.stringify(posted))).toEqual([]);
  });

  it("issue alert（event_alert）：取事件标题 / 级别 / 链接", async () => {
    const posted = stubFeishu();
    await relay(
      {
        action: "triggered",
        data: {
          event: {
            title: `TypeError: boom ${CANARIES.masterAddress}`,
            level: "error",
            project: 4508,
            web_url: "https://sigla.sentry.io/issues/1/events/abc/",
            user: { email: CANARIES.email },
            request: { url: CANARIES.queryUrl },
          },
          triggered_rule: "dead letter",
        },
      },
      { resource: "event_alert" },
    );

    const text = (posted[0]?.body["content"] as { text: string }).text;
    expect(text.split("\n")).toEqual([
      expect.stringMatching(/^\[Sentry · error\] TypeError: boom /),
      "项目：4508",
      "https://sigla.sentry.io/issues/1/events/abc/",
    ]);
    expect(leakedCanaries(JSON.stringify(posted))).toEqual([]);
  });

  it("非 sentry.io 的链接不转", async () => {
    const posted = stubFeishu();
    await relay({
      ...METRIC_ALERT,
      data: { ...METRIC_ALERT.data, web_url: "https://evil.example/sentry.io/x" },
    });
    expect((posted[0]?.body["content"] as { text: string }).text).not.toContain("evil");
  });

  it("installation 等非告警资源 → 204，不转发", async () => {
    const posted = stubFeishu();
    const res = await relay({ action: "created" }, { resource: "installation" });
    expect(res.status).toBe(204);
    expect(posted).toEqual([]);
  });

  it("飞书未配 → 202，只记日志", async () => {
    const posted = stubFeishu();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const res = await relay(METRIC_ALERT, { env: { SENTRY_WEBHOOK_SECRET: SECRET } });
    expect(res.status).toBe(202);
    expect(posted).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("sentry_alert_unrouted"));
    warn.mockRestore();
  });

  it("飞书拒收 → 502 + 结构化日志，不调 reportError（避免新 issue 回推中继自激，SIG-45 review #7）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(Response.json({ code: 19021, msg: "sign match fail" }))),
    );
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(reportError).mockClear();
    const res = await relay(METRIC_ALERT);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ forwarded: false });
    expect(error).toHaveBeenCalledWith(expect.stringContaining("sentry_alert_forward_failed"));
    expect(reportError).not.toHaveBeenCalled();
    error.mockRestore();
  });
});
