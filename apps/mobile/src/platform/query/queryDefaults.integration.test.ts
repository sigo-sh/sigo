// 接线测（ADR-0051 集成层）：真 `QueryClient`（吃真的 `mobileQueryDefaults`）+ 真 `QueryObserver`，
// 只把 `queryFn` 换成会按指定 HTTP 语义失败的替身——验的是「重试分档」这条档位真的接上了，
// 而不是 `retryQuery` 这个纯函数自己对。
//
// ⚠️ 必须开 fake timers：本档的退避是 1s / 2s / 4s，429 那档更是 10s 起——真等一遍要半分钟。
import { onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mobileQueryDefaults } from "./queryDefaults";

/** 造一条带真实 `Response` 形状的失败——`httpStatusOf` 走的正是这条结构路径。 */
function httpError(status: number): Error {
  return Object.assign(new Error(`HTTP ${String(status)}`), { response: { status } });
}

const mountedClients: QueryClient[] = [];

function createClient() {
  const queryClient = new QueryClient({ defaultOptions: mobileQueryDefaults });
  // `mount()` 不能省：重试与 online 恢复都挂在 client 的订阅上（生产里由 `QueryClientProvider` 代劳）。
  queryClient.mount();
  mountedClients.push(queryClient);
  return queryClient;
}

/**
 * 起一个真 observer 并订阅（不订阅就不取数），返回退订函数。
 * 每条用例各自 `createClient()` ⇒ cache 互不相干，key 用同一个常量即可。
 */
function observe(queryClient: QueryClient, queryFn: () => Promise<unknown>) {
  const observer = new QueryObserver(queryClient, { queryKey: ["sigla-714"], queryFn });
  return observer.subscribe(() => undefined);
}

beforeEach(() => {
  vi.useFakeTimers();
  // `onlineManager` 是进程级单例：这一组用例验的是「在线时的重试分档」，先钉死在线。
  onlineManager.setOnline(true);
});

afterEach(() => {
  mountedClients.splice(0).forEach((queryClient) => {
    queryClient.unmount();
    queryClient.clear();
  });
  vi.useRealTimers();
  onlineManager.setEventListener(() => () => undefined);
  onlineManager.setOnline(true);
});

describe("mobileQueryDefaults 的重试分档（按 HTTP 语义，不是统一数字）", () => {
  it("4xx（非 429）不重试：只打一次就认错", async () => {
    const queryClient = createClient();
    const queryFn = vi.fn().mockRejectedValue(httpError(400));

    const unsubscribe = observe(queryClient, queryFn);
    await vi.advanceTimersByTimeAsync(60_000);
    unsubscribe();

    expect(queryFn).toHaveBeenCalledTimes(1);
  });

  it("404 同档：参数/资源错误重打三次纯属白烧 HL 配额", async () => {
    const queryClient = createClient();
    const queryFn = vi.fn().mockRejectedValue(httpError(404));

    const unsubscribe = observe(queryClient, queryFn);
    await vi.advanceTimersByTimeAsync(60_000);
    unsubscribe();

    expect(queryFn).toHaveBeenCalledTimes(1);
  });

  it("429 重试，且第一次重试不早于 10s（HL 限流后 1 req / 10s）", async () => {
    const queryClient = createClient();
    const queryFn = vi.fn().mockRejectedValue(httpError(429));

    const unsubscribe = observe(queryClient, queryFn);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(queryFn).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1_500);
    expect(queryFn).toHaveBeenCalledTimes(2);

    // 限流档只给 1 次重试：再等多久都不会有第三发。
    await vi.advanceTimersByTimeAsync(60_000);
    unsubscribe();
    expect(queryFn).toHaveBeenCalledTimes(2);
  });

  it("5xx 退避重试三轮（共四次尝试）", async () => {
    const queryClient = createClient();
    const queryFn = vi.fn().mockRejectedValue(httpError(503));

    const unsubscribe = observe(queryClient, queryFn);
    await vi.advanceTimersByTimeAsync(60_000);
    unsubscribe();

    expect(queryFn).toHaveBeenCalledTimes(4);
  });

  it("拿不到响应的传输层错误（切基站 / 断流）同 5xx 档", async () => {
    const queryClient = createClient();
    const queryFn = vi.fn().mockRejectedValue(new Error("Network request failed"));

    const unsubscribe = observe(queryClient, queryFn);
    await vi.advanceTimersByTimeAsync(60_000);
    unsubscribe();

    expect(queryFn).toHaveBeenCalledTimes(4);
  });
});
