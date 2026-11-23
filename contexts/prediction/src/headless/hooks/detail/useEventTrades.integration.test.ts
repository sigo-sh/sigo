// @vitest-environment jsdom
/** fake socket/HTTP → 真 EventTrade transport/ACL/entity → React Query/reconciliation 的整链 seam。 */
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DataApiEventTradeDto } from "../../../infrastructure/data-api/dataApiDto";
import { EventTradeTransport } from "../../../infrastructure/realtime/EventTradeTransport";
import ordinarySpike from "../../../infrastructure/realtime/ordinaryEvent.spike.fixture.json";
import type {
  PolymarketSocket,
  PolymarketSocketFactory,
} from "../../../infrastructure/realtime/polymarketSocket";
import upDownSpike from "../../../infrastructure/realtime/upDownWindow.spike.fixture.json";
import type { PredictionRuntime } from "../../runtime/predictionRuntime";
import { PredictionRuntimeProvider } from "../../runtime/PredictionRuntimeProvider";
import {
  EVENT_TRADE_DEGRADED_POLL_INTERVAL_MS,
  EVENT_TRADE_RECONCILE_INTERVAL_MS,
  EVENT_TRADE_RECOVERY_WAIT_MS,
  useEventTrades,
} from "./useEventTrades";

const EVENT_SLUG = "us-announces-end-of-iranian-blockade-byptptpt-20260713152715080";
const UPDOWN_SLUG = "btc-updown-5m-1786100700";
const HASH_A = "0xd0c4e79c748791500e73180d5ffb7d1dea25639b11aa2f9dbda70f730cd0163d";
const YES_ASSET = "105018125001683421642188507083357166141411975719572822588636238221967305408092";
const NO_ASSET = "87823307068114498763935325850531429658457985750942226626931639924771886967405";
const ORDINARY_CONDITION = "0x5dc212b712dcf514432221436140eec9717aea8f9fbead457c858d14ee519b90";
const UPDOWN_CONDITION = "0x9b755492492fa14b63f76e7f246609ab2ac1e8a81610e5205b441aa1f9bf8d89";
const UPDOWN_ASSETS = [
  "102833663240855600652414953013208990290545581554158165552603430974589316202255",
  "65932925534867871742556315228738321079910263818983558515662924316118231833342",
];

function restoreRedactedWallets(messages: readonly unknown[]): readonly Record<string, unknown>[] {
  const wallets = new Map<string, string>();
  return messages.map((message) =>
    JSON.parse(
      JSON.stringify(message, (_key, value: unknown) => {
        if (typeof value !== "string" || !value.startsWith("<redacted-wallet:")) return value;
        const wallet =
          wallets.get(value) ?? `0x${(wallets.size + 1).toString(16).padStart(40, "0")}`;
        wallets.set(value, wallet);
        return wallet;
      }),
    ),
  ) as readonly Record<string, unknown>[];
}

const ORDINARY_CAPTURED_FRAMES = restoreRedactedWallets(ordinarySpike.messages);
const UPDOWN_CAPTURED_FRAMES = restoreRedactedWallets(upDownSpike.messages);

class FakeEventTradeSocket implements PolymarketSocket {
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
  emit(payload: unknown): void {
    this.onmessage?.(typeof payload === "string" ? payload : JSON.stringify(payload));
  }
}

let sockets: FakeEventTradeSocket[] = [];
let runtime: PredictionRuntime;
const fetchMock = vi.fn<typeof fetch>();

function makeRuntime(): void {
  sockets = [];
  const createSocket: PolymarketSocketFactory = () => {
    const socket = new FakeEventTradeSocket();
    sockets.push(socket);
    return socket;
  };
  runtime = {
    eventTradeTransport: new EventTradeTransport({ createSocket }),
  } as unknown as PredictionRuntime;
}

