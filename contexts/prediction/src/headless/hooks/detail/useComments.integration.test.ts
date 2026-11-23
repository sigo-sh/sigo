// @vitest-environment jsdom
/**
 * useComments —— **取数 × WS 缓冲区**的接合（PRD T7；ADR-0051 集成层）。
 *
 * 真 `CommentTransport`（只把 socket 换成可编程替身）+ 真 domain 折树 + 真 `mapComment`；
 * 只把 BFF 那一发换成 stub。
 *
 * ⚠️ **不用 T7 点名的 `FakeSubscriptionClient`**：那是 shared-kernel 给 **HL** `SubscriptionClient` 造的替身，
 * 本 context 的 WS 缝是 `PolymarketSocketFactory`（ADR-0065 决策 3），塞不进去。同款理由、同款做法
 * ——伪装底层 client、跑真 transport 的 refcount，照 `useUnderlyingPrice.integration.test` 那套。
测的是「有风险的接合」：
 * 去重首现胜 · 顶插档 vs 计数档 · `applyPending()` 是**重取**不是插入 · 120s 轮询 · `enabled`。
 */
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { PredictionComment } from "../../../domain/entities/PredictionComment";
import type { CommentStreamRef } from "../../../domain/value-objects/commentStream";
import { fetchCommentsApi, type CommentPage } from "../../../infrastructure/api/fetchCommentsApi";
import { CommentTransport } from "../../../infrastructure/realtime/CommentTransport";
import type {
  PolymarketSocket,
  PolymarketSocketFactory,
} from "../../../infrastructure/realtime/polymarketSocket";
import type { PredictionRuntime } from "../../runtime/predictionRuntime";
import { PredictionRuntimeProvider } from "../../runtime/PredictionRuntimeProvider";
import { useComments } from "./useComments";

vi.mock("../../../infrastructure/api/fetchCommentsApi", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../infrastructure/api/fetchCommentsApi")>();
  return { ...actual, fetchCommentsApi: vi.fn() };
});

const mockFetch = vi.mocked(fetchCommentsApi);

class FakeCommentSocket implements PolymarketSocket {
  readonly sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((data: string) => void) | null = null;
  onclose: (() => void) | null = null;

  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.onclose?.();
  }
  open(): void {
    this.onopen?.();
  }
  emit(data: unknown): void {
    this.onmessage?.(typeof data === "string" ? data : JSON.stringify(data));
  }
  subscribeMessages(): unknown[] {
    return this.sent.filter((s) => s !== "PING").map((s) => JSON.parse(s) as unknown);
  }
}

let sockets: FakeCommentSocket[] = [];
let runtime: PredictionRuntime;

/** 只装本 hook 用到的那一件——runtime 的其余 feed 本套测试一律不碰。 */
function makeRuntime(): void {
  sockets = [];
  const createSocket: PolymarketSocketFactory = () => {
    const socket = new FakeCommentSocket();
    sockets.push(socket);
    queueMicrotask(() => socket.open());
    return socket;
  };
  runtime = {
    commentTransport: new CommentTransport({ createSocket }),
  } as unknown as PredictionRuntime;
}

const SERIES: CommentStreamRef = { kind: "series", id: "10684" };

/** 服务端那份（`likeCount` 已由 BFF 去重算好）。 */
function serverComment(id: string, parentCommentId: string | null = null): PredictionComment {
  return new PredictionComment({
    id,
    parentCommentId,
    createdAtIso: "2026-08-04T10:00:00Z",
    body: `server ${id}`,
    media: null,
    likeCount: 9,
    author: {
      proxyWallet: "0xa",
      name: null,
      pseudonym: "Beneficial-Act",
      displayUsernamePublic: false,
      avatarUrl: null,
    },
    positions: [],
  });
}

const page = (comments: readonly PredictionComment[], hasMore = false): CommentPage => ({
  comments,
  rootCount: comments.filter((c) => c.isRoot).length,
  hasMore,
});

/** WS `comment_created` 一帧（payload = 完整 comment 对象，实测形态）。 */
const createdFrame = (id: string, body = `ws ${id}`) => ({
  topic: "comments",
  type: "comment_created",
  payload: { id, parentCommentID: null, createdAt: "2026-08-04T10:05:00Z", body },
});

function emit(payload: unknown): void {
  act(() => {
    for (const socket of sockets) socket.emit(payload);
  });
}

/** 取数 / 签名端点的 API origin 从平台运行时注入（ADR-0341）。 */
const platform = createTestPlatformRuntime();

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function QueryWrapper({ children }: { children: ReactNode }) {
    return createElement(
      RuntimeRegistryProvider,
      { create: () => [bindRuntime(platformRuntimeSlot, platform)] },
      createElement(
        QueryClientProvider,
        { client },
        createElement(
          PredictionRuntimeProvider,
          { deps: { createRuntime: () => runtime } },
          children,
        ),
      ),
    );
  };
}

