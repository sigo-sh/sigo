// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { createServerApp } from "../../app";
import { rateLimited } from "../../middleware/ipRateLimit";

const ENV = { SIGLA_ENV: "staging" };

function post(body: string, contentType: string, headers: Record<string, string> = {}) {
  return createServerApp({ now: () => 1_000 }).request(
    new Request("https://api.testnet.sigla.pro/api/csp-report/v1", {
      method: "POST",
      headers: { "content-type": contentType, ...headers },
      body,
    }),
    undefined,
    ENV,
  );
}

/** 取本次请求里打出的 `csp-violation` 结构化日志行。 */
function loggedViolations(spy: ReturnType<typeof vi.spyOn>) {
  return spy.mock.calls.map(
    ([line]: unknown[]) => JSON.parse(String(line)) as Record<string, unknown>,
  );
}

afterEach(() => vi.restoreAllMocks());

describe("POST /api/csp-report/v1 —— 强制 CSP 的违规上报（SIGLA-1397）", () => {
  it("Reporting API（report-to，application/reports+json）：逐条记一行结构化日志，回 204", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await post(
      JSON.stringify([
        {
          type: "csp-violation",
          url: "https://testnet.sigla.pro/en-US/portfolio?tab=history",
          body: {
            documentURL: "https://testnet.sigla.pro/en-US/portfolio?tab=history",
            effectiveDirective: "connect-src",
            blockedURL: "https://dev.indexer.api.across.to/hyperliquid-transfers?user=0xabc",
            disposition: "enforce",
            sourceFile: "https://testnet.sigla.pro/assets/index-abc.js",
            lineNumber: 12,
            sample: "",
          },
        },
        { type: "deprecation", url: "https://testnet.sigla.pro/", body: {} },
      ]),
      "application/reports+json",
    );

    expect(res.status).toBe(204);
    expect(loggedViolations(warn)).toEqual([
      {
        event: "csp-violation",
        directive: "connect-src",
        blocked: "https://dev.indexer.api.across.to/hyperliquid-transfers",
        document: "https://testnet.sigla.pro/en-US/portfolio",
        source: "https://testnet.sigla.pro/assets/index-abc.js:12",
        sample: "",
        disposition: "enforce",
      },
    ]);
  });

  it("legacy report-uri（application/csp-report）也收：Firefox / Safari 只走这条", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await post(
      JSON.stringify({
        "csp-report": {
          "document-uri": "https://sigla.pro/en-US/trade/ETH",
          "effective-directive": "script-src-elem",
          "blocked-uri": "inline",
          disposition: "enforce",
          "script-sample": "window.evil()",
        },
      }),
      "application/csp-report",
    );

    expect(res.status).toBe(204);
    expect(loggedViolations(warn)).toEqual([
      {
        event: "csp-violation",
        directive: "script-src-elem",
        blocked: "inline",
        document: "https://sigla.pro/en-US/trade/ETH",
        source: null,
        sample: "window.evil()",
        disposition: "enforce",
      },
    ]);
  });

  it("🔒 query / fragment 不进日志——URL 里可能带地址或签名参数", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await post(
      JSON.stringify({
        "csp-report": {
          "document-uri": "https://sigla.pro/pair?token=secret#frag",
          "violated-directive": "img-src",
          "blocked-uri": "https://evil.example/x.png?leak=1",
        },
      }),
      "application/csp-report",
    );

    const [entry] = loggedViolations(warn);
    expect(entry).toMatchObject({
      directive: "img-src",
      blocked: "https://evil.example/x.png",
      document: "https://sigla.pro/pair",
    });
  });

  it("超长 sample 截断到 120 字符，日志不被灌爆", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await post(
      JSON.stringify({
        "csp-report": { "effective-directive": "script-src", "script-sample": "x".repeat(5_000) },
      }),
      "application/csp-report",
    );

    expect(String(loggedViolations(warn)[0]?.["sample"])).toHaveLength(120);
  });

  it("请求体超 64 KiB → 413，不解析不记日志", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await post("x".repeat(64 * 1024 + 1), "application/csp-report");

    expect(res.status).toBe(413);
    expect(warn).not.toHaveBeenCalled();
  });

  it("Content-Length 声明超限 → 直接 413，不读 body", async () => {
    const res = await post("{}", "application/csp-report", {
      "content-length": String(10_000_000),
    });

    expect(res.status).toBe(413);
  });

  it("一批报告最多记 20 条，伪造的大批量不灌满日志", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const report = { type: "csp-violation", body: { effectiveDirective: "img-src" } };
    await post(
      JSON.stringify(Array.from({ length: 50 }, () => report)),
      "application/reports+json",
    );

    expect(warn).toHaveBeenCalledTimes(20);
  });

  it("独立配额桶：违规风暴被限流时，同 IP 的业务端点不受牵连", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = createServerApp({ now: () => 5_000 });
    const headers = { "content-type": "application/csp-report", "CF-Connecting-IP": "10.9.9.9" };
    const body = JSON.stringify({ "csp-report": { "effective-directive": "img-src" } });
    let last = 0;
    for (let i = 0; i < 61; i++) {
      const res = await app.request(
        new Request("https://api.testnet.sigla.pro/api/csp-report/v1", {
          method: "POST",
          headers,
          body,
        }),
        undefined,
        ENV,
      );
      last = res.status;
    }
    expect(last).toBe(429);

    // 业务端点共用的 `ipRateLimit` 桶按裸 IP 计——这一发是它窗口里的第 1 次，不该被限。
    expect(rateLimited("10.9.9.9", 5_000)).toBe(false);
  });

  it("非 JSON / 形状不对 → 400，不记日志", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect((await post("not json", "application/csp-report")).status).toBe(400);
    expect((await post(JSON.stringify({ hello: 1 }), "application/csp-report")).status).toBe(400);
    expect(warn).not.toHaveBeenCalled();
  });

  it("GET → 405（单方法端点契约）", async () => {
    const res = await createServerApp().request(
      new Request("https://api.testnet.sigla.pro/api/csp-report/v1"),
      undefined,
      ENV,
    );
    expect(res.status).toBe(405);
  });

  it("预检放行 allowlist 来源（reports+json 非 CORS 安全类型，浏览器会先发 OPTIONS）", async () => {
    const res = await createServerApp().request(
      new Request("https://api.testnet.sigla.pro/api/csp-report/v1", {
        method: "OPTIONS",
        headers: {
          Origin: "https://testnet.sigla.pro",
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "content-type",
        },
      }),
      undefined,
      ENV,
    );
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://testnet.sigla.pro");
  });
});