function ordinaryRestRow(overrides: Partial<DataApiEventTradeDto> = {}): DataApiEventTradeDto {
  return {
    proxyWallet: "0x1111111111111111111111111111111111111111",
    side: "BUY",
    asset: "yes-token",
    size: 100.07,
    price: 0.123,
    timestamp: 1_786_100_704,
    title: "US announces end of Iranian blockade by August 7, 2026?",
    outcome: "Yes",
    name: "maker-one",
    pseudonym: "Calm-Market",
    profileImage: "https://images.example/maker-one.png",
    transactionHash: HASH_A,
    ...overrides,
  };
}

function rtdsFrame(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    connection_id: "<redacted-connection>",
    topic: "activity",
    type: "trades",
    timestamp: 1_786_100_704_987,
    payload: {
      asset: YES_ASSET,
      bio: "",
      conditionId: "0x5dc212b712dcf514432221436140eec9717aea8f9fbead457c858d14ee519b90",
      eventSlug: EVENT_SLUG,
      icon: "https://images.example/event.png",
      name: "maker-one",
      outcome: "Yes",
      outcomeIndex: 0,
      price: 0.123,
      profileImage: "https://images.example/maker-one.png",
      proxyWallet: "0x1111111111111111111111111111111111111111",
      pseudonym: "Calm-Market",
      side: "BUY",
      size: 100.07,
      slug: "underlying-market-slug",
      timestamp: 1_786_100_704,
      title: "US announces end of Iranian blockade by August 7, 2026?",
      transactionHash: HASH_A,
      ...overrides,
    },
  };
}

