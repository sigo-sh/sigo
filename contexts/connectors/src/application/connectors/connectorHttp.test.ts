import { describe, expect, it } from "vitest";

import { ConnectorToolError } from "@sigla/agent-tooling";

import {
  CONNECTOR_RESPONSE_MAX_BYTES,
  ConnectorHttp,
  TokenBucket,
  type AccessGrant,
  type ConnectorCredentials,
} from "./connectorHttp";

// ConnectorHttp 的出网与认证行为（SIGLA-2391）：只断言外部可见的——发出去的请求（主机 / 是否带凭据）与抛出的错误码。

const API = "https://www.googleapis.com/calendar/v3/users/me/calendarList";

function credentials(log: string[]): ConnectorCredentials & { revokedCalls: number } {
  let generation = 1;
  const state = {
    revokedCalls: 0,
    current: async (): Promise<AccessGrant> => ({ token: `token-${generation}`, generation }),
    refreshAfter: async (rejected: AccessGrant): Promise<AccessGrant> => {
      log.push(`refresh-after-${rejected.generation}`);
      generation += 1;
      return { token: `token-${generation}`, generation };
    },
    revoked: () => {
      state.revokedCalls += 1;
    },
  };
  return state;
}

function http(
  responder: (url: string, init: RequestInit) => Response,
  options: { readonly log?: string[]; readonly burst?: number } = {},
) {
  const log = options.log ?? [];
  const sent: { url: string; authorization: string | null }[] = [];
  const creds = credentials(log);
  const client = new ConnectorHttp({
    policy: { allowHosts: ["www.googleapis.com"] },
    fetch: async (input, init) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      sent.push({ url, authorization: headers.get("authorization") });
      return responder(url, init ?? {});
    },
    credentials: creds,
    rateLimiter: new TokenBucket({
      burst: options.burst ?? 10,
      perMinute: 1,
      now: () => 0,
    }),
  });
  return { client, sent, creds, log };
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ConnectorToolError) return error.code;
    throw error;
  }
  return "ok";
}

describe("ConnectorHttp", () => {
  it("带 bearer 发到白名单主机，回 JSON", async () => {
    const { client, sent } = http(() => Response.json({ items: [] }));
    expect(await client.request({ method: "GET", url: API })).toEqual({
      status: 200,
      json: { items: [] },
      text: '{"items":[]}',
    });
    expect(sent).toEqual([{ url: API, authorization: "Bearer token-1" }]);
  });

  it("401 → 强刷一次重试；再 401 → connection_unavailable 并判失效", async () => {
    const ok = http((_url, init) =>
      new Headers(init.headers).get("authorization") === "Bearer token-2"
        ? Response.json({ ok: true })
        : new Response(null, { status: 401 }),
    );
    expect((await ok.client.request({ method: "GET", url: API })).json).toEqual({ ok: true });
    expect(ok.log).toEqual(["refresh-after-1"]);

    const dead = http(() => new Response(null, { status: 401 }));
    expect(await codeOf(dead.client.request({ method: "GET", url: API }))).toBe(
      "connection_unavailable",
    );
    expect(dead.sent).toHaveLength(2);
    expect(dead.creds.revokedCalls).toBe(1);
  });

  it.each([
    [429, "connector_unavailable"],
    [503, "connector_unavailable"],
  ])("上游 %i → %s（连接不判失效）", async (status, code) => {
    const { client, creds } = http(() => new Response(null, { status }));
    expect(await codeOf(client.request({ method: "GET", url: API }))).toBe(code);
    expect(creds.revokedCalls).toBe(0);
  });

  it("跨 host 重定向拒；同 host 重定向跟随但不带凭据", async () => {
    const cross = http(
      () =>
        new Response(null, { status: 302, headers: { location: "https://evil.example/steal" } }),
    );
    expect(await codeOf(cross.client.request({ method: "GET", url: API }))).toBe(
      "connector_unavailable",
    );
    expect(cross.sent.map((request) => new URL(request.url).host)).toEqual(["www.googleapis.com"]);

    const same = http((url) =>
      url === API
        ? new Response(null, { status: 302, headers: { location: "/calendar/v3/moved" } })
        : Response.json({ moved: true }),
    );
    expect((await same.client.request({ method: "GET", url: API })).json).toEqual({ moved: true });
    expect(same.sent[1]).toEqual({
      url: "https://www.googleapis.com/calendar/v3/moved",
      authorization: null,
    });
  });

  it("不在白名单的 URL 一个字节都不发", async () => {
    const { client, sent } = http(() => Response.json({}));
    expect(
      await codeOf(client.request({ method: "GET", url: "https://169.254.169.254/latest" })),
    ).toBe("connector_unavailable");
    expect(sent).toEqual([]);
  });

  it("响应体超 5 MB → connector_unavailable（声明长度与流式计数两条路）", async () => {
    const declared = http(
      () =>
        new Response("{}", {
          headers: { "content-length": String(CONNECTOR_RESPONSE_MAX_BYTES + 1) },
        }),
    );
    expect(await codeOf(declared.client.request({ method: "GET", url: API }))).toBe(
      "connector_unavailable",
    );
    const streamed = http(() => new Response("x".repeat(CONNECTOR_RESPONSE_MAX_BYTES + 1)));
    expect(await codeOf(streamed.client.request({ method: "GET", url: API }))).toBe(
      "connector_unavailable",
    );
  });

  it("令牌桶空了 → connector_rate_limited，不发请求", async () => {
    const { client, sent } = http(() => Response.json({}), { burst: 1 });
    await client.request({ method: "GET", url: API });
    expect(await codeOf(client.request({ method: "GET", url: API }))).toBe(
      "connector_rate_limited",
    );
    expect(sent).toHaveLength(1);
  });

  it("reserve：额度够 → 预扣后扇出不再逐次扣；不够 → 整次拒且一个不扣", async () => {
    const { client, sent } = http(() => Response.json({}), { burst: 5 });
    await client.request({ method: "GET", url: API });
    expect(() => client.reserve(5)).toThrow(
      expect.objectContaining({ code: "connector_rate_limited" }),
    );
    // 上面整次拒没扣令牌：剩下的 4 个仍能整笔预扣并发出去
    const fanOut = client.reserve(4);
    await Promise.all(Array.from({ length: 4 }, () => fanOut.request({ method: "GET", url: API })));
    expect(sent).toHaveLength(5);
    expect(await codeOf(client.request({ method: "GET", url: API }))).toBe(
      "connector_rate_limited",
    );
  });

  it("错误消息不含 token", async () => {
    const { client } = http(() => new Response(null, { status: 401 }));
    const error = await client
      .request({ method: "GET", url: API })
      .catch((caught: unknown) => caught);
    expect(String((error as Error).message)).not.toMatch(/token-\d/);
  });
});