/** 渲染 hook（默认 `newest` + `all` = 顶插档）。 */
function render(input: Partial<Parameters<typeof useComments>[0]> = {}, wrapper = makeWrapper()) {
  return renderHook((props: Parameters<typeof useComments>[0]) => useComments(props), {
    wrapper,
    initialProps: { stream: SERIES, sort: "newest", audience: "all", ...input } as Parameters<
      typeof useComments
    >[0],
  });
}

beforeEach(() => {
  makeRuntime();
});

afterEach(() => {
  mockFetch.mockReset();
  vi.useRealTimers();
});

describe("useComments —— 取数 seam", () => {
  it("🔴 `stream` 为 null → 一个请求都不发、也不建连接", async () => {
    const { result } = render({ stream: null });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(mockFetch).not.toHaveBeenCalled();
    expect(sockets).toHaveLength(0);
    expect(result.current.threads).toEqual([]);
  });

  it("有 stream → 从 offset 0 起拉，扁平数组折成回复串", async () => {
    mockFetch.mockResolvedValue(page([serverComment("1"), serverComment("2", "1")]));
    const { result } = render();
    await waitFor(() => expect(result.current.threads).toHaveLength(1));
    expect(mockFetch).toHaveBeenCalledWith(
      platform.api,
      expect.objectContaining({ stream: SERIES, sort: "newest", audience: "all", offset: 0 }),
      expect.anything(),
    );
    expect(result.current.threads[0]!.replies.map((r) => r.id)).toEqual(["2"]);
  });

  it("🔴 翻页位移量是**根**条数：回复内联不计入 offset", async () => {
    // 第一页 6 根 + 3 条回复 = 9 行；下一页的 offset 必须是 6，不是 9。
    const roots = ["1", "2", "3", "4", "5", "6"].map((id) => serverComment(id));
    const replies = ["1", "2", "3"].map((id) => serverComment(`r${id}`, id));
    mockFetch
      .mockResolvedValueOnce(page([...roots, ...replies], true))
      .mockResolvedValueOnce(page([serverComment("7")]));

    const { result } = render();
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));
    act(() => result.current.fetchNextPage());
    await waitFor(() => expect(result.current.threads).toHaveLength(7));
    expect(mockFetch).toHaveBeenLastCalledWith(
      platform.api,
      expect.objectContaining({ offset: 6 }),
      expect.anything(),
    );
    expect(result.current.hasNextPage).toBe(false);
  });
});

