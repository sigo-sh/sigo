// @vitest-environment node
/**
 * app 装配层 —— 盯**路由表本身**：哪些路径存在、委派给谁、未知路径怎么落。
 * 各端点自身的防护面/语义在各 route 模块的测试里，这里只证明「挂对了」。
 */
import { HTTPException } from "hono/http-exception";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createServerApp } from "./app";
import { emptyGammaResponse } from "./routes/prediction/gammaStub";

/** 壳的 origin。服务自身住在 `api.sigla.pro` ⇒ 请求全程**跨源**，与 cutover 后的真实拓扑一致。 */
const ORIGIN = "https://sigla.pro";
const SELF = "https://api.sigla.pro";
const NOW = 1_752_800_000_000;
/** 部署环境（部署时来自 wrangler `vars.SIGLA_ENV`，测试里显式喂）；production 的白名单含 `ORIGIN`。 */
const CORS_ENV = { SIGLA_ENV: "production" };
const STAGING_ENV = { SIGLA_ENV: "staging" };

function send(
  path: string,
  init: { method?: string; origin?: string | null; headers?: Record<string, string> } = {},
  env: Record<string, string> = {},
): Promise<Response> {
  const headers = new Headers({ "CF-Connecting-IP": "12.12.12.12", ...init.headers });
  if (init.origin !== null) headers.set("Origin", init.origin ?? ORIGIN);
  return Promise.resolve(
    createServerApp({ now: () => NOW }).request(
      new Request(`${SELF}${path}`, { method: init.method ?? "GET", headers }),
      undefined,
      env,
    ),
  );
}

function get(path: string): Promise<Response> {
  return send(path);
}

/** stub gamma fetch 回空事件（prediction 各面的上游；形状按端点分派，见 `gammaStub`）。 */
function stubGammaEmpty(): void {
  vi.stubGlobal("fetch", vi.fn(emptyGammaResponse));
}

describe("createServerApp —— /api/* 路由表", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("ADR-0319 §3：路由表里除 /version 外，每条 /api 路由都带 /<ctx>/v1 前缀", () => {
    const paths = new Set(createServerApp().routes.map((route) => route.path));
    const unversioned = [...paths].filter(
      (path) =>
        path !== "/version" &&
        path !== "*" &&
        path !== "/*" &&
        !/^\/api\/[a-z-]+\/v1(\/|$)/.test(path),
    );
    expect(unversioned).toEqual([]);
  });

  it("/api/ping/v1 → 200 JSON 探针（body 与旧 Worker 逐字一致，供部署平价对拍）", async () => {
    const res = await get("/api/ping/v1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: "sigla-web", endpoint: "ping" });
  });

  it("/api/builder/v1/sign 无会话 → 401（挂载在 /api/builder 下）", async () => {
    const res = await send("/api/builder/v1/sign", { method: "POST" });
    expect(res.status).toBe(401);
  });

  it("Prediction canonical surface endpoints → 各自 handler（GET → 200）", async () => {
    stubGammaEmpty();
    for (const path of [
      "/api/prediction/v1/crypto/events",
      "/api/prediction/v1/weather/events",
      "/api/prediction/v1/tech/events",
    ]) {
      expect((await get(path)).status).toBe(200);
    }
  });

  it("已退役的 Prediction combined endpoints → 404", async () => {
    for (const path of [
      "/api/prediction/v1/crypto",
      "/api/prediction/v1/weather",
      "/api/prediction/v1/tech",
    ]) {
      expect((await get(path)).status).toBe(404);
    }
  });

  it("/api/market/v1/spot-market-caps → 覆盖表 handler（GET → 200，挂载在 /api/market 下）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Response(JSON.stringify({ bitcoin: { usd_market_cap: 1 } }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    expect((await get("/api/market/v1/spot-market-caps")).status).toBe(200);
  });

  it("已退役的 /api/v1/user/{favorites,data} → 404", async () => {
    expect((await get("/api/v1/user/favorites")).status).toBe(404);
    expect((await get("/api/v1/user/data")).status).toBe(404);
  });

  it("未知 /api/* → 404 JSON（不静默回落）", async () => {
    const res = await get("/api/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not found" });
  });

  it("非 /api/* → 404（本服务只有 API 面；静态资源在 web 壳那个 Worker）", async () => {
    const res = await get("/trade/BTC-USDC");
    expect(res.status).toBe(404);
  });
});

