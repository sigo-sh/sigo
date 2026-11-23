import { describe, expect, it, vi } from "vitest";

import { BotMetrics, EgressColo, type MetricsSink } from "./metrics";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function recorder() {
  const points: Parameters<MetricsSink["writeDataPoint"]>[0][] = [];
  const sink: MetricsSink = { writeDataPoint: (point) => points.push(point) };
  return {
    points,
    metrics: new BotMetrics(
      sink,
      () => USER,
      () => "HKG",
    ),
  };
}

describe("BotMetrics（AE 七类数据点，字段定稿）", () => {
  it("index 恒为 user_id；blob1 是事件名；各类按定稿顺序写 blobs / doubles", () => {
    const { points, metrics } = recorder();
    metrics.runFinished({
      source: "routine",
      status: "failed",
      failureReason: "invalid_key",
      provider: "deepseek",
      modelSlot: "check",
      inputTokens: 1200,
      outputTokens: 50,
      cachedTokens: 1000,
      maxCallInputTokens: 700,
      toolCalls: 3,
      searches: 1,
      durationMs: 4200,
    });
    metrics.check({
      outcome: "hit",
      intervalMin: 5,
      latencyMs: 1500,
      hits: 1,
      failed: 0,
      hlWeight: 24,
    });
    metrics.check({
      outcome: "miss",
      intervalMin: 5,
      latencyMs: 300_001,
      hits: 0,
      failed: 0,
      hlWeight: 4,
    });
    metrics.hlRequest({ endpoint: "clearinghouseState", weight: 2, status: 429 });
    metrics.searchCall({ provider: "exa", tool: "web_search", ok: false });
    metrics.pushIntent({ kind: "routine_hit", outcome: "cooldown" });
    metrics.pushIntent({ kind: "credential_invalid", outcome: "pushed" });
    metrics.hostedSpend({ purpose: "routine", costUsd: "0.0000105" });
    metrics.hostedSpend({ purpose: "compaction", costUsd: "0.0045" });
    metrics.computerSpend({ costUsd: "0.074" });
    metrics.compaction({
      status: "ok",
      reason: null,
      call: {
        modelAccess: "byok",
        provider: "deepseek",
        modelId: "deepseek-flash",
        inputTokens: 12_000,
        outputTokens: 900,
        cachedTokens: 0,
        costEstimateUsd: "0.00468",
      },
      durationMs: 3100,
    });
    metrics.compaction({
      status: "rejected",
      reason: "allowance_exhausted",
      call: null,
      durationMs: 2,
    });

    expect(points.map((point) => point.indexes)).toEqual(Array.from({ length: 12 }, () => [USER]));
    expect(points.map((point) => [point.blobs, point.doubles])).toEqual([
      [
        ["run_finished", "routine", "failed", "invalid_key", "deepseek", "check"],
        // double7 = 单次调用最大输入（SIGLA-2006），接在原有六个之后，存量查询的下标不变
        [1200, 50, 1000, 3, 1, 4200, 700],
      ],
      // 延迟 ≤ 1 个间隔算按时（double6 = 1）。
      [
        ["check", "hit", "HKG"],
        [1500, 5, 1, 0, 24, 1],
      ],
      [
        ["check", "miss", "HKG"],
        [300_001, 5, 0, 0, 4, 0],
      ],
      [
        ["hl_request", "clearinghouseState", "HKG"],
        [2, 429, 1],
      ],
      [["search_call", "exa", "web_search"], [0]],
      // 冷却 / 配额拦下 = blocked。
      [["push_intent", "routine_hit", "cooldown"], [1]],
      [["push_intent", "credential_invalid", "pushed"], [0]],
      // 托管扣账：micro-USD 整数，向上取整（平台软闸的原料）。
      [["hosted_spend", "routine"], [11]],
      [["hosted_spend", "compaction"], [4500]],
      // 云电脑运行秒结算：同样 micro-USD 整数（云电脑软闸的原料，SIGLA-2202）。
      [["computer_spend"], [74000]],
      // 压缩不算 Run（ADR-0242 §8）：花费 micro-USD 整数（BYOK 也记，对账用）；没发请求的 token / 花费记 0
      [
        ["compaction", "ok", "", "byok", "deepseek"],
        [12_000, 900, 0, 4680, 3100],
      ],
      [
        ["compaction", "rejected", "allowance_exhausted", "", ""],
        [0, 0, 0, 0, 2],
      ],
    ]);
  });

  it("成功 Run 的 failure_reason 写空串；写入抛错被吞掉（指标不打挂业务）", () => {
    const { points, metrics } = recorder();
    metrics.runFinished({
      source: "user",
      status: "succeeded",
      failureReason: null,
      provider: "openrouter",
      modelSlot: "chat",
      inputTokens: 1,
      outputTokens: 1,
      cachedTokens: 0,
      maxCallInputTokens: 1,
      toolCalls: 0,
      searches: 0,
      durationMs: 1,
    });
    expect(points[0]?.blobs[3]).toBe("");
    const broken = new BotMetrics(
      {
        writeDataPoint: () => {
          throw new Error("ae down");
        },
      },
      () => USER,
      () => "HKG",
    );
    expect(() =>
      broken.searchCall({ provider: "tavily", tool: "fetch_url", ok: true }),
    ).not.toThrow();
  });
});