describe("useComments —— WS 缓冲区（顶插档 = newest + all）", () => {
  it("新评论顶插到列表首位（不写进 query cache）", async () => {
    mockFetch.mockResolvedValue(page([serverComment("1")]));
    const { result } = render();
    await waitFor(() => expect(result.current.threads).toHaveLength(1));

    emit(createdFrame("99"));
    await waitFor(() => expect(result.current.threads).toHaveLength(2));
    expect(result.current.threads.map((t) => t.root.id)).toEqual(["99", "1"]);
    // 顶插档没有「N 条新评论」细条——它们已经在列表里了。
    expect(result.current.pendingCount).toBe(0);
    // 🔴 帧没有变成一次取数（它若写进 cache，offset 就整体位移了）。
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("🔴 去重**首现胜**：服务端随后也返回同一条，列表里仍只有一条、且是缓冲区那份", async () => {
    mockFetch.mockResolvedValue(page([serverComment("1")]));
    const { result } = render();
    await waitFor(() => expect(result.current.threads).toHaveLength(1));

    emit(createdFrame("1", "从 WS 先到的那份"));
    await waitFor(() => expect(result.current.threads).toHaveLength(1));
    const root = result.current.threads[0]!.root;
    expect(root.content).toEqual({ kind: "text", text: "从 WS 先到的那份" });
  });

  it("`comment_removed` → 那条从列表里摘掉（服务端那份也摘）", async () => {
    mockFetch.mockResolvedValue(page([serverComment("1"), serverComment("2")]));
    const { result } = render();
    await waitFor(() => expect(result.current.threads).toHaveLength(2));

    emit({ topic: "comments", type: "comment_removed", payload: { id: "1" } });
    await waitFor(() => expect(result.current.threads).toHaveLength(1));
    expect(result.current.threads[0]!.root.id).toBe("2");
  });
});

describe("useComments —— 非顶插档（most-liked / holders）", () => {
  it("🔴 只计数不插入：`pendingCount` 涨，列表不动", async () => {
    mockFetch.mockResolvedValue(page([serverComment("1")]));
    const { result } = render({ sort: "most-liked" });
    await waitFor(() => expect(result.current.threads).toHaveLength(1));

    emit(createdFrame("99"));
    await waitFor(() => expect(result.current.pendingCount).toBe(1));
    // 0 赞的新评论插进 Most liked 首位是**错的位次**——正确位次只有服务端知道。
    expect(result.current.threads.map((t) => t.root.id)).toEqual(["1"]);
  });

  it("🔴 `applyPending()` = **整流重取回第 1 页**，不是把缓冲区插进当前列表", async () => {
    mockFetch.mockResolvedValue(page([serverComment("1"), serverComment("2")], true));
    const { result } = render({ sort: "most-liked" });
    await waitFor(() => expect(result.current.threads).toHaveLength(2));
    act(() => result.current.fetchNextPage());
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));

    emit(createdFrame("99"));
    await waitFor(() => expect(result.current.pendingCount).toBe(1));

    // 重取那一页里，服务端把新评论排在它**该在**的位次（这里：末位）。
    mockFetch.mockResolvedValue(
      page([serverComment("1"), serverComment("2"), serverComment("99")]),
    );
    act(() => result.current.applyPending());

    await waitFor(() => expect(result.current.threads).toHaveLength(3));
    // ① 重取的是第 1 页（offset 0），不是接着翻页；
    expect(mockFetch).toHaveBeenLastCalledWith(
      platform.api,
      expect.objectContaining({ offset: 0 }),
      expect.anything(),
    );
    // ② 新评论落在服务端给的位次（末位），不是被顶插到首位；
    expect(result.current.threads.map((t) => t.root.id)).toEqual(["1", "2", "99"]);
    // ③ 细条消失（缓冲区已清空）。
    expect(result.current.pendingCount).toBe(0);
  });

  it("🔴 重取失败 → 缓冲区不清：那 n 条不许既不进列表、细条也没了", async () => {
    mockFetch.mockResolvedValue(page([serverComment("1")]));
    const { result } = render({ sort: "most-liked" });
    await waitFor(() => expect(result.current.threads).toHaveLength(1));

    emit(createdFrame("99"));
    await waitFor(() => expect(result.current.pendingCount).toBe(1));

    mockFetch.mockRejectedValue(new Error("BFF 502"));
    act(() => result.current.applyPending());
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));

    // 点一下的唯一效果不能是「新评论凭空消失，等 120s 轮询才回来」。
    expect(result.current.pendingCount).toBe(1);
  });

  it("`holders` 档同样不顶插（受众档与排序档一起决定）", async () => {
    mockFetch.mockResolvedValue(page([serverComment("1")]));
    const { result } = render({ sort: "newest", audience: "holders" });
    await waitFor(() => expect(result.current.threads).toHaveLength(1));

    emit(createdFrame("99"));
    await waitFor(() => expect(result.current.pendingCount).toBe(1));
    expect(result.current.threads).toHaveLength(1);
  });
});

describe("useComments —— 换档与订阅", () => {
  it("🔴 换档不重订：订阅只认流（updown 切窗同理，`parentEntityID` 不变）", async () => {
    mockFetch.mockResolvedValue(page([serverComment("1")]));
    const { result, rerender } = render();
    await waitFor(() => expect(result.current.threads).toHaveLength(1));
    expect(sockets).toHaveLength(1);

    rerender({ stream: SERIES, sort: "most-liked", audience: "all" });
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));

    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.subscribeMessages()).toHaveLength(1);
  });

  it("换档 = 整流重取（offset 归零）+ 缓冲区清空", async () => {
    mockFetch.mockResolvedValue(page([serverComment("1")], true));
    const { result, rerender } = render({ sort: "most-liked" });
    await waitFor(() => expect(result.current.threads).toHaveLength(1));

    emit(createdFrame("99"));
    await waitFor(() => expect(result.current.pendingCount).toBe(1));

    rerender({ stream: SERIES, sort: "oldest", audience: "all" });
    await waitFor(() =>
      expect(mockFetch).toHaveBeenLastCalledWith(
        platform.api,
        expect.objectContaining({ sort: "oldest", offset: 0 }),
        expect.anything(),
      ),
    );
    expect(result.current.pendingCount).toBe(0);
  });
});

describe("useComments —— 轮询降级", () => {
  it("🔴 恒 120s 轮询（WS 是文档未成文端点，掉线不报错）", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockFetch.mockResolvedValue(page([serverComment("1")]));
    const { result } = render();
    await waitFor(() => expect(result.current.threads).toHaveLength(1));
    expect(mockFetch).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });
});