/**
 * 跨源访问控制（ADR-0083 D3）—— 两壳跨源消费是**受支持形态**，同源守卫已退役。
 *
 * 断言落在 app 层而非 middleware 单测：CORS 的行为取决于**它排在哪**（预检必须先于 methodGate 的 405
 * 与限流），这条只有装配好的 app 能证。
 */
describe("createServerApp —— 根 onError（ADR-0317 §5）", () => {
  it("未接住的异常 → 500 { error: internal, requestId }，requestId = X-Request-Id（32 hex），不回异常消息", async () => {
    const app = createServerApp({ now: () => NOW });
    app.all("/__test/throw", () => {
      throw new Error("secret detail 0x9f3a6c1d2b4e5f60718293a4b5c6d7e8f9012345");
    });
    const res = await app.request(new Request(`${SELF}/__test/throw`), undefined, {});
    const body = await res.json<{ error: string; requestId: string }>();

    expect(res.status).toBe(500);
    expect(body).toEqual({ error: "internal", requestId: res.headers.get("X-Request-Id") });
    expect(body.requestId).toMatch(/^[a-f0-9]{32}$/);
  });

  it("有意抛出的 HTTPException 照原样回（不被改写成 500）", async () => {
    const app = createServerApp({ now: () => NOW });
    app.all("/__test/unauthorized", () => {
      throw new HTTPException(401, { message: "nope" });
    });
    const res = await app.request(new Request(`${SELF}/__test/unauthorized`), undefined, {});

    expect(res.status).toBe(401);
    expect(res.headers.get("X-Request-Id")).toMatch(/^[a-f0-9]{32}$/);
  });
});

