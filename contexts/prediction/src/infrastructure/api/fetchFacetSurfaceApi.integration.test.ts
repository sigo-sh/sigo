/**
 * fetchFacetSurfaceApi × ApiConfig —— 盯 **baseUrl seam 真的接通了 ky**（ADR-0083 D8）。
 *
 * 不 mock ky（那样只能证明「我们传了个参数」），而是 stub `globalThis.fetch` 看**请求实际打到哪个 URL**。
 * 这条若失守，要到 ADR-0083 D9 切 `apps/server` 时才暴露，且现象是「线上全站数据空白」。
 *
 * ⚠️ **同源（未注入）那一半在这里测不了**：jsdom 不带 fetch，`Request` 是 Node undici 的，构造相对
 * URL 直接 `ERR_INVALID_URL`——而浏览器会按 document base 解析。故同源路径由真 Chromium 的 e2e
 * （`apps/web/e2e` 的 prediction specs，mock 匹配 `**\/api/**`）兜；本层只锁「注入后真的跟着走」。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiConfig } from "@sigla/shared-kernel";

import { fetchWeatherSurfaceFullSetApi } from "./fetchWeatherSurfaceApi";

const EMPTY_SURFACE = { events: [], total: 0 };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("契约客户端的 API origin（经 weather 全量端点）", () => {
  it("🔴 注入 origin → 请求真打到那个 origin（seam 不是摆设）", async () => {
    const fetchMock = vi.fn((_request: Request) =>
      Promise.resolve(
        new Response(JSON.stringify(EMPTY_SURFACE), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const api = new ApiConfig("https://api.example.test");

    await fetchWeatherSurfaceFullSetApi(api);

    const request = fetchMock.mock.calls[0]![0] as Request;
    expect(request.url).toBe("https://api.example.test/api/prediction/v1/weather/events");
  });
});
