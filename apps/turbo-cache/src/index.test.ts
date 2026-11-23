import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

// turbo 客户端的真实请求形状：`?slug=<teamSlug>` + `Authorization: Bearer <token>`（vitest.config.ts 注入的替身 token：`ci-token` 可写、`local-token` 只读）。
const ORIGIN = "https://turbo-cache.sigla.pro";
const HASH = "4f0c2b9a1d3e5f67";

function call(path: string, init: RequestInit & { token?: string | null } = {}): Promise<Response> {
  const { token = "ci-token", ...rest } = init;
  const headers = new Headers(rest.headers);
  if (token !== null) headers.set("Authorization", `Bearer ${token}`);
  return exports.default.fetch(new Request(`${ORIGIN}${path}`, { ...rest, headers }));
}

describe("鉴权", () => {
  it("status 不要 token，回 enabled", async () => {
    const response = await call("/v8/artifacts/status", { token: null });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "enabled" });
  });

  it("无 token 401", async () => {
    const response = await call(`/v8/artifacts/${HASH}?slug=sigla`, { token: null });
    expect(response.status).toBe(401);
  });

  it("错 token 401", async () => {
    const response = await call(`/v8/artifacts/${HASH}?slug=sigla`, { token: "wrong-token" });
    expect(response.status).toBe(401);
  });

  it("写 token 列表里的第二枚同样放行", async () => {
    const response = await call(`/v8/artifacts/${HASH}?slug=sigla`, {
      method: "HEAD",
      token: "ci-token-2",
    });
    expect(response.status).toBe(404);
  });

  it("读 token：HEAD / GET 放行", async () => {
    await env.ARTIFACTS.put("sigla/readable0123ab", "x");
    const head = await call("/v8/artifacts/readable0123ab?slug=sigla", {
      method: "HEAD",
      token: "local-token",
    });
    expect(head.status).toBe(200);
    const get = await call("/v8/artifacts/readable0123ab?slug=sigla", { token: "local-token" });
    expect(get.status).toBe(200);
  });

  it("读 token PUT 403，且对象没写进 R2", async () => {
    const response = await call("/v8/artifacts/readonlyput0123?slug=sigla", {
      method: "PUT",
      body: "x",
      headers: { "Content-Length": "1" },
      token: "local-token",
    });
    expect(response.status).toBe(403);
    expect(await env.ARTIFACTS.head("sigla/readonlyput0123")).toBeNull();
  });

  it("已删的旧 TURBO_TOKENS 即使设置也不被读：旧 token 401，PUT 也写不进去", async () => {
    const get = await call(`/v8/artifacts/${HASH}?slug=sigla`, { token: "legacy-token" });
    expect(get.status).toBe(401);
    const put = await call("/v8/artifacts/legacyput0123ab?slug=sigla", {
      method: "PUT",
      body: "x",
      headers: { "Content-Length": "1" },
      token: "legacy-token",
    });
    expect(put.status).toBe(401);
    expect(await env.ARTIFACTS.head("sigla/legacyput0123ab")).toBeNull();
  });

  it("team 不是 sigla 403", async () => {
    const response = await call(`/v8/artifacts/${HASH}?slug=other-team`);
    expect(response.status).toBe(403);
  });
});

describe("artifact 读写", () => {
  it("PUT → HEAD → GET 往返字节一致，带回 duration / tag", async () => {
    const bytes = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xff, 0x00, 0x7f, 0x80]);
    const put = await call(`/v8/artifacts/${HASH}?slug=sigla`, {
      method: "PUT",
      body: bytes,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(bytes.byteLength),
        "x-artifact-duration": "1234",
        "x-artifact-tag": "sig-abc",
      },
    });
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual({ urls: [`sigla/${HASH}`] });

    const head = await call(`/v8/artifacts/${HASH}?slug=sigla`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("x-artifact-duration")).toBe("1234");

    const get = await call(`/v8/artifacts/${HASH}?slug=sigla`);
    expect(get.status).toBe(200);
    expect(get.headers.get("x-artifact-duration")).toBe("1234");
    expect(get.headers.get("x-artifact-tag")).toBe("sig-abc");
    expect(new Uint8Array(await get.arrayBuffer())).toEqual(bytes);
  });

  it("GET 不存在 404", async () => {
    const response = await call("/v8/artifacts/0000000000000000?slug=sigla");
    expect(response.status).toBe(404);
  });

  it("ducktors 时代写入的对象（key = sigla/<hash>、无 customMetadata）照样能读", async () => {
    await env.ARTIFACTS.put("sigla/legacy0123abcd", "legacy-bytes");
    const response = await call("/v8/artifacts/legacy0123abcd?slug=sigla");
    expect(response.status).toBe(200);
    expect(new TextDecoder().decode(await response.arrayBuffer())).toBe("legacy-bytes");
  });

  it("非法 hash 400（挡住 key 路径注入）", async () => {
    const response = await call("/v8/artifacts/..%2Fother?slug=sigla");
    expect(response.status).toBe(400);
  });

  it("POST events 回 200 空", async () => {
    const response = await call("/v8/artifacts/events?slug=sigla", { method: "POST", body: "[]" });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
  });

  it("PUT 缺 Content-Length 411（R2 流式写要求长度已知）", async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.close();
      },
    });
    const response = await call(`/v8/artifacts/${HASH}?slug=sigla`, {
      method: "PUT",
      body,
      duplex: "half",
    } as RequestInit);
    expect(response.status).toBe(411);
  });

  it("team 也认 `?teamId=sigla`", async () => {
    await env.ARTIFACTS.put("sigla/teamid0123abcd", "x");
    const response = await call("/v8/artifacts/teamid0123abcd?teamId=sigla", { method: "HEAD" });
    expect(response.status).toBe(200);
  });

  it("status 只接 GET，PUT 405（不会写进 sigla/status）", async () => {
    const response = await call("/v8/artifacts/status?slug=sigla", { method: "PUT", body: "x" });
    expect(response.status).toBe(405);
  });
});
