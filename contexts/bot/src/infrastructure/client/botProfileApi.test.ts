import { afterEach, describe, expect, it, vi } from "vitest";

import { createBotProfileApi } from "./botProfileApi";

const ENTRY = {
  entryId: "01923a7b-0000-7000-8000-0000000000e1",
  body: "Mostly trades BTC",
  source: "bot_auto",
  sourceBotId: "01923a7b-0000-7000-8000-00000000000a",
  sourceBotName: "Scout",
  sourceRunId: "01923a7b-0000-7000-8000-0000000000r1",
  sourceMessageId: "m-1",
  revision: 1,
  createdAt: "2026-10-24T08:00:00.000Z",
  updatedAt: "2026-10-24T08:00:00.000Z",
};

const UNDONE = {
  ok: true,
  change: { kind: "added", entryId: ENTRY.entryId, revision: 1, body: ENTRY.body },
  undoneAt: "2026-10-24T09:00:00.000Z",
  message: "The user undid this.",
};

describe("createBotProfileApi", () => {
  afterEach(() => vi.restoreAllMocks());
  const api = createBotProfileApi("https://bot.test", "token");

  it.each([
    [401, "SESSION_INVALID", "session_invalid"],
    [422, "PROFILE_FULL", "profile_full"],
    [404, "ENTRY_NOT_FOUND", "entry_not_found"],
    [409, "ENTRY_CHANGED", "entry_changed"],
    [409, "ALREADY_UNDONE", "already_undone"],
    [404, "APPROVAL_NOT_FOUND", "approval_not_found"],
    [400, "VALIDATION_ERROR", "validation_error"],
    [500, "INTERNAL_ERROR", "unknown"],
  ])("%i %s → %s", async (status, error, failure) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error }), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
    await expect(api.add("x")).rejects.toMatchObject({ failure });
  });

  it("各端点的方法 / 路径 / Bearer / 请求体", async () => {
    const sent: Array<{ method: string; path: string; auth: string | null; body: unknown }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const request = input as Request;
      const text = await request.text();
      sent.push({
        method: request.method,
        path: new URL(request.url).pathname,
        auth: request.headers.get("authorization"),
        body: text === "" ? undefined : JSON.parse(text),
      });
      if (request.method === "DELETE") return new Response(null, { status: 204 });
      const body =
        request.method === "GET"
          ? { entries: [ENTRY], usedPercent: 2 }
          : new URL(request.url).pathname === "/v1/profile/undo"
            ? { result: UNDONE }
            : { entry: ENTRY };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    expect(await api.list()).toEqual({ entries: [ENTRY], usedPercent: 2 });
    expect(await api.add("x")).toEqual(ENTRY);
    expect(await api.update(ENTRY.entryId, "y")).toEqual(ENTRY);
    await api.remove(ENTRY.entryId);
    expect(await api.undo("ap-1")).toEqual(UNDONE);

    const auth = "Bearer token";
    expect(sent).toEqual([
      { method: "GET", path: "/v1/profile", auth, body: undefined },
      { method: "POST", path: "/v1/profile", auth, body: { body: "x" } },
      { method: "PATCH", path: `/v1/profile/${ENTRY.entryId}`, auth, body: { body: "y" } },
      { method: "DELETE", path: `/v1/profile/${ENTRY.entryId}`, auth, body: undefined },
      { method: "POST", path: "/v1/profile/undo", auth, body: { approvalId: "ap-1" } },
    ]);
  });
});