describe("createServerApp —— CORS allowlist 与 OPTIONS 预检", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("公开路径仅 GET 及其预检使用通配来源，写请求继续受 allowlist 约束", async () => {
    for (const path of [
      "/api/prediction/v1/crypto/events",
      "/api/market/v1/spot-market-caps",
      "/api/user/v1/users/by-username/alice",
    ]) {
      const read = await send(path, {
        method: "OPTIONS",
        origin: "https://evil.example",
        headers: { "Access-Control-Request-Method": "GET" },
      });
      expect(read.status).toBe(204);
      expect(read.headers.get("Access-Control-Allow-Origin")).toBe("*");
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        const preflight = await send(
          path,
          {
            method: "OPTIONS",
            origin: "https://evil.example",
            headers: { "Access-Control-Request-Method": method },
          },
          CORS_ENV,
        );
        expect(preflight.status).toBe(204);
        expect(preflight.headers.get("Access-Control-Allow-Origin")).toBeNull();
        const actual = await send(path, { method, origin: "https://evil.example" }, CORS_ENV);
        expect(actual.headers.get("Access-Control-Allow-Origin")).toBeNull();
      }
      const allowed = await send(
        path,
        {
          method: "OPTIONS",
          headers: { "Access-Control-Request-Method": "POST" },
        },
        CORS_ENV,
      );
      expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
    }
  });

  it("公开和受控来源响应都暴露请求 ID，供浏览器诊断错误", async () => {
    for (const path of ["/api/user/v1/users/by-username/alice", "/api/user/v1/me"]) {
      const response = await send(path, {}, CORS_ENV);
      expect(response.headers.get("Access-Control-Expose-Headers")).toContain("X-Request-Id");
      expect(response.headers.get("X-Request-Id")).toMatch(/^[a-f0-9]{32}$/);
    }
  });

  it("allowlist 内来源的 Builder 预检 → 204 + 完整 Access-Control-Allow-*", async () => {
    const res = await send(
      "/api/builder/v1/sign",
      {
        method: "OPTIONS",
        headers: {
          "Access-Control-Request-Headers": "authorization,content-type",
        },
      },
      CORS_ENV,
    );

    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
    const methods = res.headers.get("Access-Control-Allow-Methods")?.split(",") ?? [];
    expect(methods).toEqual(expect.arrayContaining(["POST", "OPTIONS"]));
    const allowHeaders = res.headers.get("Access-Control-Allow-Headers")?.toLowerCase() ?? "";
    expect(allowHeaders).toContain("authorization");
    expect(allowHeaders).toContain("content-type");
    // 预检结果要能缓存，否则每个写请求都多一次往返。
    expect(Number(res.headers.get("Access-Control-Max-Age"))).toBeGreaterThan(0);
  });

  it("客户端 Sentry 的 trace 头（sentry-trace / baggage）在带凭据面与公开读面的预检都放行（ADR-0317 §4）", async () => {
    for (const [path, method] of [
      ["/api/builder/v1/sign", "POST"],
      ["/api/prediction/v1/markets", "GET"],
    ] as const) {
      const res = await send(
        path,
        {
          method: "OPTIONS",
          headers: {
            "Access-Control-Request-Method": method,
            "Access-Control-Request-Headers": "sentry-trace,baggage",
          },
        },
        CORS_ENV,
      );
      const allowHeaders = res.headers.get("Access-Control-Allow-Headers")?.toLowerCase() ?? "";
      expect(allowHeaders).toContain("sentry-trace");
      expect(allowHeaders).toContain("baggage");
    }
  });

  it("预检排在 methodGate 之前：/api/builder/v1/sign（POST-only）的 OPTIONS → 204 而非 405", async () => {
    const res = await send("/api/builder/v1/sign", { method: "OPTIONS" }, CORS_ENV);
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
  });

  it("allowlist 内来源的带凭据面 → ACAO + Vary: Origin（响应随 Origin 变，必须如实声明）", async () => {
    const res = await send(
      "/api/builder/v1/sign",
      { origin: "https://testnet.sigla.pro" },
      STAGING_ENV,
    );
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://testnet.sigla.pro");
    expect(res.headers.get("Vary")).toContain("Origin");
  });

  it("🔴 allowlist 外来源 → 带凭据面**无 ACAO**（浏览器侧被拦；CORS 只约束浏览器）", async () => {
    const res = await send("/api/builder/v1/sign", { origin: "https://evil.example" }, CORS_ENV);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();

    const preflight = await send(
      "/api/builder/v1/sign",
      { method: "OPTIONS", origin: "https://evil.example" },
      CORS_ENV,
    );
    expect(preflight.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("无 Origin（RN native fetch / curl）→ 读端 200，不再被同源守卫误杀", async () => {
    stubGammaEmpty();
    const res = await send("/api/prediction/v1/crypto/events", { origin: null }, CORS_ENV);
    expect(res.status).toBe(200);
  });

  it("🔴 /api/builder/v1/sign 不得再有依赖 Origin 的硬闸：无 Origin 无 token → 401（不是 403/500）", async () => {
    const res = await send("/api/builder/v1/sign", { method: "POST", origin: null }, CORS_ENV);
    expect(res.status).toBe(401);
  });

  it("桌面壳来源（app://sigla）并入同一道凭据门；别的 app:// 来源和外来源一样被拦", async () => {
    const allowed = await send("/api/user/v1/me/sessions", { origin: "app://sigla" }, CORS_ENV);
    expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe("app://sigla");
    const blocked = await send(
      "/api/user/v1/me/sessions",
      { origin: "app://sigla-desktop" },
      CORS_ENV,
    );
    expect(blocked.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("localhost 开发来源：staging 放行任意端口，production 永不放行（ADR-0222）", async () => {
    for (const origin of ["http://localhost:7001", "http://127.0.0.1:51234"]) {
      const staging = await send("/api/user/v1/me/sessions", { origin }, STAGING_ENV);
      expect(staging.headers.get("Access-Control-Allow-Origin")).toBe(origin);
      const production = await send("/api/user/v1/me/sessions", { origin }, CORS_ENV);
      expect(production.headers.get("Access-Control-Allow-Origin")).toBeNull();
    }
  });

  it("SIGLA_ENV 未配或非法 → 带凭据面谁都拿不到 ACAO（fail-closed 早失败，不留 `*` 兜底）", async () => {
    for (const env of [{}, { SIGLA_ENV: "mainnet" }]) {
      const res = await send("/api/builder/v1/sign", {}, env);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    }
  });
});

/**
 * 公开读端的 ACAO 钉 `*`（ADR-0084 D5）—— **开边缘缓存的前置条件**。
 *
 * CF 边缘只认 `Vary: Accept-Encoding`：只要响应随 `Origin` 变（RN / curl 那份完全没有 ACAO），
 * 缓存条目就会串味，浏览器命中即 CORS 红。∴ 这一组断言的核心不是「有没有 ACAO」，
 * 是**响应头与 `Origin` 无关**。
 */
describe("createServerApp —— /api/prediction/v1/* 的 ACAO `*`（缓存安全的前置条件）", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("🔴 无 Origin 与带 Origin 的响应头**逐字节相同**（这就是缓存安全的证明）", async () => {
    stubGammaEmpty();
    const withOrigin = await send("/api/prediction/v1/crypto/counts", {}, CORS_ENV);
    const withoutOrigin = await send(
      "/api/prediction/v1/crypto/counts",
      { origin: null },
      CORS_ENV,
    );
    // `x-request-id` 是逐请求的 trace id（ADR-0317 §4），随请求变、不随 Origin 变；边缘缓存命中时由
    // requestId 中间件在 next 之后重写，不会把别人的 id 回放出去。比对时排除它。
    const dump = (res: Response): string[] =>
      [...res.headers.entries()]
        .filter(([k]) => k !== "x-request-id")
        .map(([k, v]) => `${k}: ${v}`)
        .sort();

    expect(withOrigin.status).toBe(200);
    expect(dump(withoutOrigin)).toEqual(dump(withOrigin));
    expect(withOrigin.headers.get("Access-Control-Allow-Origin")).toBe("*");
    // `Vary: Origin` 在 CF 边缘是白写的声明；钉 `*` 之后它也不该再出现（响应本就不随 Origin 变）。
    expect(withOrigin.headers.get("Vary") ?? "").not.toContain("Origin");
  });

  it("allowlist 外来源打公开读端 → 照样拿到 `*`（零凭据的公开数据，回显 Origin 本无安全价值）", async () => {
    stubGammaEmpty();
    const res = await send(
      "/api/prediction/v1/crypto/events",
      { origin: "https://evil.example" },
      CORS_ENV,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("allowlist 未配也照样 `*`（公开读端不吃 allowlist —— 它按路径给，不按 env 给）", async () => {
    stubGammaEmpty();
    const res = await send("/api/prediction/v1/crypto/events", {}, {});
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("🔴 /api/market/v1/* 也是公开读面：ACAO `*` 且响应头与 Origin 无关（D2 前缀列表化的判据）", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Response(JSON.stringify({ bitcoin: { usd_market_cap: 1 } }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      ),
    );
    const withOrigin = await send("/api/market/v1/spot-market-caps", {}, CORS_ENV);
    const withoutOrigin = await send(
      "/api/market/v1/spot-market-caps",
      { origin: null, headers: { "CF-Connecting-IP": "12.12.12.13" } },
      CORS_ENV,
    );

    expect(withOrigin.status).toBe(200);
    expect(withOrigin.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(withOrigin.headers.get("Vary") ?? "").not.toContain("Origin");
    expect(withoutOrigin.headers.get("Vary") ?? "").not.toContain("Origin");
  });

  it("🔒 严格路由级：带凭据的 Builder 面不使用 `*`", async () => {
    const denied = await send("/api/builder/v1/sign", { origin: "https://evil.example" }, CORS_ENV);
    expect(denied.headers.get("Access-Control-Allow-Origin")).toBeNull();
    const allowed = await send("/api/builder/v1/sign", {}, CORS_ENV);
    expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
  });
});