describe("BotMetrics 桌面节点遥测（SIGLA-2260，ADR-0271 §6）", () => {
  it("一条信号一个数据点：事件名 / 类别 / 码 / reason / 能力 / 错误码 / 确认结果与端 / 计数；零内容", () => {
    const { points, metrics } = recorder();
    metrics.desktopTelemetry([
      {
        category: "incident",
        code: "canary_breach",
        reason: "probe_readable",
        capability: "files",
        errorCode: "",
        confirmation: "",
        count: 1,
      },
      {
        category: "count",
        code: "confirmation",
        reason: "",
        capability: "",
        errorCode: "",
        confirmation: "denied:phone",
        count: 4,
      },
    ]);
    expect(points).toEqual([
      {
        indexes: [USER],
        blobs: [
          "desktop_telemetry",
          "incident",
          "canary_breach",
          "probe_readable",
          "files",
          "",
          "",
        ],
        doubles: [1],
      },
      {
        indexes: [USER],
        blobs: ["desktop_telemetry", "count", "confirmation", "", "", "", "denied:phone"],
        doubles: [4],
      },
    ]);
  });
});

describe("BotMetrics 宣布却没动手（SIGLA-1902）", () => {
  it("一次命中一条：事件名 / 来源 / 服务商 / 槽位，计数恒 1；不带回复内容", () => {
    const { points, metrics } = recorder();
    metrics.announcementWithoutAction({
      source: "routine",
      provider: "deepseek",
      modelSlot: "check",
    });
    expect(points).toEqual([
      {
        indexes: [USER],
        blobs: ["announcement_without_action", "routine", "deepseek", "check"],
        doubles: [1],
      },
    ]);
  });
});

describe("EgressColo", () => {
  it("从 cdn-cgi/trace 解析出 colo、只探一次；探之前记 unknown", async () => {
    const fetcher = vi.fn(async () => new Response("fl=1\nip=2a06::103\ncolo=SEA\nloc=US\n"));
    const colo = new EgressColo(fetcher as unknown as typeof fetch);
    expect(colo.current()).toBe("unknown");
    await colo.probe();
    expect(colo.current()).toBe("SEA");
    await colo.probe();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith("https://1.1.1.1/cdn-cgi/trace");
  });

  it("fetch 同步抛错（如 workerd 的 Illegal invocation）也不外抛：probe 照常 resolve", async () => {
    const colo = new EgressColo((() => {
      throw new TypeError("Illegal invocation");
    }) as unknown as typeof fetch);
    await expect(colo.probe()).resolves.toBeUndefined();
    expect(colo.current()).toBe("unknown");
  });

  it("探测失败：保持 unknown，10 分钟内不重试", async () => {
    const fetcher = vi.fn(async () => new Response("nope", { status: 599 }));
    const colo = new EgressColo(fetcher as unknown as typeof fetch);
    await colo.probe();
    await colo.probe();
    expect(colo.current()).toBe("unknown");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
