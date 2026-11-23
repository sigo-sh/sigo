// @vitest-environment node
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";

import type { ServerEnv } from "../../bindings";
import { userErrorResponse } from "./userHttp";

describe("userErrorResponse —— 500 体（SIG-45 review #9）", () => {
  it("未识别错误 → 500 { error: INTERNAL_ERROR, requestId }，requestId 取自请求上下文", async () => {
    const app = new Hono<ServerEnv>();
    app.use("*", async (c, next) => {
      c.set("requestId", "0af7651916cd43dd8448eb211c80319c");
      await next();
    });
    app.get("/boom", () => {
      throw new Error("boom");
    });
    app.onError(userErrorResponse);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const res = await app.request("/boom");

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: "INTERNAL_ERROR",
      requestId: "0af7651916cd43dd8448eb211c80319c",
    });
    error.mockRestore();
  });
});
