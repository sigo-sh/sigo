// 云电脑出网 Worker 入口（SIGLA-2198，ADR-0256 §1–§3、§7）：经 `exports.ComputerEgress({ props })` 打真入口——容器拦截进来的请求
// 就是这样到它的。🔒 **放行路径的上游一律替身化**：每例先把 `globalThis.fetch` 换成「意外出站即抛」，要放行的用例再换成记录 +
// 回替身响应，断言转发出去的 URL / 方法、剥掉的 `Host`，以及替身响应原样回来。测试永不打真网
//（`api.hyperliquid-testnet.xyz` 在 CI 的 workerd 里会挂到 15 s 超时，见 SIGLA-2198 遗留）。
// 断言只看对外可观察的：放行（上游的响应原样回来）/ 拒绝（403 / 429 + 说明正文）、KV 白名单覆盖、读失败 fail-closed、令牌桶。
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

let ownerSeq = 0;

/** 每个用例一个新所有者：令牌桶按 (所有者, host) 计，互不串。 */
function egress() {
  ownerSeq += 1;
  const ownerId = `egress-owner-${String(ownerSeq)}`;
  const entry = exports.ComputerEgress({ props: { ownerId } });
  return {
    ownerId,
    fetch: (url: string, init: RequestInit = {}) => entry.fetch(new Request(url, init)),
  };
}

const HL_ORIGIN = "https://api.hyperliquid-testnet.xyz";
const HL_INFO = `${HL_ORIGIN}/info`;

function hlInfo(type: string): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type }),
  };
}

/** 一次转发到上游的请求（`egress` 里 `fetch` 收到的）。 */
interface ForwardedRequest {
  readonly url: string;
  readonly method: string;
  readonly host: string | null;
  readonly body: string;
}

/**
 * 拦掉上游：记下每一次转发的 URL / 方法 / `Host` / 请求体，按 `respond` 回替身。
 * 返回的 `calls` 就是「请求确实被转出去了」的唯一证据。
 */
function mockUpstream(respond: (request: ForwardedRequest) => Response | Promise<Response>): {
  readonly calls: ForwardedRequest[];
} {
  const calls: ForwardedRequest[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const request = new Request(input as RequestInfo, init);
    const forwarded = {
      url: request.url,
      method: request.method,
      host: request.headers.get("host"),
      body: request.body === null ? "" : await request.text(),
    };
    calls.push(forwarded);
    return respond(forwarded);
  });
  return { calls };
}

// 预热：首次打 `ComputerEgress` 入口要初始化模块与 BotComputer DO（令牌桶），全量 affected 并发跑（CI test job / `pnpm check`）时这次冷启动会吃满第一例的
// 15 s 预算。放行路径走一遍（上游替身）把冷启动挪到这里，单例超时只量用例本身。
beforeAll(async () => {
  mockUpstream(() => new Response("{}", { headers: { "Content-Type": "application/json" } }));
  await egress().fetch(HL_INFO, hlInfo("meta"));
  await env.BOT_CONFIG.delete("computer");
  vi.restoreAllMocks();
}, 60_000);

beforeEach(() => {
  // 缺省：这一例不该出网，任何放行后的上游调用都算失败（真打外网在 CI 会超时）。
  vi.spyOn(globalThis, "fetch").mockImplementation(() =>
    Promise.reject(new Error("unexpected outbound fetch")),
  );
});

afterEach(async () => {
  await env.BOT_CONFIG.delete("computer");
  vi.restoreAllMocks();
});

