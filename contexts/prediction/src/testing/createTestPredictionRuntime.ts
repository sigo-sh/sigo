/**
 * 测试用 Prediction runtime（ADR-0323 §5 / ADR-0341）：壳测试不再 `vi.mock("@sigla/prediction")`，
 * 而是把它绑到 `predictionRuntimeSlot`，让**真 hook** 跑在假数据上。
 *
 * 装配与生产同一个 `createPredictionRuntime`，只换掉两端：
 *   - WS：四条 transport 换成内存替身。`livePrices` 里摆了价的 token 订阅建立后（下一个微任务）推一帧
 *     `bid = ask = 价`（中价 = 该价），实时概率仍经 domain `observedProbability` 折算，所以断言前要 `await findBy*`
 *     （发布有节流）。评论 / 成交 / 标的价 transport 订阅后恒不推帧。
 *   - 链上只读：`chainReader` 默认「全未部署、余额 0、无缺授权」，可逐方法覆盖。
 *   - HTTP：`routes` 按 `"METHOD /path/:param"` 摆 Polymarket / BFF 的 REST 端点（只认 pathname，不认主机），
 *     返回值就是线上 JSON（hook 的真 mapper 照常解码）；没摆的端点回 404（查询进错误态）。
 *     测试期间 `const restore = rt.installFetch()`，`afterEach` 里调 `restore()`。
 */
import type { Address } from "@sigla/shared-kernel";

import type { PolymarketChainReader } from "../application/PolymarketChainReader";
import {
  createPredictionRuntime,
  type PredictionRuntime,
} from "../headless/runtime/predictionRuntime";
import type { CommentTransport } from "../infrastructure/realtime/CommentTransport";
import type { CryptoPriceTransport } from "../infrastructure/realtime/CryptoPriceTransport";
import type { EventTradeTransport } from "../infrastructure/realtime/EventTradeTransport";
import type { PolymarketPriceObservation } from "../infrastructure/realtime/marketFrame";
import type { PolymarketTransport } from "../infrastructure/realtime/PolymarketTransport";

export interface TestPredictionRequest {
  readonly method: string;
  readonly path: string;
  readonly params: Readonly<Record<string, string>>;
  readonly query: URLSearchParams;
}

export type TestPredictionHandler = (request: TestPredictionRequest) => unknown;
export type TestPredictionJson = object | string | number | boolean | null;

export interface TestPredictionRuntimeOptions {
  /** clobTokenId → 价格字符串（0..1）；订阅建立后推一帧。读取发生在订阅时，可在渲染前后补摆。 */
  readonly livePrices?: ReadonlyMap<string, string> | Readonly<Record<string, string>>;
  /** 逐方法覆盖链上只读。 */
  readonly chainReader?: Partial<PolymarketChainReader>;
  /** `"GET /holders"` / `"GET /status/:address"` → 线上 JSON（或返回它的函数）。 */
  readonly routes?: Readonly<Record<string, TestPredictionHandler | TestPredictionJson>>;
}

export interface TestPredictionRuntime {
  readonly runtime: PredictionRuntime;
  /** 全部已收到的请求（按到达序），断言入参用。 */
  readonly calls: readonly TestPredictionRequest[];
  /** 把 `globalThis.fetch` 指向路由表；返回还原函数。 */
  readonly installFetch: () => () => void;
}

const noopUnsubscribe = (): void => undefined;

const priceOf = (
  prices: TestPredictionRuntimeOptions["livePrices"],
  assetId: string,
): string | undefined => {
  if (prices === undefined) return undefined;
  return prices instanceof Map
    ? (prices as ReadonlyMap<string, string>).get(assetId)
    : (prices as Readonly<Record<string, string>>)[assetId];
};

function createFakeTransport(prices: TestPredictionRuntimeOptions["livePrices"]) {
  return {
    subscribe(assetId: string, handler: (observation: PolymarketPriceObservation) => void) {
      let live = true;
      queueMicrotask(() => {
        const price = priceOf(prices, assetId);
        if (live && price !== undefined) {
          handler({ assetId, bestBid: price, bestAsk: price, lastTradePrice: null });
        }
      });
      return () => {
        live = false;
      };
    },
    subscribeBook: () => noopUnsubscribe,
  } as unknown as PolymarketTransport;
}

const compile = (pattern: string) => {
  const [method = "GET", path = ""] = pattern.split(" ");
  const names: string[] = [];
  const source = path.replace(/:([A-Za-z]+)/g, (_, name: string) => {
    names.push(name);
    return "([^/]+)";
  });
  return { method, names, regex: new RegExp(`${source}$`) };
};

export function createTestPredictionRuntime(
  options: TestPredictionRuntimeOptions = {},
): TestPredictionRuntime {
  const { livePrices, routes = {} } = options;
  const calls: TestPredictionRequest[] = [];
  const compiled = Object.entries(routes).map(([pattern, handler]) => ({
    ...compile(pattern),
    handler,
  }));

  const chainReader: PolymarketChainReader = {
    areDeployed: (addresses: readonly Address[]) => Promise.resolve(addresses.map(() => false)),
    readPusdBalances: (addresses: readonly Address[]) => Promise.resolve(addresses.map(() => 0n)),
    hasMissingTradingApprovals: () => Promise.resolve(false),
    ...options.chainReader,
  };

  const runtime = createPredictionRuntime({
    transport: createFakeTransport(livePrices),
    cryptoPriceTransport: { subscribe: () => noopUnsubscribe } as unknown as CryptoPriceTransport,
    commentTransport: { subscribe: () => noopUnsubscribe } as unknown as CommentTransport,
    eventTradeTransport: { subscribe: () => noopUnsubscribe } as unknown as EventTradeTransport,
    fetchBook: () => new Promise(() => undefined),
    chainReader,
  });

  const respond = (input: RequestInfo | URL, init?: RequestInit): Response => {
    const request = input instanceof Request ? input : undefined;
    const url = new URL(request?.url ?? (input instanceof URL ? input.href : (input as string)));
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    for (const route of compiled) {
      const match = route.regex.exec(url.pathname);
      if (route.method !== method || match === null) continue;
      const params: Record<string, string> = {};
      route.names.forEach((name, i) => {
        params[name] = match[i + 1] ?? "";
      });
      const call = { method, path: url.pathname, params, query: url.searchParams };
      calls.push(call);
      const body: unknown =
        typeof route.handler === "function" ? route.handler(call) : route.handler;
      return Response.json(body);
    }
    calls.push({ method, path: url.pathname, params: {}, query: url.searchParams });
    return new Response(null, { status: 404 });
  };

  return {
    runtime,
    calls,
    installFetch: () => {
      const original = globalThis.fetch;
      globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) =>
        Promise.resolve(respond(input, init));
      return () => {
        globalThis.fetch = original;
      };
    },
  };
}
