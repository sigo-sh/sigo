// @vitest-environment node
/**
 * `/api/builder/v1/sign` —— 盯路由/防护契约（非签名算法本身，那在 builderSigning.test）。
 *
 * 防护面（ADR-0068 决策 3）：同源、方法、限流、**users 会话门**（ADR-0207 §8）、密钥存在性、入参校验——每条一测。
 * 会话门只测**门在这条路由上的行为**（有/无/坏凭证 → 放行或 401、配置缺失 → 503、与其余三道的相对
 * 顺序）；会话本身的查库校验（哈希、过期、撤销）在 users context 与 `pairing.integration.test` 的 D1 真库那条缝，
 * 此处把 `verifySession` 换成替身，不重复。
 *
 * 全部经 `app.request()` 打整个 Hono app（ADR-0083 D5：纯 dispatcher 退役，测试直接打 app）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { recordCriticalSpans } from "@sigla/observability/testing";
import { builderSignEndpoint } from "@sigla/prediction/contract";

import { createServerApp } from "../../app";
import type { Env } from "../../bindings";

/** 替身认可的 users 会话 token（43 位 base64url，与真 token 同形状）及其 user_id。 */
const { VALID_TOKEN, USER_ID, verifySession } = vi.hoisted(() => {
  const token = "a".repeat(43);
  const userId = "user-abc123";
  return {
    VALID_TOKEN: token,
    USER_ID: userId,
    verifySession: vi.fn((_deps: unknown, candidate: string, _now: number) =>
      Promise.resolve(candidate === token ? { userId } : null),
    ),
  };
});
vi.mock("@sigla/users/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/users/server")>()),
  verifySession,
}));

const ORIGIN = "https://sigla.pro";
/** 会话门只要求 `USER_DB` 存在（查库由 `verifySession` 替身接管）。 */
const FAKE_USER_DB = { withSession: () => ({}) } as unknown as D1Database;
const SECRETS: Env = {
  POLY_BUILDER_API_KEY: "k-1",
  POLY_BUILDER_SECRET: Buffer.from("s").toString("base64"),
  POLY_BUILDER_PASSPHRASE: "pp",
  USER_DB: FAKE_USER_DB,
  // 默认放行的 CF 限流替身：不走 per-isolate 内存兜底（同一固定时钟下会跨用例累计）。
  BUILDER_SIGN_LIMITER: { limit: () => Promise.resolve({ success: true }) },
};
/** 名单内、结构合规的 relayer `/submit` 负载（content 只校验结构）。 */
const RELAYER_SUBMIT_BODY = JSON.stringify({
  type: "SAFE",
  from: "0x1111111111111111111111111111111111111111",
});
const NOW = 1_752_800_000_000;

/**
 * 确定性层禁打真网：会话门与签名都不该发任何 fetch，一律显式炸。
 */
function forbidFetch(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn((input: Request | string | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return Promise.reject(new Error(`unexpected fetch: ${url}`));
    }),
  );
}

/** 时钟注入的 app（可变 `nowMs`，供限流窗口 / token 过期这类「同一 app 换时刻」的断言）。 */
function appAt(nowMs: number): {
  app: ReturnType<typeof createServerApp>;
  setNow(ms: number): void;
} {
  let now = nowMs;
  return { app: createServerApp({ now: () => now }), setNow: (ms) => (now = ms) };
}

function signReq(init?: {
  origin?: string | null;
  method?: string;
  body?: unknown;
  ip?: string;
  /** `null` = 不带 Authorization 头（模拟未登录调用方）。 */
  token?: string | null;
}): Request {
  const headers = new Headers({ "content-type": "application/json" });
  if (init?.origin !== null) headers.set("Origin", init?.origin ?? ORIGIN);
  headers.set("CF-Connecting-IP", init?.ip ?? "1.2.3.4");
  if (init?.token !== null) headers.set("Authorization", `Bearer ${init?.token ?? VALID_TOKEN}`);
  return new Request(`${ORIGIN}/api/builder/v1/sign`, {
    method: init?.method ?? "POST",
    headers,
    ...(init?.method === "GET"
      ? {}
      : {
          body: JSON.stringify(
            init?.body ?? { method: "POST", path: "/submit", body: RELAYER_SUBMIT_BODY },
          ),
        }),
  });
}