describe("ComputerEgress：缺省策略", () => {
  it("白名单内（HL POST /info）放行：上游收到 POST /info、无 Host 头，替身响应原样回来", async () => {
    const stub = { levels: [[{ px: "100.5" }]], time: 1_700_000_000_000 };
    const { calls } = mockUpstream(
      () =>
        new Response(JSON.stringify(stub), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const init: RequestInit = {
      ...hlInfo("l2Book"),
      // 客户端自带的 Host 不能被转发（上游只按判定过的 URL 走）。
      headers: { "Content-Type": "application/json", Host: "evil.example" },
    };
    // 先确认这层运行时真能带上 Host，否则下面的「剥掉」断言是空的。
    expect(new Request(HL_INFO, init).headers.get("host")).toBe("evil.example");
    const response = await egress().fetch(HL_INFO, init);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(stub);
    expect(calls).toEqual([
      { url: HL_INFO, method: "POST", host: null, body: '{"type":"l2Book"}' },
    ]);
  });

  it("HL /exchange 命中拒绝清单：403 + 说明，请求不出去", async () => {
    const response = await egress().fetch("https://api.hyperliquid-testnet.xyz/exchange", {
      method: "POST",
      body: JSON.stringify({ action: { type: "order" } }),
    });
    expect(response.status).toBe(403);
    expect(await response.text()).toMatch(/api\.hyperliquid-testnet\.xyz is on the deny list/);
  });

  it("Sigla 自家 API 与公共链 RPC 拒", async () => {
    const box = egress();
    for (const url of [
      "https://api.testnet.sigla.pro/me",
      "https://rpc.hyperliquid-testnet.xyz/evm",
    ]) {
      const response = await box.fetch(url, { method: "POST", body: "{}" });
      expect(response.status).toBe(403);
    }
  });

  it("白名单外的 host 拒：说明正文写明不在白名单，不回显 path / query", async () => {
    const response = await egress().fetch("https://example.com/secret/path?token=abc");
    expect(response.status).toBe(403);
    const text = await response.text();
    expect(text).toMatch(/example\.com is not on the computer allowlist/);
    expect(text).not.toMatch(/secret|token/);
  });

  it("白名单 host 上未登记的写方法拒（上传通道关闭）", async () => {
    const response = await egress().fetch("https://pypi.org/legacy/", {
      method: "POST",
      body: "upload",
    });
    expect(response.status).toBe(403);
    expect(await response.text()).toMatch(/method is not allowed/);
  });

  it("运营日志只记 host 与原因，不记 path / query", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await egress().fetch("https://example.com/private/report.csv?key=s3cr3t");
    const logged = warn.mock.calls.map((args) => String(args[0])).join("\n");
    expect(logged).toContain('"event":"computer_egress_denied"');
    expect(logged).toContain('"host":"example.com"');
    expect(logged).not.toMatch(/private|report|s3cr3t/);
  });
});

describe("ComputerEgress：KV `computer.egress` 覆盖与 fail-closed", () => {
  it("KV 白名单覆盖缺省：只放新登记的 host，缺省白名单不再生效", async () => {
    await env.BOT_CONFIG.put(
      "computer",
      JSON.stringify({
        v: 1,
        egress: {
          allow: [{ host: "api.example.org", paths: ["/v1/*"], bucket: "market" }],
        },
      }),
    );
    const { calls } = mockUpstream(() => new Response("quoted", { status: 200 }));
    const box = egress();
    // 放行后上游是替身：说明请求确实被转出去了；缺省白名单的 HL 仍被拒（不出网）
    const forwarded = await box.fetch("https://api.example.org/v1/prices");
    expect(forwarded.status).toBe(200);
    expect(await forwarded.text()).toBe("quoted");
    expect(calls.map((call) => [call.method, call.url])).toEqual([
      ["GET", "https://api.example.org/v1/prices"],
    ]);
    expect((await box.fetch(HL_INFO, hlInfo("l2Book"))).status).toBe(403);
  });

  it("KV 白名单再宽也去不掉拒绝清单（HL /exchange）", async () => {
    await env.BOT_CONFIG.put(
      "computer",
      JSON.stringify({
        v: 1,
        egress: {
          allow: [
            {
              host: "api.hyperliquid-testnet.xyz",
              paths: ["/exchange"],
              methods: ["POST"],
              bucket: "hl_info",
            },
          ],
        },
      }),
    );
    const response = await egress().fetch("https://api.hyperliquid-testnet.xyz/exchange", {
      method: "POST",
      body: "{}",
    });
    expect(response.status).toBe(403);
  });

  it("KV 读失败（JSON 坏）→ 全拒，连缺省白名单也不放", async () => {
    await env.BOT_CONFIG.put("computer", "{not json");
    const response = await egress().fetch(HL_INFO, hlInfo("l2Book"));
    expect(response.status).toBe(403);
    expect(await response.text()).toMatch(/temporarily unavailable/);
  });

  it("KV 形状不对 → 全拒", async () => {
    await env.BOT_CONFIG.put("computer", JSON.stringify({ v: 1, egress: { allowAll: true } }));
    expect((await egress().fetch(HL_INFO, hlInfo("l2Book"))).status).toBe(403);
  });
});

describe("ComputerEgress：(所有者, host) 令牌桶", () => {
  it("HL /info 按 weight 扣：缺省 120 / 分钟，weight 20 的第 7 次回 429 + Retry-After；别的所有者不受影响", async () => {
    // 6 次放行（第 7 次被桶拦、不出网）+ 另一个所有者 1 次。
    const { calls } = mockUpstream(() => Response.json({ levels: [] }));
    const box = egress();
    for (let i = 0; i < 6; i += 1) {
      expect((await box.fetch(HL_INFO, hlInfo("candleSnapshot"))).status).not.toBe(429);
    }
    const limited = await box.fetch(HL_INFO, hlInfo("candleSnapshot"));
    expect(limited.status).toBe(429);
    // 桶按真时钟续：空桶差 20 要 10 s；前 6 次若在全量 affected 测试的负载下耗了 ≥1 s，已续回的部分让等待缩短（SIGLA-2380 review 第 10 条：
    // 断言窗口而非精确值，仍能证明「按 weight 算、差多少等多久」）
    const retryAfter = Number(limited.headers.get("Retry-After"));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(10);
    expect(await limited.text()).toMatch(/rate limit reached for api\.hyperliquid-testnet\.xyz/);

    expect((await egress().fetch(HL_INFO, hlInfo("l2Book"))).status).toBe(200);
    expect(calls).toHaveLength(7);
  });

  it("KV 可调桶：容量 2、weight 2 时第二次即 429", async () => {
    await env.BOT_CONFIG.put(
      "computer",
      JSON.stringify({
        v: 1,
        egress: {
          buckets: { hl_info: { capacity: 2, refillPerMinute: 2, unit: "hl_info_weight" } },
        },
      }),
    );
    const { calls } = mockUpstream(() => Response.json({ levels: [] }));
    const box = egress();
    expect((await box.fetch(HL_INFO, hlInfo("l2Book"))).status).toBe(200);
    expect((await box.fetch(HL_INFO, hlInfo("l2Book"))).status).toBe(429);
    expect(calls).toHaveLength(1);
  });
});
