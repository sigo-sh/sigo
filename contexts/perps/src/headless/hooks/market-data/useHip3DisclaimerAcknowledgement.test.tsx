import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  HIP3_DISCLAIMER_STORAGE_KEY,
  useHip3DisclaimerAcknowledgement,
} from "./useHip3DisclaimerAcknowledgement";

afterEach(cleanup);

function makeClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
}

function wrapper(client: QueryClient) {
  return function Provider({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

function memoryStorage(values = new Map<string, string>()) {
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe("HIP-3 Deployer Disclaimer 确认偏好", () => {
  it("确认后写全局 key，重启仍已确认", async () => {
    const storage = memoryStorage();
    const first = renderHook(() => useHip3DisclaimerAcknowledgement(true, storage), {
      wrapper: wrapper(makeClient()),
    });
    await waitFor(() => expect(first.result.current.isReady).toBe(true));
    expect(first.result.current.acknowledged).toBe(false);

    await act(async () => first.result.current.acknowledge());
    await waitFor(() => expect(first.result.current.acknowledged).toBe(true));
    expect(storage.values.get(HIP3_DISCLAIMER_STORAGE_KEY)).toBe("true");
    first.unmount();

    const restarted = renderHook(() => useHip3DisclaimerAcknowledgement(true, storage), {
      wrapper: wrapper(makeClient()),
    });
    await waitFor(() => expect(restarted.result.current.acknowledged).toBe(true));
  });

  it("未启用（非 HIP-3 市场）时不读存储，视为就绪", () => {
    const storage = memoryStorage();
    const view = renderHook(() => useHip3DisclaimerAcknowledgement(false, storage), {
      wrapper: wrapper(makeClient()),
    });
    expect(view.result.current.isReady).toBe(true);
  });

  it("存储读写失败仍可确认，本会话不再弹", async () => {
    const storage = {
      getItem: () => {
        throw new Error("storage unavailable");
      },
      setItem: () => Promise.reject(new Error("storage unavailable")),
    };
    const view = renderHook(() => useHip3DisclaimerAcknowledgement(true, storage), {
      wrapper: wrapper(makeClient()),
    });
    await waitFor(() => expect(view.result.current.isReady).toBe(true));
    expect(view.result.current.acknowledged).toBe(false);
    await act(async () => view.result.current.acknowledge());
    await waitFor(() => expect(view.result.current.acknowledged).toBe(true));
  });
});
