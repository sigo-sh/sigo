import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import ky from "ky";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { createContractClient } from "./client";
import { contractProblems } from "./compat";
import { defineEndpoint } from "./endpoint";
import { ContractResponseError } from "./errors";
import { mountEndpoint } from "./hono";
import { ContractDefinitionError } from "./schema";

const getItem = defineEndpoint({
  method: "GET",
  path: "/api/demo/v1/items/:itemId",
  request: z.strictObject({ itemId: z.string(), verbose: z.enum(["1"]).optional() }),
  response: z.object({ itemId: z.string(), title: z.string() }),
  errors: ["ITEM_NOT_FOUND"],
  examples: [
    { name: "found", request: { itemId: "a b" }, response: { itemId: "a b", title: "A" } },
  ],
});

const renameItem = defineEndpoint({
  method: "POST",
  path: "/api/demo/v1/items/:itemId",
  request: z.strictObject({ itemId: z.string(), title: z.string().min(1) }),
  response: z.undefined(),
  status: 204,
  errors: [],
  examples: [{ name: "rename", request: { itemId: "a", title: "B" }, response: undefined }],
});

describe("defineEndpoint", () => {
  it("request 根不是 strict（客户端输入要严格）/ 路径参数不在 request：构造即抛", () => {
    expect(() =>
      defineEndpoint({
        ...getItem,
        request: z.object({ itemId: z.string() }),
        examples: getItem.examples,
      }),
    ).toThrow(/z\.strictObject/);
    expect(() =>
      defineEndpoint({
        ...getItem,
        request: z.strictObject({ id: z.string() }),
        examples: [{ name: "x", request: { id: "a" }, response: { itemId: "a", title: "A" } }],
      }),
    ).toThrow(/:itemId/);
  });

  it("response 是 strict（要宽进）：构造期不遍历 schema 树（启动开销），由 contractProblems 报、首次使用时抛", async () => {
    const strictReply = defineEndpoint({
      ...getItem,
      response: z.strictObject({ itemId: z.string(), title: z.string() }),
    });
    expect(contractProblems({ strictReply }).join("\n")).toMatch(/必须宽进/);
    const app = new Hono();
    mountEndpoint(app, strictReply, () => ({ itemId: "a", title: "A" }));
    app.onError((error, c) =>
      c.json({ error: error.name }, error instanceof HTTPException ? error.status : 500),
    );
    const response = await app.request("/api/demo/v1/items/a");
    expect(await response.json()).toEqual({ error: "ContractDefinitionError" });
    const client = createContractClient(
      ky.create({ fetch: () => Promise.resolve(Response.json({})) }),
      { strictReply },
      { baseUrl: "https://x.test" },
    );
    expect(() => client.strictReply({ itemId: "a" })).toThrow(ContractDefinitionError);
  });
});

/** 测试用 app：错误体与各 Worker 一致（`{ error }`）。 */
function demoApp(reply: (itemId: string) => unknown) {
  const app = new Hono();
  app.onError((error, c) =>
    error instanceof HTTPException
      ? c.json({ error: error.message }, error.status)
      : c.json({ error: error instanceof ContractResponseError ? "CONTRACT" : "INTERNAL" }, 500),
  );
  const items = new Hono();
  mountEndpoint(items, getItem, ({ itemId }) => reply(itemId) as never, {
    base: "/api/demo/v1/items",
  });
  const renamed: unknown[] = [];
  mountEndpoint(items, renameItem, (input) => void renamed.push(input), {
    base: "/api/demo/v1/items",
  });
  app.route("/api/demo/v1/items", items);
  const http = ky.create({
    retry: 0,
    fetch: async (input, init) =>
      app.request(input instanceof Request ? input : new Request(input, init)),
  });
  return {
    app,
    renamed,
    client: createContractClient(http, { getItem, renameItem }, { baseUrl: "http://demo" }),
  };
}

