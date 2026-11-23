// @vitest-environment jsdom
import type { JSX, PropsWithChildren } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PerpsExchangeRepository } from "../../../infrastructure/exchange/PerpsExchangeRepository";
import type { PerpsOrderSubmissionWriter } from "../../../infrastructure/exchange/PerpsOrderSubmissionWriter";
import { useExchangeBundle } from "./useExchangeRepo";
import { TradingSignerNotReadyError, usePerpsMutation } from "./usePerpsMutation";

vi.mock("./useExchangeRepo", () => ({ useExchangeBundle: vi.fn() }));
const useExchangeBundleMock = vi.mocked(useExchangeBundle);

// 回读门（读名 → feed 回读）另有自己的测试；这里只看 mutation 何时、以哪些读名调它。
const refreshReads = vi.hoisted(() =>
  vi.fn<(reads: ReadonlyArray<string>) => Promise<void>>(() => Promise.resolve()),
);
vi.mock("../account/usePerpsAccountRefresh", () => ({
  useRefreshPerpsAccounts: () => refreshReads,
}));

// run 只透传，从不真调方法——占位对象足够。
const fakeRepo = {} as PerpsExchangeRepository;
const fakeWriter = {} as PerpsOrderSubmissionWriter;
const fakeBundle = { repo: fakeRepo, writer: fakeWriter } as NonNullable<
  ReturnType<typeof useExchangeBundle>
>;

function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function wrapperFor(qc: QueryClient): (props: PropsWithChildren) => JSX.Element {
  return function Wrapper({ children }: PropsWithChildren): JSX.Element {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  refreshReads.mockImplementation(() => Promise.resolve());
});

