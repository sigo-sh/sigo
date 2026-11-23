import { afterEach, describe, expect, it, vi } from "vitest";

import { BotApiError, createBotApi } from "./botApi";

const BOT = {
  botId: "01923a7b-0000-7000-8000-00000000000a",
  name: "Risk watch",
  instructions: "Warn me when margin gets tight.",
  avatar: { shape: "shield", color: "indigo" } as const,
  templateKey: null,
  notificationsMuted: false,
  lastMessageAt: "2026-10-24T09:30:00.000Z",
  lastMessagePreview: "Margin ratio is 82%, consider topping up.",
  unread: true,
  createdAt: "2026-10-24T08:00:00.000Z",
  updatedAt: "2026-10-24T08:00:00.000Z",
};

const RUN = {
  runId: "run-1",
  source: "user",
  routineId: null,
  status: "succeeded",
  failureReason: null,
  startedAt: "2026-10-24T08:00:00.000Z",
  finishedAt: "2026-10-24T08:00:05.000Z",
  modelSlot: "chat",
  provider: "anthropic",
  modelId: "claude-sonnet-5.5",
  inputTokens: 1200,
  outputTokens: 300,
  cachedTokens: 800,
  costEstimateUsd: "0.0042",
  planAllowanceUsd: null,
  toolCallCount: 0,
  searchCount: 0,
  readUntrusted: false,
  toolCalls: [],
  hits: null,
  firstMessageId: "m-user",
  lastMessageId: "m-bot",
};

describe("createBotApi", () => {
  afterEach(() => vi.restoreAllMocks());

  function respond(status: number, body: unknown) {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );
  }

  async function failureOf(run: () => Promise<unknown>) {
    try {
      await run();
    } catch (error) {
      return error instanceof BotApiError ? error.failure : error;
    }
    throw new Error("expected failure");
  }

  const api = createBotApi("https://bot.test", "token");

  it.each([
    [401, "SESSION_INVALID", "session_invalid"],
    [503, "PAUSED", "paused"],
    [404, "BOT_NOT_FOUND", "bot_not_found"],
    [400, "VALIDATION_ERROR", "validation_error"],
    [409, "APPROVAL_NOT_PENDING", "approval_not_pending"],
    [422, "NO_CREDENTIAL", "credential_unavailable"],
    [500, "INTERNAL_ERROR", "unknown"],
  ])("%i %s → %s", async (status, error, failure) => {
    respond(status, { error });
    expect(await failureOf(() => api.list())).toBe(failure);
  });

  it("各端点的方法 / 路径 / Bearer / 请求体", async () => {
    const sent: Array<{ method: string; url: string; auth: string | null; body: unknown }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const request = input as Request;
      const text = await request.text();
      sent.push({
        method: request.method,
        url: request.url,
        auth: request.headers.get("authorization"),
        body: text === "" ? undefined : JSON.parse(text),
      });
      const url = new URL(request.url);
      const body =
        request.method === "DELETE"
          ? { disabledSkills: [] }
          : url.pathname === "/v1/ws-ticket"
            ? { ticket: "t-1" }
            : url.pathname.endsWith("/runs")
              ? { runs: [RUN] }
              : url.pathname.includes("/runs/")
                ? { run: RUN }
                : { bot: BOT };
      return new Response(JSON.stringify(body), {
        status: request.method === "POST" ? 201 : 200,
        headers: { "content-type": "application/json" },
      });
    });

    await api.create({ name: "Risk watch", instructions: "x", avatar: BOT.avatar });
    await api.update(BOT.botId, { instructions: "y" });
    await api.remove(BOT.botId);
    expect(await api.runs(BOT.botId)).toEqual([RUN]);
    expect(await api.run(BOT.botId, RUN.runId)).toEqual(RUN);
    expect(await api.wsTicket(BOT.botId)).toBe("t-1");

    expect(sent).toEqual([
      {
        method: "POST",
        url: "https://bot.test/v1/bots",
        auth: "Bearer token",
        body: {
          name: "Risk watch",
          instructions: "x",
          avatar: { shape: "shield", color: "indigo" },
        },
      },
      {
        method: "PATCH",
        url: `https://bot.test/v1/bots/${BOT.botId}`,
        auth: "Bearer token",
        body: { instructions: "y" },
      },
      {
        method: "DELETE",
        url: `https://bot.test/v1/bots/${BOT.botId}`,
        auth: "Bearer token",
        body: undefined,
      },
      {
        method: "GET",
        url: `https://bot.test/v1/bots/${BOT.botId}/runs?limit=50`,
        auth: "Bearer token",
        body: undefined,
      },
      {
        method: "GET",
        url: `https://bot.test/v1/bots/${BOT.botId}/runs/${RUN.runId}`,
        auth: "Bearer token",
        body: undefined,
      },
      {
        method: "POST",
        url: "https://bot.test/v1/ws-ticket",
        auth: "Bearer token",
        body: { bot: BOT.botId },
      },
    ]);
  });
});

describe("createBotApi：确认卡（SIGLA-1831）", () => {
  afterEach(() => vi.restoreAllMocks());

  it("POST /bots/:botId/approvals/:approvalId { approved } → 答完的状态；坏回包抛", async () => {
    const sent: Array<{ method: string; path: string; body: unknown }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const request = input as Request;
      sent.push({
        method: request.method,
        path: new URL(request.url).pathname,
        body: await request.json(),
      });
      // 线上形状按契约的审批视图（SIG-228）：字段齐全才解得过
      const approval = {
        approvalId: "a1",
        kind: "venue_write",
        action: "place_order",
        status: "denied",
        deadline: "2026-10-24T08:10:00.000Z",
        result: null,
        resolvedAt: "2026-10-24T08:01:00.000Z",
      };
      return new Response(JSON.stringify(sent.length === 1 ? { approval } : { approval: {} }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const api = createBotApi("https://bot.test", "token");
    expect(await api.answerApproval(BOT.botId, "a1", false)).toBe("denied");
    expect(sent).toEqual([
      { method: "POST", path: `/v1/bots/${BOT.botId}/approvals/a1`, body: { approved: false } },
    ]);
    const routine = {
      name: "BTC 55k",
      task: "Explain",
      trigger: { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "UTC" },
      modelSlot: "chat",
      enabled: true,
    } as const;
    await api.answerApproval(BOT.botId, "a1", true, routine).catch(() => undefined);
    expect(sent.at(-1)?.body).toEqual({ approved: true, routine });
    await expect(api.answerApproval(BOT.botId, "a1", true)).rejects.toMatchObject({
      failure: "unknown",
    });
  });
});