describe("mountEndpoint 的前置门（before）", () => {
  function guardedApp() {
    const app = new Hono();
    app.onError((error, c) =>
      error instanceof HTTPException
        ? c.json({ error: error.message }, error.status)
        : c.json({ error: "INTERNAL" }, 500),
    );
    const items = new Hono();
    const seen: string[] = [];
    mountEndpoint(items, renameItem, () => void seen.push("handler"), {
      base: "/api/demo/v1/items",
      before: (c) => {
        seen.push("before");
        if (c.req.header("Authorization") !== "Bearer ok")
          throw new HTTPException(401, { message: "SESSION_INVALID" });
      },
    });
    app.route("/api/demo/v1/items", items);
    return { app, seen };
  }

  it("未认证：先于读体与解析入参就拒（坏体也回 401，不泄露入参校验），handler 不跑", async () => {
    const { app, seen } = guardedApp();
    const denied = await app.request("/api/demo/v1/items/x", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{",
    });
    expect([denied.status, await denied.json()]).toEqual([401, { error: "SESSION_INVALID" }]);
    expect(seen).toEqual(["before"]);
  });

  it("认证通过：再解析入参（坏体 400），合法才进 handler；方法门仍先于前置门", async () => {
    const { app, seen } = guardedApp();
    const auth = { "Content-Type": "application/json", Authorization: "Bearer ok" };
    const bad = await app.request("/api/demo/v1/items/x", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ title: 1 }),
    });
    expect(bad.status).toBe(400);
    const ok = await app.request("/api/demo/v1/items/x", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ title: "B" }),
    });
    expect(ok.status).toBe(204);
    expect((await app.request("/api/demo/v1/items/x", { method: "PUT" })).status).toBe(405);
    expect(seen).toEqual(["before", "before", "handler"]);
  });
});

describe("mountEndpoint × createContractClient", () => {
  it("往返：路径参数编码、响应出口剥掉契约外字段、客户端解析", async () => {
    const { client, app } = demoApp((itemId) => ({ itemId, title: "A", internalNote: "secret" }));
    await expect(client.getItem({ itemId: "a b" })).resolves.toEqual({ itemId: "a b", title: "A" });
    const raw = await app.request("/api/demo/v1/items/x");
    expect(await raw.json()).toEqual({ itemId: "x", title: "A" });
  });

  it("204 端点：JSON 体进 handler，客户端不解析响应体", async () => {
    const { client, renamed } = demoApp(() => ({}));
    await expect(client.renameItem({ itemId: "a", title: "B" })).resolves.toBeUndefined();
    expect(renamed).toEqual([{ itemId: "a", title: "B" }]);
  });

  it("客户端输入严格：多余查询参数 / 坏 JSON / 非 JSON 体 → 400 / 415", async () => {
    const { app } = demoApp((itemId) => ({ itemId, title: "A" }));
    expect((await app.request("/api/demo/v1/items/x?extra=1")).status).toBe(400);
    const badJson = await app.request("/api/demo/v1/items/x", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{",
    });
    expect([badJson.status, await badJson.json()]).toEqual([400, { error: "VALIDATION_ERROR" }]);
    const text = await app.request("/api/demo/v1/items/x", { method: "POST", body: "x" });
    expect(text.status).toBe(415);
    // 空体当 `{}`：缺必填字段走 400 VALIDATION_ERROR，不是 415 / 500（无字段的 POST 端点可以不带体）。
    const empty = await app.request("/api/demo/v1/items/x", { method: "POST" });
    expect([empty.status, await empty.json()]).toEqual([400, { error: "VALIDATION_ERROR" }]);
  });

  it("同一路径多个方法共用 405 门：方法不符回 405 + Allow 列出全部方法", async () => {
    const { app } = demoApp((itemId) => ({ itemId, title: "A" }));
    const response = await app.request("/api/demo/v1/items/x", { method: "DELETE" });
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET, POST, OPTIONS");
  });

  it("服务端回了不合契约的响应 = 500（严出）；客户端解析不了 = ContractResponseError", async () => {
    const { app } = demoApp(() => ({ itemId: 1 }));
    expect((await app.request("/api/demo/v1/items/x")).status).toBe(500);
    const http = ky.create({ retry: 0, fetch: async () => Response.json({ itemId: "x" }) });
    const client = createContractClient(http, { getItem }, { baseUrl: "http://demo" });
    await expect(client.getItem({ itemId: "x" })).rejects.toThrow(ContractResponseError);
  });
});