describe("usePerpsMutation", () => {
  it("repo 未就绪 → 抛「交易签名者未就绪」，run 不被调用", async () => {
    useExchangeBundleMock.mockReturnValue(undefined);
    const run = vi.fn();
    const { result } = renderHook(() => usePerpsMutation<void>(undefined, { run }), {
      wrapper: wrapperFor(createQueryClient()),
    });

    await expect(result.current.mutateAsync()).rejects.toThrow("Trading signer not ready");
    await expect(result.current.mutateAsync()).rejects.toBeInstanceOf(TradingSignerNotReadyError);
    expect(run).not.toHaveBeenCalled();
  });

  it("repo 就绪 → run 收到就绪 repo + vars，返回值透传", async () => {
    useExchangeBundleMock.mockReturnValue(fakeBundle);
    const run = vi.fn().mockResolvedValue("ok");
    const { result } = renderHook(
      () => usePerpsMutation<{ x: number }, string>(undefined, { run }),
      { wrapper: wrapperFor(createQueryClient()) },
    );

    await expect(result.current.mutateAsync({ x: 1 })).resolves.toBe("ok");
    expect(run).toHaveBeenCalledWith(fakeRepo, { x: 1 }, fakeBundle);
  });

  it("refreshOnSettled：成功与失败都刷新（撤单类语义）", async () => {
    useExchangeBundleMock.mockReturnValue(fakeBundle);

    const { result: okResult } = renderHook(
      () =>
        usePerpsMutation<void>(undefined, {
          run: () => Promise.resolve(),
          refreshOnSettled: ["openOrders"],
        }),
      { wrapper: wrapperFor(createQueryClient()) },
    );
    await okResult.current.mutateAsync();
    await waitFor(() => expect(refreshReads).toHaveBeenCalledWith(["openOrders"]));
    refreshReads.mockClear();

    const { result: failResult } = renderHook(
      () =>
        usePerpsMutation<void>(undefined, {
          run: () => Promise.reject(new Error("boom")),
          refreshOnSettled: ["openOrders"],
        }),
      { wrapper: wrapperFor(createQueryClient()) },
    );
    await expect(failResult.current.mutateAsync()).rejects.toThrow("boom");
    await waitFor(() => expect(refreshReads).toHaveBeenCalledWith(["openOrders"]));
  });

  it("refreshOnSuccess：仅成功刷新，失败不刷（写模式类语义）", async () => {
    useExchangeBundleMock.mockReturnValue(fakeBundle);

    const { result: failResult } = renderHook(
      () =>
        usePerpsMutation<void>(undefined, {
          run: () => Promise.reject(new Error("boom")),
          refreshOnSuccess: ["account"],
        }),
      { wrapper: wrapperFor(createQueryClient()) },
    );
    await expect(failResult.current.mutateAsync()).rejects.toThrow("boom");
    await waitFor(() => expect(failResult.current.isError).toBe(true));
    expect(refreshReads).not.toHaveBeenCalledWith(["account"]);

    const { result: okResult } = renderHook(
      () =>
        usePerpsMutation<void>(undefined, {
          run: () => Promise.resolve(),
          refreshOnSuccess: ["account"],
        }),
      { wrapper: wrapperFor(createQueryClient()) },
    );
    await okResult.current.mutateAsync();
    await waitFor(() => expect(refreshReads).toHaveBeenCalledWith(["account"]));
  });

  it("refreshOnSuccess：mutation 等待权威查询刷新完成后才成功", async () => {
    useExchangeBundleMock.mockReturnValue(fakeBundle);
    const qc = createQueryClient();
    let finishInvalidate: (() => void) | undefined;
    refreshReads.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishInvalidate = resolve;
        }),
    );
    const { result } = renderHook(
      () =>
        usePerpsMutation<void>(undefined, {
          run: () => Promise.resolve(),
          refreshOnSuccess: ["account"],
        }),
      { wrapper: wrapperFor(qc) },
    );

    let settled = false;
    const mutation = result.current.mutateAsync().then(() => {
      settled = true;
    });
    await waitFor(() => expect(refreshReads).toHaveBeenCalledWith(["account"]));
    expect(settled).toBe(false);

    finishInvalidate?.();
    await mutation;
    expect(settled).toBe(true);
  });

  // SIGLA-498：交易所受理与后置刷新是两个阶段——刷新失败不得反向改写已受理的写。
  it("refreshOnSuccess 回读失败：mutation 仍成功，改由 onRefreshError 透出", async () => {
    useExchangeBundleMock.mockReturnValue(fakeBundle);
    const qc = createQueryClient();
    const refreshError = new Error("network down");
    refreshReads.mockRejectedValue(refreshError);
    const onRefreshError = vi.fn();

    const { result } = renderHook(
      () =>
        usePerpsMutation<void, string>(undefined, {
          run: () => Promise.resolve("accepted"),
          refreshOnSuccess: ["account"],
          onRefreshError,
        }),
      { wrapper: wrapperFor(qc) },
    );

    await expect(result.current.mutateAsync()).resolves.toBe("accepted");
    expect(onRefreshError).toHaveBeenCalledWith(refreshError);
    await waitFor(() => expect(result.current.isError).toBe(false));
  });

  // testnet 实测的真触发点：per-coin 缓存 store 在 RN 上没有 localStorage，乐观回写即抛。
  it("成功副作用抛错同样不改写受理结果，走同一条 onRefreshError", async () => {
    useExchangeBundleMock.mockReturnValue(fakeBundle);
    const sideEffect = new Error("Cannot read property 'setItem' of undefined");
    const onRefreshError = vi.fn();

    const { result } = renderHook(
      () =>
        usePerpsMutation<void, string>(undefined, {
          run: () => Promise.resolve("accepted"),
          onSuccess: () => {
            throw sideEffect;
          },
          onRefreshError,
        }),
      { wrapper: wrapperFor(createQueryClient()) },
    );

    await expect(result.current.mutateAsync()).resolves.toBe("accepted");
    expect(onRefreshError).toHaveBeenCalledWith(sideEffect);
  });

  it("不传 onRefreshError 时刷新失败被静默吞掉，不产生 unhandled rejection", async () => {
    useExchangeBundleMock.mockReturnValue(fakeBundle);
    const qc = createQueryClient();
    refreshReads.mockRejectedValue(new Error("boom"));

    const { result } = renderHook(
      () =>
        usePerpsMutation<void>(undefined, {
          run: () => Promise.resolve(),
          refreshOnSuccess: ["account"],
        }),
      { wrapper: wrapperFor(qc) },
    );

    await expect(result.current.mutateAsync()).resolves.toBeUndefined();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it("onSuccess 带 data+vars、onError 带 err", async () => {
    useExchangeBundleMock.mockReturnValue(fakeBundle);

    const onSuccess = vi.fn();
    const { result: okResult } = renderHook(
      () =>
        usePerpsMutation<{ id: number }, string>(undefined, {
          run: () => Promise.resolve("R"),
          onSuccess,
        }),
      { wrapper: wrapperFor(createQueryClient()) },
    );
    await okResult.current.mutateAsync({ id: 7 });
    expect(onSuccess).toHaveBeenCalledWith("R", { id: 7 });

    const onError = vi.fn();
    const { result: failResult } = renderHook(
      () =>
        usePerpsMutation<void>(undefined, {
          run: () => Promise.reject(new Error("E")),
          onError,
        }),
      { wrapper: wrapperFor(createQueryClient()) },
    );
    await expect(failResult.current.mutateAsync()).rejects.toThrow("E");
    await waitFor(() =>
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: "E" })),
    );
  });
});