function response(rows: readonly DataApiEventTradeDto[]): Response {
  return new Response(JSON.stringify(rows), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}
function pageRows(prefix: string, count: number): readonly DataApiEventTradeDto[] {
  return Array.from({ length: count }, (_, index) =>
    ordinaryRestRow({
      asset: `${prefix}-${index}`,
      title: `${prefix} market`,
      transactionHash: `0x${(index + (prefix === "first" ? 1 : 100)).toString(16).padStart(64, "0")}`,
    }),
  );
}

function makeQueryClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function makeWrapper(client = makeQueryClient()) {
  return function QueryWrapper({ children }: { children: ReactNode }) {
    return createElement(
      QueryClientProvider,
      { client },
      createElement(
        PredictionRuntimeProvider,
        { deps: { createRuntime: () => runtime } },
        children,
      ),
    );
  };
}

function renderEventTrades(
  input: {
    readonly eventId: string;
    readonly eventSlug: string;
    readonly allowedConditionIds: readonly string[];
    readonly allowedAssetIds: readonly string[];
  } = {
    eventId: "699735",
    eventSlug: EVENT_SLUG,
    allowedConditionIds: [ORDINARY_CONDITION],
    allowedAssetIds: [YES_ASSET, NO_ASSET],
  },
) {
  return renderHook(() => useEventTrades(input), {
    wrapper: makeWrapper(),
  });
}

beforeEach(() => {
  makeRuntime();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("useEventTrades", () => {
  it("订阅安装后立即取 REST；snapshot 在途仍缓冲 live 并以 REST 整组替换", async () => {
    let resolveSnapshot!: (value: Response) => void;
    fetchMock.mockImplementation(
      () => new Promise<Response>((resolve) => (resolveSnapshot = resolve)),
    );
    const { result } = renderEventTrades();

    expect(sockets).toHaveLength(1);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    act(() => sockets[0]!.open());
    act(() => sockets[0]!.emit(ORDINARY_CAPTURED_FRAMES[0]!));
    expect(result.current.trades).toHaveLength(1);
    expect(result.current.isLive).toBe(false);

    resolveSnapshot(
      response([
        ordinaryRestRow(),
        ordinaryRestRow({
          proxyWallet: "0x2222222222222222222222222222222222222222",
          asset: "no-token",
          price: 0.877,
          outcome: "No",
        }),
      ]),
    );

    await waitFor(() => expect(result.current.trades).toHaveLength(2));
    expect(result.current.trades.map((trade) => trade.outcome)).toEqual(["No", "Yes"]);
    expect(result.current.isLive).toBe(true);
    const request = fetchMock.mock.calls[0]![0] as Request;
    expect(Object.fromEntries(new URL(request.url).searchParams)).toEqual({
      eventId: "699735",
      takerOnly: "false",
      limit: "10",
      offset: "0",
    });
  });

  it("重进同一 event 必须等本次 snapshot 成功，不能用旧 Query cache 直接声明 Live", async () => {
    let resolveFreshSnapshot!: (value: Response) => void;
    fetchMock
      .mockResolvedValueOnce(response([ordinaryRestRow({ title: "cached-row" })]))
      .mockImplementationOnce(
        () => new Promise<Response>((resolve) => (resolveFreshSnapshot = resolve)),
      );
    const wrapper = makeWrapper();
    const firstMount = renderHook(
      () =>
        useEventTrades({
          eventId: "699735",
          eventSlug: EVENT_SLUG,
          allowedConditionIds: [ORDINARY_CONDITION],
          allowedAssetIds: [YES_ASSET, NO_ASSET],
        }),
      { wrapper },
    );
    act(() => sockets[0]!.open());
    await waitFor(() => expect(firstMount.result.current.isLive).toBe(true));
    firstMount.unmount();

    const secondMount = renderHook(
      () =>
        useEventTrades({
          eventId: "699735",
          eventSlug: EVENT_SLUG,
          allowedConditionIds: [ORDINARY_CONDITION],
          allowedAssetIds: [YES_ASSET, NO_ASSET],
        }),
      { wrapper },
    );
    act(() => sockets[1]!.open());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    expect(secondMount.result.current.trades.map((trade) => trade.marketTitle)).toEqual([
      "cached-row",
    ]);
    expect(secondMount.result.current.feedStatus).toBe("recovering");
    expect(secondMount.result.current.isLive).toBe(false);

    resolveFreshSnapshot(
      response([
        ordinaryRestRow({
          transactionHash: `0x${"e".repeat(64)}`,
          title: "fresh-row",
        }),
      ]),
    );
    await waitFor(() => expect(secondMount.result.current.isLive).toBe(true));
    expect(secondMount.result.current.trades.map((trade) => trade.marketTitle)).toEqual([
      "fresh-row",
    ]);
  });

  it("真实 ordinary-event spike 离线重放保留同 transaction 的 maker/taker 两行", async () => {
    fetchMock.mockResolvedValue(response([]));
    const { result } = renderEventTrades();
    act(() => sockets[0]!.open());
    await waitFor(() => expect(result.current.isLive).toBe(true));

    act(() => {
      for (const frame of ORDINARY_CAPTURED_FRAMES) sockets[0]!.emit(frame);
    });

    expect(result.current.trades).toHaveLength(4);
    expect(new Set(result.current.trades.map((trade) => trade.transactionHash)).size).toBe(2);
  });

  it("真实 UpDown spike 乱序与 exact duplicate 离线重放后仍稳定保留同 hash 多 fills", async () => {
    fetchMock.mockResolvedValue(response([]));
    const { result } = renderEventTrades({
      eventId: "805600",
      eventSlug: UPDOWN_SLUG,
      allowedConditionIds: [UPDOWN_CONDITION],
      allowedAssetIds: UPDOWN_ASSETS,
    });
    act(() => sockets[0]!.open());
    await waitFor(() => expect(result.current.isLive).toBe(true));

    act(() => {
      const reversed = [...UPDOWN_CAPTURED_FRAMES].reverse();
      for (const frame of reversed) sockets[0]!.emit(frame);
      sockets[0]!.emit(reversed[0]!);
    });

    expect(result.current.trades).toHaveLength(12);
    expect(new Set(result.current.trades.map((trade) => trade.transactionHash)).size).toBe(4);
    expect(
      result.current.trades.every(
        (trade, index, trades) => index === 0 || trades[index - 1]!.timestamp.gte(trade.timestamp),
      ),
    ).toBe(true);
    expect(result.current.isLive).toBe(true);
  });

  it("snapshot 后的新 RTDS transaction 会持续对账，直到 REST 索引后被完整组替换", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValueOnce(response([])).mockResolvedValueOnce(
      response([
        ordinaryRestRow(),
        ordinaryRestRow({
          proxyWallet: "0x2222222222222222222222222222222222222222",
          asset: "no-token",
          price: 0.877,
          outcome: "No",
        }),
      ]),
    );
    const { result } = renderEventTrades();
    act(() => sockets[0]!.open());
    await act(async () => vi.runOnlyPendingTimersAsync());
    expect(result.current.isLive).toBe(true);

    act(() => sockets[0]!.emit(rtdsFrame()));
    expect(result.current.trades).toHaveLength(1);
    await act(async () => vi.advanceTimersByTimeAsync(EVENT_TRADE_RECONCILE_INTERVAL_MS));
    await act(async () => vi.runOnlyPendingTimersAsync());

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.trades.map((trade) => trade.outcome)).toEqual(["No", "Yes"]);
  });

  it("断线立即保留 confirmed 行并进入 recovering；reopen 与单次 REST 200 都不能恢复 Live", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue(response([ordinaryRestRow()]));
    const { result } = renderEventTrades();
    act(() => sockets[0]!.open());
    await act(async () => vi.runOnlyPendingTimersAsync());
    expect(result.current.feedStatus).toBe("live");
    expect(result.current.trades).toHaveLength(1);

    act(() => sockets[0]!.close());
    expect(result.current.feedStatus).toBe("recovering");
    expect(result.current.isLive).toBe(false);
    expect(result.current.trades).toHaveLength(1);

    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(sockets).toHaveLength(2);
    act(() => sockets[1]!.open());
    await act(async () => vi.advanceTimersByTimeAsync(0));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.feedStatus).toBe("recovering");
    expect(result.current.isLive).toBe(false);
  });

  it("离线 REST 不能闭 gap；最新 reopen 后仍需新的 overlap 证明", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue(response([ordinaryRestRow()]));
    const { result } = renderEventTrades();
    act(() => sockets[0]!.open());
    await act(async () => vi.runOnlyPendingTimersAsync());
    act(() => sockets[0]!.close());

    await act(async () => vi.advanceTimersByTimeAsync(EVENT_TRADE_RECOVERY_WAIT_MS));
    await act(async () => vi.advanceTimersByTimeAsync(EVENT_TRADE_RECONCILE_INTERVAL_MS));
    await act(async () => vi.advanceTimersByTimeAsync(EVENT_TRADE_RECONCILE_INTERVAL_MS));
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(sockets).toHaveLength(2);
    expect(result.current.isLive).toBe(false);
    expect(result.current.feedStatus).toBe("delayed");
    const fetchesBeforeReopen = fetchMock.mock.calls.length;

    act(() => sockets[1]!.open());
    expect(result.current.feedStatus).toBe("delayed");
    expect(result.current.isLive).toBe(false);

    await act(async () => vi.advanceTimersByTimeAsync(EVENT_TRADE_RECONCILE_INTERVAL_MS));
    expect(result.current.isLive).toBe(false);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(fetchesBeforeReopen);

    await act(async () => vi.advanceTimersByTimeAsync(EVENT_TRADE_RECONCILE_INTERVAL_MS * 2));
    expect(result.current.feedStatus).toBe("delayed");
    expect(result.current.isLive).toBe(false);
  });

  it("REST eventual indexing 补进 gap 行后仍保持 delayed，不拿稳定旧 snapshot 冒充 completion watermark", async () => {
    vi.useFakeTimers();
    const boundary = ordinaryRestRow();
    const gapHash = `0x${"b".repeat(64)}`;
    let indexed = false;
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        fetchMock.mock.calls.length === 1
          ? response([boundary])
          : !indexed
            ? response([boundary])
            : response([
                ordinaryRestRow({ transactionHash: gapHash, name: "gap-maker" }),
                boundary,
              ]),
      ),
    );
    const { result } = renderEventTrades();
    act(() => sockets[0]!.open());
    await act(async () => vi.runOnlyPendingTimersAsync());
    act(() => sockets[0]!.close());
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    act(() => sockets[1]!.open());

    await act(async () => vi.advanceTimersByTimeAsync(EVENT_TRADE_RECONCILE_INTERVAL_MS));
    expect(result.current.trades.map((trade) => trade.transactionHash)).toContain(HASH_A);
    expect(result.current.feedStatus).toBe("recovering");

    await act(async () =>
      vi.advanceTimersByTimeAsync(EVENT_TRADE_RECOVERY_WAIT_MS - EVENT_TRADE_RECONCILE_INTERVAL_MS),
    );
    expect(result.current.feedStatus).toBe("delayed");
    expect(result.current.isLive).toBe(false);

    indexed = true;
    await act(async () => vi.advanceTimersByTimeAsync(EVENT_TRADE_RECONCILE_INTERVAL_MS));
    expect(result.current.feedStatus).toBe("delayed");
    await act(async () => vi.advanceTimersByTimeAsync(EVENT_TRADE_RECONCILE_INTERVAL_MS));
    expect(result.current.feedStatus).toBe("delayed");
    expect(result.current.isLive).toBe(false);
    expect(result.current.trades.map((trade) => trade.transactionHash)).toContain(gapHash);
  });

  it.each([
    ["event slug", { eventSlug: "wrong-event" }],
    ["condition", { conditionId: `0x${"f".repeat(64)}` }],
    ["token", { asset: "123456789" }],
    ["schema", { outcomeIndex: "not-an-integer" }],
  ] as const)(
    "decoder %s 不匹配 fail closed 为 degraded，同时保留诚实 REST 行",
    async (_name, frame) => {
      fetchMock.mockResolvedValue(response([ordinaryRestRow()]));
      const { result } = renderEventTrades();
      act(() => sockets[0]!.open());
      await waitFor(() => expect(result.current.feedStatus).toBe("live"));

      act(() => sockets[0]!.emit(rtdsFrame(frame)));

      expect(result.current.feedStatus).toBe("degraded");
      expect(result.current.trades).toHaveLength(1);
    },
  );

  it("decoder 降级后关闭 live path 并按低频 REST-only snapshot 继续更新", async () => {
    fetchMock.mockResolvedValue(response([ordinaryRestRow()]));
    const { result } = renderEventTrades();
    act(() => sockets[0]!.open());
    await waitFor(() => expect(result.current.feedStatus).toBe("live"));
    vi.useFakeTimers();

    act(() => sockets[0]!.emit(rtdsFrame({ outcomeIndex: "not-an-integer" })));
    expect(result.current.feedStatus).toBe("degraded");
    const fetchesBeforePoll = fetchMock.mock.calls.length;

    await act(async () => vi.advanceTimersByTimeAsync(EVENT_TRADE_DEGRADED_POLL_INTERVAL_MS));

    expect(fetchMock.mock.calls.length).toBeGreaterThan(fetchesBeforePoll);
    expect(sockets).toHaveLength(1);
  });

  it("切 event generation 后旧 socket frame、旧 REST promise 与旧 retry timer 都不能污染新 feed", async () => {
    vi.useFakeTimers();
    let resolveOldRest!: (value: Response) => void;
    fetchMock
      .mockImplementationOnce(() => new Promise<Response>((resolve) => (resolveOldRest = resolve)))
      .mockResolvedValueOnce(
        response([
          ordinaryRestRow({
            transactionHash: `0x${"c".repeat(64)}`,
            title: "new-window-row",
          }),
        ]),
      )
      .mockResolvedValueOnce(
        response([
          ordinaryRestRow({
            transactionHash: `0x${"d".repeat(64)}`,
            title: "fresh-a-generation-row",
          }),
        ]),
      );
    type Input = Parameters<typeof useEventTrades>[0];
    const oldInput: Input = {
      eventId: "699735",
      eventSlug: EVENT_SLUG,
      allowedConditionIds: [ORDINARY_CONDITION],
      allowedAssetIds: [YES_ASSET, NO_ASSET],
    };
    const newInput: Input = {
      eventId: "805600",
      eventSlug: UPDOWN_SLUG,
      allowedConditionIds: [UPDOWN_CONDITION],
      allowedAssetIds: UPDOWN_ASSETS,
    };
    const { result, rerender } = renderHook(
      ({ input }: { readonly input: Input }) => useEventTrades(input),
      { wrapper: makeWrapper(), initialProps: { input: oldInput } },
    );
    act(() => sockets[0]!.open());
    await act(async () => vi.runOnlyPendingTimersAsync());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    act(() => sockets[0]!.close());

    rerender({ input: newInput });
    expect(sockets).toHaveLength(2);
    act(() => sockets[1]!.open());
    await act(async () => vi.runOnlyPendingTimersAsync());
    expect(result.current.trades.map((trade) => trade.marketTitle)).toEqual(["new-window-row"]);

    rerender({ input: oldInput });
    expect(sockets).toHaveLength(3);
    act(() => sockets[2]!.open());
    await act(async () => vi.runOnlyPendingTimersAsync());
    expect(result.current.trades.map((trade) => trade.marketTitle)).toEqual([
      "fresh-a-generation-row",
    ]);

    act(() => {
      sockets[0]!.emit(rtdsFrame());
      resolveOldRest(response([ordinaryRestRow({ title: "old-window-row" })]));
    });
    await act(async () => vi.advanceTimersByTimeAsync(60_000));

    expect(sockets).toHaveLength(3);
    expect(result.current.trades.map((trade) => trade.marketTitle)).toEqual([
      "fresh-a-generation-row",
    ]);
  });

  it("满十行时按 offset 追加下一页，末页不足十行后停止", async () => {
    fetchMock.mockImplementation((input) => {
      const offset = Number(new URL((input as Request).url).searchParams.get("offset"));
      const rows = offset === 0 ? pageRows("first", 10) : pageRows("last", 3);
      return Promise.resolve(
        new Response(JSON.stringify(rows), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    });
    const { result } = renderEventTrades();
    act(() => sockets[0]!.open());

    await waitFor(() => expect(result.current.trades).toHaveLength(10));
    expect(result.current.hasNextPage).toBe(true);

    act(() => result.current.fetchNextPage());

    await waitFor(() => expect(result.current.trades).toHaveLength(13));
    expect(result.current.hasNextPage).toBe(false);
    expect(
      fetchMock.mock.calls.map(([input]) =>
        new URL((input as Request).url).searchParams.get("offset"),
      ),
    ).toEqual(["0", "10", "10"]);
  });

  it("下一页在途时忽略重复续拉，不重复请求同一个 offset", async () => {
    let resolveNextPage: ((response: Response) => void) | undefined;
    fetchMock.mockImplementation((input) => {
      const offset = new URL((input as Request).url).searchParams.get("offset");
      if (offset === "0") {
        return Promise.resolve(
          new Response(
            JSON.stringify([
              ...pageRows("first", 9),
              ordinaryRestRow({ transactionHash: "malformed-boundary-hash" }),
            ]),
            {
              status: 200,
              headers: { "content-type": "application/json" },
            },
          ),
        );
      }
      return new Promise<Response>((resolve) => {
        resolveNextPage = resolve;
      });
    });
    const { result } = renderEventTrades();
    act(() => sockets[0]!.open());
    await waitFor(() => expect(result.current.hasNextPage).toBe(true));

    act(() => {
      result.current.fetchNextPage();
      result.current.fetchNextPage();
    });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(resolveNextPage).toBeDefined();
    act(() => {
      resolveNextPage!(
        new Response(JSON.stringify(pageRows("last", 1)), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    });
    await waitFor(() => expect(result.current.isFetchingNextPage).toBe(false));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
