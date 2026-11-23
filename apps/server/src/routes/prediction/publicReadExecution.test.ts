// @vitest-environment node
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { describe, expect, it, vi } from "vitest";

import type { ServerEnv } from "../../bindings";
import { executePredictionPublicRead } from "./publicReadExecution";

/** 挂一条走 `executePredictionPublicRead` 的临时路由（缓存头经 `c.header` 带出，502 经 HTTPException 抛出）。 */
function appWith(load: () => Promise<unknown>): Hono<ServerEnv> {
  const app = new Hono<ServerEnv>();
  app.onError((error, c) =>
    error instanceof HTTPException
      ? c.json({ error: error.message }, error.status)
      : c.text("x", 500),
  );
  app.get("/", async (c) =>
    c.json(await executePredictionPublicRead(c, load, { maxAgeSeconds: 60, swrSeconds: 120 })),
  );
  return app;
}

describe("executePredictionPublicRead", () => {
  it("把 loader 结果带上可共享缓存的头交回", async () => {
    const load = vi.fn(async () => ({ events: [], total: 0 }));

    const response = await appWith(load).request("/");

    expect(load).toHaveBeenCalledOnce();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=60, stale-while-revalidate=120",
    );
    await expect(response.json()).resolves.toEqual({ events: [], total: 0 });
  });

  it.each([
    [
      "同步抛错",
      () => {
        throw new Error("upstream down");
      },
    ],
    ["异步拒绝", async () => Promise.reject(new Error("upstream down"))],
  ])("把%s转成不可缓存的 502", async (_case, load) => {
    const response = await appWith(load).request("/");

    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBeNull();
    await expect(response.json()).resolves.toEqual({ error: "upstream unavailable" });
  });
});
