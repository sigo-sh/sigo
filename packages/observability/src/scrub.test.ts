import type { Breadcrumb, Event } from "@sentry/core";
import { describe, expect, it } from "vitest";

import { CANARIES, leakedCanaries } from "./canaries";
import { maskText, scrubBreadcrumb, scrubEvent } from "./scrub";

const C = CANARIES;
const HASHED_USER = "0123456789abcdef";

/** 所有金丝雀塞进一句话：console / 自定义 breadcrumb 这类整条丢弃的载体用它。 */
const everything = Object.values(C).join(" | ");

/**
 * 自由文本（消息 / 异常 value）里能被正则遮住的金丝雀。聊天正文与订单 JSON 不在内：ADR-0317 §3 的遮蔽只认
 * 地址 / 签名 / 私钥 / 邮箱 / Bearer / URL query，它们一旦被代码拼进消息原文就出境——防线是白名单字段
 * （params / extra / request 体整块丢弃）加代码不把业务正文拼进 Error 消息。
 */
const maskable = [
  C.masterAddress,
  C.agentPrivateKey,
  C.signature,
  C.email,
  C.bearer,
  C.queryUrl,
].join(" | ");

/** 白名单外的字段：每个都装满金丝雀，脱敏后必须整块消失。 */
const offListFields = {
  extra: { order: C.orderPayload, chat: C.chatBody },
  request: {
    url: C.queryUrl,
    method: "POST",
    data: C.orderPayload,
    headers: { authorization: C.bearer },
    cookies: { session: C.agentPrivateKey },
    query_string: "token=canary-query-secret",
  },
  user: { id: C.masterAddress, email: C.email, ip_address: "203.0.113.9" },
  tags: { wallet: C.masterAddress, runtime: "web" },
  contexts: {
    wallet: { address: C.masterAddress },
    orderState: { order: C.orderPayload },
    trace: {
      trace_id: "a".repeat(32),
      span_id: "b".repeat(16),
      data: { "http.query": "token=canary-query-secret", "sentry.op": "http.server" },
    },
  },
  fingerprint: [C.chatBody],
  modules: { [C.email]: "1.0.0" },
  server_name: C.email,
} satisfies Partial<Event>;

function canaryException(): Event {
  return {
    event_id: "e".repeat(32),
    level: "error",
    platform: "javascript",
    release: "sigla-web@1.0.0+abc",
    environment: "testnet",
    exception: {
      values: [
        {
          type: "Error",
          value: `submit failed ${C.masterAddress} ${C.agentPrivateKey} ${C.signature} ${C.email} ${C.bearer} ${C.queryUrl}`,
          mechanism: { type: "onerror", handled: false, data: { chat: C.chatBody } },
          stacktrace: {
            frames: [
              {
                filename: "https://testnet.sigla.pro/assets/app.js?sig=canary-query-secret",
                abs_path: "https://testnet.sigla.pro/assets/app.js?sig=canary-query-secret",
                function: "submitOrder",
                lineno: 10,
                colno: 5,
                in_app: true,
                vars: { order: C.orderPayload, key: C.agentPrivateKey },
                context_line: `const chat = "${C.chatBody}"`,
                pre_context: [C.orderPayload],
                post_context: [C.email],
              },
            ],
          },
        },
      ],
    },
    breadcrumbs: [
      { category: "console", message: everything, level: "log" },
      { category: "ui.click", message: `button[aria-label="${C.chatBody}"]` },
    ],
    ...offListFields,
  };
}

describe("scrubEvent：金丝雀夹具（每类事件一份）", () => {
  it("异常事件", () => {
    const scrubbed = scrubEvent(canaryException());

    expect(leakedCanaries(JSON.stringify(scrubbed))).toEqual([]);
    expect(scrubbed?.exception?.values?.[0]).toMatchObject({
      type: "Error",
      mechanism: { type: "onerror", handled: false },
      stacktrace: {
        frames: [
          {
            filename: "https://testnet.sigla.pro/assets/app.js",
            function: "submitOrder",
            lineno: 10,
            colno: 5,
            in_app: true,
          },
        ],
      },
    });
  });

  it("消息事件（message 与 logentry 两种形状）", () => {
    const scrubbed = scrubEvent({
      level: "warning",
      message: maskable,
      logentry: { message: maskable, params: [C.orderPayload, C.chatBody] },
      ...offListFields,
    });

    expect(leakedCanaries(JSON.stringify(scrubbed))).toEqual([]);
    expect(scrubbed?.message).toContain("0x[redacted]");
  });

  it("transaction 事件（根 span、子 span、measurements）", () => {
    const scrubbed = scrubEvent({
      type: "transaction",
      transaction: `/en-US/portfolio/${C.masterAddress}`,
      transaction_info: { source: "url" },
      start_timestamp: 1,
      timestamp: 2,
      spans: [
        {
          span_id: "c".repeat(16),
          trace_id: "a".repeat(32),
          parent_span_id: "b".repeat(16),
          op: "http.client",
          description: `POST ${C.queryUrl}`,
          status: "ok",
          start_timestamp: 1,
          timestamp: 2,
          data: { "http.request.body": C.orderPayload, "sentry.op": "http.client" },
        },
      ],
      measurements: { lcp: { value: 1200, unit: "millisecond" } },
      ...offListFields,
    });

    expect(leakedCanaries(JSON.stringify(scrubbed))).toEqual([]);
    expect(scrubbed?.spans?.[0]).toMatchObject({
      op: "http.client",
      data: { "sentry.op": "http.client" },
    });
    expect(scrubbed?.measurements).toEqual({ lcp: { value: 1200, unit: "millisecond" } });
  });
});

