import { afterEach, describe, expect, it, vi } from "vitest";

import {
  EXAMPLE_DEPLOYMENT,
  EXAMPLE_DEPLOYMENT_PERFORMANCE,
  EXAMPLE_DEPLOYMENT_VIEW,
  EXAMPLE_SEQUENCED_DEPLOYMENT_EVENT,
} from "../../contract/deploymentExamples";
import {
  EXAMPLE_BACKTEST_RECORD,
  EXAMPLE_STRATEGY_LIST,
  EXAMPLE_STRATEGY_VERSION,
} from "../../contract/examples";
import { createStrategyApi } from "./strategyApi";
import {
  MALFORMED_RESPONSE,
  NETWORK_ERROR,
  SESSION_INVALID,
  StrategyApiError,
} from "./strategyApiError";

// strategy Worker HTTP 客户端（SIGLA-1978）：请求形状（方法 / 路径 / Bearer / 请求体 / 查询串）、信封校验、错误体映射。
// fetch 换成替身，不打网。

const ORIGIN = "https://strategy.test";
const TOKEN = "token-1";

interface Sent {
  readonly method: string;
  readonly url: URL;
  readonly authorization: string | null;
  readonly body: unknown;
}

function respondWith(status: number, body: unknown, headers: Record<string, string> = {}) {
  const sent: Sent[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Request) => {
      const text = await input.text();
      sent.push({
        method: input.method,
        url: new URL(input.url),
        authorization: input.headers.get("authorization"),
        body: text === "" ? undefined : (JSON.parse(text) as unknown),
      });
      return new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json", ...headers },
      });
    }),
  );
  return sent;
}

async function failure(promise: Promise<unknown>): Promise<StrategyApiError> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  if (!(error instanceof StrategyApiError))
    throw new Error(`expected StrategyApiError, got ${String(error)}`);
  return error;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("请求形状", () => {
  it("部署详情读出策略名和版本号，也接受旧服务端的响应", async () => {
    const api = createStrategyApi(ORIGIN, TOKEN);
    respondWith(200, EXAMPLE_DEPLOYMENT_VIEW);
    await expect(api.getDeployment("d1")).resolves.toMatchObject({
      scriptName: "Trend",
      versionNumber: 1,
    });
    const { scriptName: _name, versionNumber: _number, ...legacy } = EXAMPLE_DEPLOYMENT_VIEW;
    respondWith(200, legacy);
    await expect(api.getDeployment("d1")).resolves.toEqual(legacy);
  });

  it("改名只发送 name，返回脚本", async () => {
    const script = { id: "s1", name: "After", description: "", createdAt: 1 };
    const sent = respondWith(200, { script });
    await expect(createStrategyApi(ORIGIN, TOKEN).renameStrategy("s1", "After")).resolves.toEqual(
      script,
    );
    expect(sent).toEqual([
      {
        method: "PATCH",
        url: new URL(`${ORIGIN}/v1/scripts/s1`),
        authorization: `Bearer ${TOKEN}`,
        body: { name: "After" },
      },
    ]);
  });

  it("删除不发送请求体，接受 204 空响应", async () => {
    const sent = respondWith(204, undefined);
    await expect(createStrategyApi(ORIGIN, TOKEN).deleteStrategy("s1")).resolves.toBeUndefined();
    expect(sent).toEqual([
      {
        method: "DELETE",
        url: new URL(`${ORIGIN}/v1/scripts/s1`),
        authorization: `Bearer ${TOKEN}`,
        body: undefined,
      },
    ]);
  });

  it("带 Bearer；写操作带 JSON 请求体；id 进路径", async () => {
    const sent = respondWith(201, { version: EXAMPLE_STRATEGY_VERSION });
    const api = createStrategyApi(ORIGIN, TOKEN);
    await expect(api.saveVersion("s1", { templateId: "rsi-reversion" })).resolves.toEqual(
      EXAMPLE_STRATEGY_VERSION,
    );
    expect(sent).toEqual([
      {
        method: "POST",
        url: new URL(`${ORIGIN}/v1/scripts/s1/versions`),
        authorization: `Bearer ${TOKEN}`,
        body: { templateId: "rsi-reversion" },
      },
    ]);
  });

  it("实盘停止带仓位怎么处理、恢复带按实际仓位继续；不给就是空对象", async () => {
    const sent = respondWith(200, { deployment: EXAMPLE_DEPLOYMENT });
    const api = createStrategyApi(ORIGIN, TOKEN);
    await api.stopDeployment("d1", "keep");
    await api.resumeDeployment("d1", "actual");
    await api.stopDeployment("d1");
    await api.resumeDeployment("d1");
    expect(sent.map(({ url, body }) => [url.pathname, body])).toEqual([
      ["/v1/deployments/d1/stop", { position: "keep" }],
      ["/v1/deployments/d1/resume", { drift: "actual" }],
      ["/v1/deployments/d1/stop", {}],
      ["/v1/deployments/d1/resume", {}],
    ]);
  });

  it("列表的翻页与筛选进查询串；`kind` 逗号分隔多选", async () => {
    const sent = respondWith(200, {
      events: [EXAMPLE_SEQUENCED_DEPLOYMENT_EVENT],
      nextBefore: "3",
    });
    const api = createStrategyApi(ORIGIN, TOKEN);
    const page = await api.listDeploymentEvents("d1", {
      limit: 1,
      before: "4",
      kind: ["fill", "trade"],
    });
    expect(page).toEqual({ items: [EXAMPLE_SEQUENCED_DEPLOYMENT_EVENT], nextBefore: "3" });
    const url = sent[0]?.url;
    expect(url?.pathname).toBe("/v1/deployments/d1/events");
    expect(url?.searchParams.get("limit")).toBe("1");
    expect(url?.searchParams.get("before")).toBe("4");
    expect(url?.searchParams.get("kind")).toBe("fill,trade");
  });

  it("不给的筛选不进查询串", async () => {
    const sent = respondWith(200, { deployments: [], nextBefore: null });
    await createStrategyApi(ORIGIN, TOKEN).listDeployments({});
    expect(sent[0]?.url.search).toBe("");
  });

  it("回测：`{ backtest, reused }` 原样交回", async () => {
    respondWith(200, { backtest: EXAMPLE_BACKTEST_RECORD, reused: true });
    await expect(
      createStrategyApi(ORIGIN, TOKEN).runBacktest({
        versionId: "v1",
        runConfigId: "r1",
        lookback: { amount: 3, unit: "months" },
      }),
    ).resolves.toEqual({ backtest: EXAMPLE_BACKTEST_RECORD, reused: true });
  });
});

