// @vitest-environment jsdom
// 答确认卡按结算权威选基址（ADR-0320 §5，SIG-89）：`authority: "execution"` 直连执行环境，缺省 / `"bot"` 走 bot；
// 执行环境的失败归一成 `BotApiError`（两壳的答复错误文案只认它）。执行环境的答卡由壳交进来（SIG-234），这里交 trade-execution 的真实现。
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";
import { tradeExecutionRuntimeSlot, useExecutionApprovalAnswer } from "@sigla/trade-execution";
import { createTestTradeExecutionRuntime } from "@sigla/trade-execution/testing";

import { BotApiError } from "../../infrastructure/client/botApi";
import { createTestBotOwnerSession, createTestBotRuntime } from "../../testing";
import { testBotResponse } from "../../testing/createTestBotRuntime";
import { botRuntimeSlot } from "../providers/botRuntimeSlot";
import { useAnswerApproval } from "./useBots";

const SESSION = createTestBotOwnerSession();

const requested: string[] = [];
const fake = createTestBotRuntime({
  origin: "https://bot.test",
  routes: {
    // 契约要完整的审批视图（ADR-0319，SIG-228）
    "POST /bots/:botId/approvals/:approvalId": (request) => ({
      approval: {
        approvalId: request.params["approvalId"],
        kind: "persistent_change",
        action: "propose_routine",
        status: "executed",
        deadline: "2026-11-20T00:00:00.000Z",
        result: null,
        resolvedAt: "2026-11-20T00:00:00.000Z",
      },
    }),
    "POST /approvals/:approvalId/answer": (request) =>
      request.params["approvalId"] === "stale"
        ? testBotResponse(409, { error: "NOT_PENDING" })
        : { approval: { status: "executed" } },
  },
});
let previousFetch: typeof globalThis.fetch;

beforeEach(() => {
  requested.length = 0;
  previousFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    requested.push(input instanceof Request ? input.url : String(input));
    return fake.fetch(input, init);
  };
});
afterEach(() => {
  globalThis.fetch = previousFetch;
});

const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });

function wrapper({ children }: { readonly children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(platformRuntimeSlot, createTestPlatformRuntime()),
          bindRuntime(botRuntimeSlot, fake.runtime),
          bindRuntime(
            tradeExecutionRuntimeSlot,
            createTestTradeExecutionRuntime("https://execution.test"),
          ),
        ]}
      >
        {children}
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

describe("useAnswerApproval：按 ApprovalRef.authority 选基址", () => {
  it('authority: "execution" 走 execution 基址（不碰 bot）', async () => {
    const { result } = renderHook(
      () => useAnswerApproval(SESSION, "bot-1", useExecutionApprovalAnswer(SESSION)),
      { wrapper },
    );
    result.current.mutate({ approvalId: "a1", approved: true, authority: "execution" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(requested).toEqual(["https://execution.test/v1/approvals/a1/answer"]);
    expect(result.current.data).toBe("executed");
  });

  it('authority: "bot" 与缺省都走 bot 基址', async () => {
    const { result } = renderHook(
      () => useAnswerApproval(SESSION, "bot-1", useExecutionApprovalAnswer(SESSION)),
      { wrapper },
    );
    result.current.mutate({ approvalId: "a2", approved: false, authority: "bot" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    result.current.mutate({ approvalId: "a3", approved: true });
    await waitFor(() => expect(requested).toHaveLength(2));
    expect(requested).toEqual([
      "https://bot.test/v1/bots/bot-1/approvals/a2",
      "https://bot.test/v1/bots/bot-1/approvals/a3",
    ]);
  });

  it("执行环境回 409 NOT_PENDING ⇒ BotApiError approval_not_pending", async () => {
    const { result } = renderHook(
      () => useAnswerApproval(SESSION, "bot-1", useExecutionApprovalAnswer(SESSION)),
      { wrapper },
    );
    result.current.mutate({ approvalId: "stale", approved: true, authority: "execution" });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(BotApiError);
    expect((result.current.error as BotApiError).failure).toBe("approval_not_pending");
  });
});