/** 打一次签名端点（默认 SECRETS 环境、固定时钟 NOW）。 */
function sign(request: Request, env: Env = SECRETS): Promise<Response> {
  return Promise.resolve(appAt(NOW).app.request(request, undefined, env));
}

describe("POST /api/builder/v1/sign", () => {
  beforeEach(forbidFetch);
  afterEach(() => vi.unstubAllGlobals());

  it("POST + 有效会话 + 密钥齐 → 200 + 四字段", async () => {
    const res = await sign(signReq());
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, string>;
    expect(Object.keys(body).sort()).toEqual([
      "POLY_BUILDER_API_KEY",
      "POLY_BUILDER_PASSPHRASE",
      "POLY_BUILDER_SIGNATURE",
      "POLY_BUILDER_TIMESTAMP",
    ]);
    expect(body["POLY_BUILDER_API_KEY"]).toBe("k-1");
  });

  /**
   * 🔴 ADR-0083 D3：本端点**不得有任何依赖 `Origin` 的硬闸**。这条不是「跨源也放行」的宽松化，
   * 而是把门收敛到会话上——原 `sameOriginOnly` 挡的是「别的站点的浏览器 JS」，而跨源之后它会连
   * 两壳自己一起挡掉，mobile 因此永远上不了 prediction 交易面。
   */
  it("Origin 不再是判据：任意 Origin / 无 Origin 都由会话门定生死，不出现 403", async () => {
    for (const origin of ["https://evil.example", null]) {
      expect((await sign(signReq({ origin }))).status).toBe(200);
      expect((await sign(signReq({ origin, token: null }))).status).toBe(401);
    }
  });

  it("非 POST → 405（Hono 默认对方法不符返 404，本端点契约是 405）", async () => {
    const res = await sign(signReq({ method: "GET" }));
    expect(res.status).toBe(405);
  });

  it("builder 密钥未配 → 500（服务端配置错，**门控不许把它改写成 401**）", async () => {
    // 带**有效会话**——只有这样才隔离出「密钥未配」这一个变量，证明 500 没被门吞掉。
    const res = await sign(signReq(), { USER_DB: FAKE_USER_DB });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "signing not configured" });
  });

  it("缺 method/path → 400", async () => {
    const res = await sign(signReq({ body: { path: "/submit" } }));
    expect(res.status).toBe(400);
  });

  it("坏 JSON → 400", async () => {
    const req = new Request(`${ORIGIN}/api/builder/v1/sign`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "CF-Connecting-IP": "9.9.9.9",
        Authorization: `Bearer ${VALID_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: "not json{",
    });
    const res = await sign(req);
    expect(res.status).toBe(400);
  });

  it("非 JSON 体 → 415（契约门要求 application/json，ADR-0319）", async () => {
    const req = new Request(`${ORIGIN}/api/builder/v1/sign`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "CF-Connecting-IP": "9.9.9.8",
        Authorization: `Bearer ${VALID_TOKEN}`,
      },
      body: "not json{",
    });
    expect((await sign(req)).status).toBe(415);
  });

  it("超过窗口配额 → 429（best-effort 限流）", async () => {
    const ip = "5.5.5.5";
    const { app, setNow } = appAt(NOW);
    let last = new Response();
    for (let i = 0; i < 62; i += 1) {
      setNow(NOW + i);
      last = await app.request(signReq({ ip }), undefined, SECRETS);
    }
    expect(last.status).toBe(429);
  });
});

/**
 * users 会话门 —— 本端点唯一真正的「你是谁」判据：同源头可伪造、限流不是全局配额，
 * 没这道门，站点一对外它就是个任何人都能调、用我们 builder 凭证签任意 `{method,path,body}` 的签名预言机。
 */
describe("POST /api/builder/v1/sign —— users 会话门", () => {
  beforeEach(forbidFetch);
  afterEach(() => vi.unstubAllGlobals());

  it("无 Authorization 头 → 401", async () => {
    const res = await sign(signReq({ token: null }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it("🔴 无凭证时**一步都不触达签名逻辑**——坏 body 也只返 401，不是解析阶段的 400", async () => {
    // 这条才是「不触达」的真证据：body 是坏 JSON，门若漏放行就会走到解析 → 400。
    // 401 ≠ 400 ⇒ 坐实请求在碰到解析/签名之前就被拦下了。
    const req = new Request(`${ORIGIN}/api/builder/v1/sign`, {
      method: "POST",
      headers: { Origin: ORIGIN, "CF-Connecting-IP": "1.2.3.4" },
      body: "not json{",
    });
    expect((await sign(req)).status).toBe(401);
  });

  it("Authorization 不是 Bearer 形态 → 401", async () => {
    const req = new Request(`${ORIGIN}/api/builder/v1/sign`, {
      method: "POST",
      headers: { Origin: ORIGIN, "CF-Connecting-IP": "1.2.3.4", Authorization: VALID_TOKEN },
      body: JSON.stringify({ method: "POST", path: "/submit" }),
    });
    expect((await sign(req)).status).toBe(401);
  });

  it("凭证无效（形状对但查无会话）→ 401（verify 说不 ⇒ 门映射成 401）", async () => {
    const res = await sign(signReq({ token: "b".repeat(43) }));
    expect(res.status).toBe(401);
  });

  it("🔴 非 users 会话形状（如 JWT）→ 401，且不查库（JWT 过渡腿已随 SIGLA-1706 删除）", async () => {
    verifySession.mockClear();
    const jwtShaped = "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln";
    const res = await sign(signReq({ token: jwtShaped }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(verifySession).not.toHaveBeenCalled();
  });

  it("🔴 会话校验用**注入的时钟**、不是系统时钟（createServerApp({ now }) 那条缝）", async () => {
    // 门若偷读 Date.now()，过期判定就对注入时钟失明——断言替身收到的是注入的 now。
    verifySession.mockClear();
    const { app, setNow } = appAt(NOW);
    setNow(NOW + 2000);
    expect((await app.request(signReq(), undefined, SECRETS)).status).toBe(200);
    expect(verifySession).toHaveBeenCalledWith(expect.anything(), VALID_TOKEN, NOW + 2000);
  });

  it("🔴 USER_DB 未绑 → 503，**绝不静默放行**（门自己没配好 ≠ 调用方没登录）", async () => {
    const { USER_DB: _omitted, ...envWithoutDb } = SECRETS;
    const res = await sign(signReq(), envWithoutDb);
    // 401 也是错的答案：那会让运维以为「用户没登录」，而真相是 Worker 少绑了 USER_DB。
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "session gate not configured" });
  });

  it("方法/限流两道仍在门**之前**（无凭证也照旧各返各的码）", async () => {
    // 非 POST 在门之前被拦 ⇒ 拿掉凭证不改变它的返回码。
    expect((await sign(signReq({ method: "GET", token: null }))).status).toBe(405);
    const ip = "6.6.6.6";
    const { app, setNow } = appAt(NOW);
    let last = new Response();
    for (let i = 0; i < 62; i += 1) {
      setNow(NOW + i);
      last = await app.request(signReq({ ip, token: null }), undefined, SECRETS);
    }
    expect(last.status).toBe(429);
  });
});

/**
 * 签名白名单（SIGLA-1398 包 C）：有会话的用户也不能拿签名机签任意 `{method,path}`。
 * 单点判定的穷举在 builderSignPolicy.test，这里只证它**接在路由上**且排在签名之前。
 */
describe("契约样例驱动（ADR-0319 §1）", () => {
  beforeEach(forbidFetch);
  afterEach(() => vi.unstubAllGlobals());

  it.each(builderSignEndpoint.examples)(
    "样例 $name：过入参校验 + 白名单，响应合契约",
    async (example) => {
      const res = await sign(signReq({ body: example.request }));
      expect(res.status).toBe(builderSignEndpoint.status);
      expect(builderSignEndpoint.response.safeParse(await res.json()).success).toBe(true);
    },
  );
});

describe("POST /api/builder/v1/sign —— 签名白名单", () => {
  beforeEach(forbidFetch);
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["不在名单的 path", { method: "POST", path: "/admin/anything", body: "{}" }],
    ["builder 密钥管理（建）", { method: "POST", path: "/auth/builder-api-key" }],
    ["builder 密钥管理（删）", { method: "DELETE", path: "/auth/builder-api-key" }],
    ["名单 path 但方法不符", { method: "DELETE", path: "/submit", body: RELAYER_SUBMIT_BODY }],
    ["path 带路径穿越", { method: "GET", path: "/data/order/../../auth/builder-api-key" }],
  ])("%s → 403，且不签名", async (_label, body) => {
    const res = await sign(signReq({ body }));
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain("POLY_BUILDER_SIGNATURE");
  });

  it("名单内 path 但 body 结构不合规 → 400", async () => {
    const res = await sign(signReq({ body: { method: "POST", path: "/submit", body: "{}" } }));
    expect(res.status).toBe(400);
  });

  it("名单内的下单与 GET 读都放行", async () => {
    const order = JSON.stringify({ order: { salt: 1 }, owner: "k", orderType: "GTC" });
    expect(
      (await sign(signReq({ body: { method: "POST", path: "/order", body: order } }))).status,
    ).toBe(200);
    expect((await sign(signReq({ body: { method: "GET", path: "/tick-size" } }))).status).toBe(200);
  });
});

/**
 * 限流迁到 CF Rate Limiting binding，按调用方 `user:<user_id>` 计（SIGLA-1398 包 C）。
 * 用 binding 替身验证：key = 调用方、超限 → 429、且超限时不签名。
 */
describe("POST /api/builder/v1/sign —— 按调用方的 CF 限流", () => {
  beforeEach(forbidFetch);
  afterEach(() => vi.unstubAllGlobals());

  it("binding 放行 → 200，limit() 的 key 是 `user:<user_id>`", async () => {
    const limit = vi.fn(() => Promise.resolve({ success: true }));
    const res = await sign(signReq(), { ...SECRETS, BUILDER_SIGN_LIMITER: { limit } });
    expect(res.status).toBe(200);
    expect(limit).toHaveBeenCalledWith({ key: `user:${USER_ID}` });
  });

  it("binding 判超限 → 429，不签名", async () => {
    const limit = vi.fn(() => Promise.resolve({ success: false }));
    const res = await sign(signReq(), { ...SECRETS, BUILDER_SIGN_LIMITER: { limit } });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "rate limited" });
  });

  it("换 IP 也绕不过：限流按调用方不按 IP", async () => {
    const limit = vi.fn(() => Promise.resolve({ success: false }));
    const env = { ...SECRETS, BUILDER_SIGN_LIMITER: { limit } };
    for (const ip of ["7.7.7.1", "7.7.7.2", "7.7.7.3"]) {
      expect((await sign(signReq({ ip }), env)).status).toBe(429);
    }
  });

  it("未登录请求不触达 limiter（先过会话门）", async () => {
    const limit = vi.fn(() => Promise.resolve({ success: true }));
    const res = await sign(signReq({ token: null }), {
      ...SECRETS,
      BUILDER_SIGN_LIMITER: { limit },
    });
    expect(res.status).toBe(401);
    expect(limit).not.toHaveBeenCalled();
  });
});

// trade.sign.builder（SIG-60）：只有 5xx 算失败；调用方侧的 4xx 与非 POST 探测不计失败。
describe("POST /api/builder/v1/sign —— trade.sign.builder span", () => {
  beforeEach(forbidFetch);
  afterEach(() => vi.unstubAllGlobals());

  it("200 → ok；401 / 400 → ok（调用方侧）；密钥未配 500 → internal_error + http_5xx；非 POST 不开 span", async () => {
    const recorder = recordCriticalSpans();
    try {
      expect((await sign(signReq())).status).toBe(200);
      expect((await sign(signReq({ token: null }))).status).toBe(401);
      expect((await sign(signReq({ body: { path: 1 } }))).status).toBe(400);
      expect((await sign(signReq(), { USER_DB: FAKE_USER_DB })).status).toBe(500);
      expect((await sign(signReq({ method: "GET" }))).status).toBe(405);

      expect(recorder.spans.map((span) => [span.name, span.status, span.attributes])).toEqual([
        ["trade.sign.builder", 1, {}],
        ["trade.sign.builder", 1, {}],
        ["trade.sign.builder", 1, {}],
        ["trade.sign.builder", 2, { failure_kind: "http_5xx" }],
      ]);
    } finally {
      recorder.uninstall();
    }
  });
});
