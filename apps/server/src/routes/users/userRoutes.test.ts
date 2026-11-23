import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createServerApp } from "../../app";
import type { Env } from "../../bindings";

const app = createServerApp({ now: () => Date.parse("2026-10-22T08:00:00.000Z") });
const runtime: Env = { USER_LIMIT_120: { limit: async () => ({ success: true }) } };

beforeEach(() => vi.spyOn(console, "info").mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

describe("user HTTP boundary", () => {
  it("returns a route error after mounting without changing method or resource errors", async () => {
    for (const path of ["/missing", "/users/missing/extra", "/auth/missing"]) {
      const response = await app.request("/api/user/v1" + path, {}, runtime);
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "ROUTE_NOT_FOUND" });
      expect(response.headers.get("Cache-Control")).toBe("no-store");
    }
    const method = await app.request("/api/user/v1/me", { method: "POST" }, runtime);
    expect(method.status).toBe(405);
    expect(await method.json()).toEqual({ error: "METHOD_NOT_ALLOWED" });
    const outside = await app.request("/api/missing", {}, runtime);
    expect(await outside.json()).toEqual({ error: "not found" });
  });

  it("rejects nonempty bodies on bodyless writes before accessing storage", async () => {
    const follow = "/me/following/11111111-1111-4111-8111-111111111111";
    for (const [path, method] of [
      [follow, "PUT"],
      [follow, "DELETE"],
      ["/auth/session", "DELETE"],
      ["/auth/sessions", "DELETE"],
    ] as const) {
      for (const body of ['{"userId":"another-user"}', "{}", "null", " "]) {
        const response = await app.request(
          "/api/user/v1" + path,
          { method, body, headers: { "Content-Type": "application/json" } },
          runtime,
        );
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ error: "VALIDATION_ERROR" });
      }
    }
  });

  it("still fails closed when public reads lack storage or the request quota", async () => {
    for (const bindings of [runtime, {}]) {
      const response = await app.request("/api/user/v1/users/by-username/alice", {}, bindings);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "SERVICE_UNAVAILABLE" });
    }
  });
});