describe("scrubBreadcrumb：金丝雀夹具（每类 breadcrumb 一份）", () => {
  it("navigation：只留 from / to 路径", () => {
    const crumb = scrubBreadcrumb({
      category: "navigation",
      message: C.chatBody,
      data: {
        from: `/trade?ref=${C.email}`,
        to: `/portfolio/${C.masterAddress}#${C.bearer}`,
        extra: C.orderPayload,
      },
    });

    expect(leakedCanaries(JSON.stringify(crumb))).toEqual([]);
    expect(crumb?.data).toEqual({ from: "/trade", to: "/portfolio/0x[redacted]" });
  });

  it("http（fetch / xhr）：只留 method / url 去 query / status_code", () => {
    for (const category of ["fetch", "xhr", "http"]) {
      const crumb = scrubBreadcrumb({
        category,
        type: "http",
        message: C.chatBody,
        data: {
          method: "POST",
          url: C.queryUrl,
          status_code: 500,
          request_body_size: 10,
          body: C.orderPayload,
        },
      });

      expect(leakedCanaries(JSON.stringify(crumb))).toEqual([]);
      expect(crumb?.data).toEqual({
        method: "POST",
        url: "https://api.testnet.sigla.pro/api/user/v1/me",
        status_code: 500,
      });
    }
  });

  it("console：整条丢弃（ADR-0317 §3 关 console breadcrumb）", () => {
    expect(
      scrubBreadcrumb({
        category: "console",
        message: everything,
        data: { arguments: [everything] },
      }),
    ).toBeNull();
  });
});

describe("白名单外字段被丢弃", () => {
  it("登记的枚举 tag（event / kind / errorClass）放行，值仍过遮蔽", () => {
    const scrubbed = scrubEvent({
      message: "boom",
      tags: {
        event: "push_consumer_failed",
        kind: "bot",
        errorClass: C.email,
        intentId: "run-1:0",
      },
    });
    expect(scrubbed?.tags).toEqual({
      event: "push_consumer_failed",
      kind: "bot",
      errorClass: expect.not.stringContaining(C.email),
    });
  });

  it("extra / request 体与头 / 未登记 contexts 与 tags / fingerprint / modules / server_name / 非哈希 user", () => {
    const scrubbed = scrubEvent({ message: "boom", ...offListFields });

    expect(scrubbed).not.toHaveProperty("extra");
    expect(scrubbed).not.toHaveProperty("fingerprint");
    expect(scrubbed).not.toHaveProperty("modules");
    expect(scrubbed).not.toHaveProperty("server_name");
    expect(scrubbed?.request).toEqual({
      method: "POST",
      url: "https://api.testnet.sigla.pro/api/user/v1/me",
    });
    expect(scrubbed?.tags).toEqual({ runtime: "web" });
    expect(Object.keys(scrubbed?.contexts ?? {})).toEqual(["trace"]);
    expect(scrubbed?.contexts?.trace).toEqual({
      trace_id: "a".repeat(32),
      span_id: "b".repeat(16),
      data: { "sentry.op": "http.server" },
    });
    expect(scrubbed).not.toHaveProperty("user");
  });

  it("哈希过的 user.id 保留，其余 user 字段丢弃", () => {
    const scrubbed = scrubEvent({ message: "x", user: { id: HASHED_USER, email: C.email } });

    expect(scrubbed?.user).toEqual({ id: HASHED_USER });
  });

  it("未登记的 breadcrumb 类别（ui.click / 自定义）丢弃", () => {
    const crumbs: Breadcrumb[] = [
      { category: "ui.click", message: C.chatBody },
      { category: "my.custom", data: { order: C.orderPayload } },
    ];

    expect(crumbs.map(scrubBreadcrumb)).toEqual([null, null]);
  });
});

describe("maskText", () => {
  it("遮蔽 0x 长 hex、Bearer、JWT、邮箱、URL query，并截断到 200 字符", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl";
    const masked = maskText(`${C.masterAddress} ${C.bearer} ${jwt} ${C.email} ${C.queryUrl}`);

    expect(masked).toBe(
      "0x[redacted] Bearer [redacted] [jwt] [email] https://api.testnet.sigla.pro/api/user/v1/me?[redacted]",
    );
    expect(maskText("x".repeat(500))).toHaveLength(200);
  });

  it("不误伤 32 hex 的 trace id 与普通问号", () => {
    expect(maskText(`trace ${"a".repeat(32)} why?`)).toBe(`trace ${"a".repeat(32)} why?`);
  });
});
