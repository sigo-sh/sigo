import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { useHip3BannerDismissal } from "./useHip3BannerDismissal";

afterEach(cleanup);

function makeClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
}

function wrapper(client: QueryClient) {
  return function Provider({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

describe("HIP-3 提示条关闭偏好", () => {
  it("按完整 coin 与 viewer 持久化，重启仍关闭、其它币与账户仍显示", async () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value);
      },
    };
    const first = renderHook(() => useHip3BannerDismissal("xyz:TSLA", "guest", storage), {
      wrapper: wrapper(makeClient()),
    });
    expect(first.result.current.isReady).toBe(false);
    expect(first.result.current.isDismissed).toBe(false);
    await act(async () => first.result.current.dismiss());
    await waitFor(() => expect(first.result.current.isDismissed).toBe(true));
    first.unmount();

    const restarted = renderHook(
      ({ coin, viewer }) => useHip3BannerDismissal(coin, viewer, storage),
      { initialProps: { coin: "xyz:TSLA", viewer: "guest" }, wrapper: wrapper(makeClient()) },
    );
    await waitFor(() => expect(restarted.result.current.isDismissed).toBe(true));
    restarted.rerender({ coin: "xyz:NVDA", viewer: "guest" });
    expect(restarted.result.current.isDismissed).toBe(false);
    restarted.rerender({ coin: "xyz:TSLA", viewer: "0xABC" });
    expect(restarted.result.current.isDismissed).toBe(false);
  });

  it("存储读写失败仍可关闭，本会话换币后返回仍关闭", async () => {
    const storage = {
      getItem: () => {
        throw new Error("storage unavailable");
      },
      setItem: () => Promise.reject(new Error("storage unavailable")),
    };
    const view = renderHook(({ coin }) => useHip3BannerDismissal(coin, undefined, storage), {
      initialProps: { coin: "xyz:TSLA" },
      wrapper: wrapper(makeClient()),
    });
    await act(async () => view.result.current.dismiss());
    await waitFor(() => expect(view.result.current.isDismissed).toBe(true));
    view.rerender({ coin: "xyz:NVDA" });
    expect(view.result.current.isDismissed).toBe(false);
    view.rerender({ coin: "xyz:TSLA" });
    await waitFor(() => expect(view.result.current.isDismissed).toBe(true));
  });

  it("在途慢读不能覆盖已经关闭的状态，账户地址大小写是同一 viewer", async () => {
    let finishRead: (value: string | null) => void = () => undefined;
    const pending = new Promise<string | null>((resolve) => {
      finishRead = resolve;
    });
    const storage = { getItem: () => pending, setItem: () => undefined };
    const view = renderHook(({ viewer }) => useHip3BannerDismissal("xyz:TSLA", viewer, storage), {
      initialProps: { viewer: "0xABC" },
      wrapper: wrapper(makeClient()),
    });
    expect(view.result.current.isReady).toBe(false);
    await act(async () => view.result.current.dismiss());
    await act(async () => finishRead(null));
    await waitFor(() => expect(view.result.current.isDismissed).toBe(true));
    expect(view.result.current.isReady).toBe(true);
    view.rerender({ viewer: "0xabc" });
    expect(view.result.current.isDismissed).toBe(true);
  });

  it.each([null, "false", "{broken", "1", "TRUE"])(
    "未知或损坏存储 %s 按未关闭处理",
    async (raw) => {
      const view = renderHook(
        () =>
          useHip3BannerDismissal("ez:ETH", undefined, {
            getItem: () => raw,
            setItem: () => undefined,
          }),
        { wrapper: wrapper(makeClient()) },
      );
      await act(async () => undefined);
      expect(view.result.current.isDismissed).toBe(false);
    },
  );
});
