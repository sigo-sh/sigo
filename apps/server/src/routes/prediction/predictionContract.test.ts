// @vitest-environment node
/**
 * 契约样例驱动（ADR-0319 §1）：`@sigla/prediction/contract` 里每个描述符的每份样例请求都真的打一遍路由，
 * 断言通过入参校验、走到 handler、响应合自己的 response schema。上游（Gamma / 官网 BFF）用空数据替身，
 * 所以这里盯的是「契约 ↔ 路由」对得上，不是各端点的业务语义（那在各自的测试里）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  cryptoSurfaceCountsEndpoint,
  cryptoSurfaceEventsEndpoint,
  cryptoWindowEndpoint,
  predictionCommentsEndpoint,
  predictionSearchEndpoint,
  surfaceCountsEndpoint,
  surfaceEventsEndpoint,
  trendingSurfaceEndpoint,
  updownWindowsEndpoint,
  weatherSurfaceEventsEndpoint,
} from "@sigla/prediction/contract";

import { createServerApp } from "../../app";
import { emptyGammaResponse } from "./gammaStub";

const NOW = 1_763_539_200_000;

const upstream = vi.hoisted(() => ({
  fetchCryptoWindow: vi.fn(),
  fetchSeriesWindows: vi.fn(),
}));
vi.mock("@sigla/prediction/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sigla/prediction/server")>();
  return { ...actual, ...upstream };
});

const endpoints = [
  cryptoSurfaceEventsEndpoint,
  cryptoSurfaceCountsEndpoint,
  cryptoWindowEndpoint,
  updownWindowsEndpoint,
  weatherSurfaceEventsEndpoint,
  trendingSurfaceEndpoint,
  predictionSearchEndpoint,
  predictionCommentsEndpoint,
  surfaceEventsEndpoint,
  surfaceCountsEndpoint,
] as const;

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(emptyGammaResponse));
  upstream.fetchCryptoWindow.mockResolvedValue({
    openPrice: 1,
    closePrice: null,
    completed: false,
    incomplete: true,
  });
  upstream.fetchSeriesWindows.mockResolvedValue({ windows: [] });
});
afterEach(() => vi.unstubAllGlobals());

let ipSeq = 0;
function send(path: string): Promise<Response> {
  ipSeq += 1;
  return Promise.resolve(
    createServerApp({ now: () => NOW }).request(
      new Request(`https://api.sigla.pro${path}`, {
        headers: { "CF-Connecting-IP": `10.1.0.${ipSeq}` },
      }),
      undefined,
      {},
    ),
  );
}

describe("prediction 契约样例驱动路由", () => {
  for (const endpoint of endpoints) {
    for (const example of endpoint.examples) {
      it(`${endpoint.path} · ${example.name}`, async () => {
        const request = example.request as Record<string, unknown>;
        const path = endpoint.path.replace(/:(\w+)/g, (_, name: string) => String(request[name]));
        const query = new URLSearchParams(
          Object.entries(request)
            .filter(([name]) => !endpoint.pathParams.includes(name))
            .map(([name, value]) => [name, String(value)]),
        ).toString();

        const response = await send(query === "" ? path : `${path}?${query}`);

        expect(response.status).toBe(endpoint.status);
        expect(endpoint.response.safeParse(await response.json()).success).toBe(true);
      });
    }
  }
});
