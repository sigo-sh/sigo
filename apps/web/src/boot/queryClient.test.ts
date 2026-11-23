import { HttpRequestError } from "@nktkas/hyperliquid";
import { afterEach, describe, expect, it, vi } from "vitest";

import { queryClient } from "./queryClient";

afterEach(() => {
  queryClient.clear();
});

describe("queryClient rate-limit policy", () => {
  it("共享 transport 用尽恢复次数后的 429 不再触发 observer 重试", async () => {
    const queryFn = vi.fn(() =>
      Promise.reject(
        new HttpRequestError({
          response: new Response(null, { status: 429, statusText: "Too Many Requests" }),
        }),
      ),
    );

    await expect(
      queryClient.fetchQuery({ queryKey: ["rate-limited"], queryFn }),
    ).rejects.toMatchObject({ response: { status: 429 } });
    expect(queryFn).toHaveBeenCalledTimes(1);
  });
});