describe("React Native 下的查询串", () => {
  // RN 自带的 URLSearchParams 是精简版：用另一个实例构造时退化成 `Object.entries`，拿到的是内部字段而不是参数。ky 会把传进去
  // 的实例再包一层 `new URLSearchParams(…)`，在 App 里查询串就整个丢了（可回测区间 400 → 回测弹窗恒显示「没有历史」）。
  class RnUrlSearchParams {
    readonly _searchParams = new Map<string, string[]>();
    constructor(init?: Record<string, string> | string) {
      if (typeof init === "string") {
        for (const pair of init.replace(/^\?/, "").split("&")) {
          if (pair === "") continue;
          const [key = "", value = ""] = pair.split("=").map((part) => decodeURIComponent(part));
          this.append(key, value);
        }
      } else if (typeof init === "object") {
        for (const [key, value] of Object.entries(init)) this.append(key, String(value));
      }
    }
    get size() {
      return this._searchParams.size;
    }
    append(key: string, value: string) {
      this._searchParams.set(key, [...(this._searchParams.get(key) ?? []), value]);
    }
    set(key: string, value: string) {
      this._searchParams.set(key, [value]);
    }
    toString() {
      return [...this._searchParams.entries()]
        .flatMap(([key, values]) =>
          values.map((value) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`),
        )
        .join("&");
    }
  }

  it("查询参数原样进 URL（可回测区间、事件按种类筛）", async () => {
    const range = { coin: "BTC", interval: "4h", from: 1, to: 2, funding: null };
    const sent = respondWith(200, { range, events: [], nextBefore: null });
    vi.stubGlobal("URLSearchParams", RnUrlSearchParams);
    const api = createStrategyApi(ORIGIN, TOKEN);
    await api.getBacktestableRange("BTC", "4h");
    await api.listDeploymentEvents("d1", { kind: ["fill", "trade"] });
    expect(sent.map(({ url }) => url.search)).toEqual([
      "?coin=BTC&interval=4h",
      "?kind=fill%2Ctrade",
    ]);
  });
});

describe("错误映射", () => {
  it("策略有活跃部署时保留 409 错误码", async () => {
    respondWith(409, { error: "STRATEGY_HAS_ACTIVE_DEPLOYMENTS" });
    const error = await failure(createStrategyApi(ORIGIN, TOKEN).deleteStrategy("s1"));
    expect(error).toMatchObject({ code: "STRATEGY_HAS_ACTIVE_DEPLOYMENTS", status: 409 });
  });

  it("429：错误码、说明、Retry-After", async () => {
    respondWith(
      429,
      { error: "BACKTEST_QUOTA_EXCEEDED", detail: "at most 100 new backtests per UTC day" },
      { "Retry-After": "3600" },
    );
    const error = await failure(
      createStrategyApi(ORIGIN, TOKEN).runBacktest({
        versionId: "v1",
        runConfigId: "r1",
        from: 0,
        to: 1,
      }),
    );
    expect(error).toMatchObject({
      code: "BACKTEST_QUOTA_EXCEEDED",
      status: 429,
      detail: "at most 100 new backtests per UTC day",
      retryAfterSeconds: 3600,
    });
  });

  it("503 ACCOUNT_READ_BUSY 带 Retry-After；归档落后时 archiveStale（SIG-220 / SIG-221）", async () => {
    const api = createStrategyApi(ORIGIN, TOKEN);
    respondWith(
      503,
      { error: "ACCOUNT_READ_BUSY", retryAfter: 30, detail: "rate limited" },
      { "Retry-After": "30" },
    );
    expect(
      await failure(api.startLiveDeployment({ mode: "live", fromDeploymentId: "d1" })),
    ).toMatchObject({
      code: "ACCOUNT_READ_BUSY",
      status: 503,
      retryAfterSeconds: 30,
      archiveStale: false,
    });
    // 模拟启动：顶层带
    respondWith(422, { error: "NO_MARKET_DATA", detail: "behind", archiveStale: true });
    expect(
      await failure(api.startDeployment({ versionId: "v1", runConfigId: "r1" })),
    ).toMatchObject({ code: "NO_MARKET_DATA", archiveStale: true });
    // 开实盘：在拒绝原因里带
    respondWith(422, {
      error: "no_market_data",
      reasons: [{ code: "no_market_data", message: "behind", archiveStale: true }],
      warnings: [],
    });
    expect(
      await failure(api.startLiveDeployment({ mode: "live", fromDeploymentId: "d1" })),
    ).toMatchObject({ code: "no_market_data", archiveStale: true });
    // 真没行情：不带
    respondWith(422, { error: "NO_MARKET_DATA", detail: "no candles" });
    expect(
      await failure(api.startDeployment({ versionId: "v1", runConfigId: "r1" })),
    ).toMatchObject({ code: "NO_MARKET_DATA", archiveStale: false });
  });

  it("422 INVALID_SCRIPT 带全部问题；422 SCRIPT_FAILED 带出错位置", async () => {
    const issues = [{ line: 2, column: 5, message: "fetch is not allowed" }];
    respondWith(422, { error: "INVALID_SCRIPT", detail: "line 2, column 5: …", issues });
    expect(
      await failure(createStrategyApi(ORIGIN, TOKEN).saveVersion("s1", { source: "fetch()" })),
    ).toMatchObject({ code: "INVALID_SCRIPT", issues });

    const scriptFailure = {
      code: "runtime_error",
      message: "boom",
      barTime: 1,
      location: { line: 4, column: 5 },
    };
    respondWith(422, { error: "SCRIPT_FAILED", failure: scriptFailure });
    expect(await failure(createStrategyApi(ORIGIN, TOKEN).resumeDeployment("d1"))).toMatchObject({
      code: "SCRIPT_FAILED",
      failure: scriptFailure,
    });
  });

  it("401 一律当会话无效（不管错误体）", async () => {
    respondWith(401, undefined);
    expect(await failure(createStrategyApi(ORIGIN, TOKEN).getQuota())).toMatchObject({
      code: SESSION_INVALID,
      status: 401,
    });
  });

  it("运行表现（SIGLA-2186）：策略列表连同顶部汇总交回；部署的表现取 `performance`", async () => {
    respondWith(200, EXAMPLE_STRATEGY_LIST);
    await expect(createStrategyApi(ORIGIN, TOKEN).listStrategies()).resolves.toEqual(
      EXAMPLE_STRATEGY_LIST,
    );
    respondWith(200, { scripts: [] });
    expect(await failure(createStrategyApi(ORIGIN, TOKEN).listStrategies())).toMatchObject({
      code: MALFORMED_RESPONSE,
    });
    const sent = respondWith(200, { performance: EXAMPLE_DEPLOYMENT_PERFORMANCE });
    await expect(createStrategyApi(ORIGIN, TOKEN).getDeploymentPerformance("d1")).resolves.toEqual(
      EXAMPLE_DEPLOYMENT_PERFORMANCE,
    );
    expect(sent[0]?.url).toEqual(new URL(`${ORIGIN}/v1/deployments/d1/performance`));
  });

  it("没拿到响应 → NETWORK_ERROR；约定的键缺了 → MALFORMED_RESPONSE", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("offline"))),
    );
    expect(await failure(createStrategyApi(ORIGIN, TOKEN).listStrategies())).toMatchObject({
      code: NETWORK_ERROR,
      status: null,
    });

    respondWith(200, { items: [] });
    expect(await failure(createStrategyApi(ORIGIN, TOKEN).listStrategies())).toMatchObject({
      code: MALFORMED_RESPONSE,
    });
    respondWith(200, { backtests: [], nextBefore: 3 });
    expect(await failure(createStrategyApi(ORIGIN, TOKEN).listBacktests("s1", {}))).toMatchObject({
      code: MALFORMED_RESPONSE,
    });
  });

  it("非 401 的错误体不认识 → MALFORMED_RESPONSE，带状态", async () => {
    respondWith(502, "bad gateway");
    expect(await failure(createStrategyApi(ORIGIN, TOKEN).getBacktest("b1"))).toMatchObject({
      code: MALFORMED_RESPONSE,
      status: 502,
    });
  });
});
