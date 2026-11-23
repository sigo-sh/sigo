// @vitest-environment jsdom
// 列表出现即预读线程副本（ADR-0240）：进线程时 store 已有内容；不重复读，也不为长列表全量解密。
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { BotOwnerSession, BotRuntime } from "../../infrastructure/client/botRuntime";
import { useBotRuntime } from "../providers/botRuntimeSlot";
import { resetThreadStoresForTest, threadStoreFor, withThreadCleanup } from "./threadStore";
import { usePreloadThreadReplicas } from "./useThreadLifecycle";

vi.mock("../providers/botRuntimeSlot", () => ({ useBotRuntime: vi.fn() }));

const SESSION = { userId: "u1" } as BotOwnerSession;
const OWNER = "u1@https://bot.test";

function setup() {
  const read = vi.fn((_owner: string, _conversation: string) =>
    Promise.resolve({
      version: 1,
      messages: [{ id: "m1", role: "assistant" as const, parts: [] }],
      hasOlder: false,
      readingAnchor: null,
    }),
  );
  const runtime = {
    botOrigin: () => "https://bot.test",
    threadReplica: {
      read,
      write: () => Promise.resolve(),
      remove: () => Promise.resolve(),
      clear: () => Promise.resolve(),
    },
    homeSnapshot: null,
  } as unknown as BotRuntime;
  vi.mocked(useBotRuntime).mockReturnValue(withThreadCleanup(runtime));
  return read;
}

describe("usePreloadThreadReplicas", () => {
  afterEach(() => resetThreadStoresForTest());

  it("列表到手 ⇒ 副本读进 store，进线程时已有内容；重渲不重复读", async () => {
    const read = setup();
    const { rerender } = renderHook(() => usePreloadThreadReplicas(SESSION, ["a", "b"]));
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(threadStoreFor(OWNER, "a").getState().conversation.messages).toHaveLength(1),
    );
    rerender();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("长列表只读靠前的；没有会话或列表 ⇒ 不读", async () => {
    const read = setup();
    renderHook(() => usePreloadThreadReplicas(null, ["a"]));
    renderHook(() => usePreloadThreadReplicas(SESSION, undefined));
    expect(read).not.toHaveBeenCalled();
    renderHook(() =>
      usePreloadThreadReplicas(
        SESSION,
        Array.from({ length: 20 }, (_, index) => `bot-${index}`),
      ),
    );
    await waitFor(() => expect(read).toHaveBeenCalledTimes(8));
  });
});
