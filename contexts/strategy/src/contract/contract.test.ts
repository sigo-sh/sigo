import { describe, expect, it } from "vitest";

import { contractProblems } from "@sigla/contract-kit";

import * as contract from "./index";

const OWNER = "7a2e4b1c-9d3f-4e5a-8b6c-1d2e3f4a5b6c";

describe("strategy 契约（ADR-0319 §1）", () => {
  it("每个描述符都有样例，且样例合自己的 schema", () => {
    expect(
      contractProblems({
        strategyRpcContract: contract.strategyRpcContract,
      }),
    ).toEqual([]);
    expect(contract.STRATEGY_API_BASE).toBe("/v1");
  });

  it("StrategyRpc 宽进：请求体每一层多带的字段都剥掉（顶层 / request / config / bot）", () => {
    const { saveStrategyVersion, runStrategyBacktest } = contract.strategyRpcContract.methods;
    expect(
      saveStrategyVersion.input.parse({
        ownerId: OWNER,
        extra: 1,
        request: { name: "n", source: "s", tag: "x", bot: { botId: "b", channel: "tg" } },
      }),
    ).toEqual({ ownerId: OWNER, request: { name: "n", source: "s", bot: { botId: "b" } } });
    expect(
      runStrategyBacktest.input.parse({
        ownerId: OWNER,
        request: {
          versionId: "v",
          config: { coin: "BTC", interval: "4h", leverage: 2, fundingModel: "hourly" },
          lookback: { amount: 1, unit: "years", anchor: "now" },
        },
      }),
    ).toEqual({
      ownerId: OWNER,
      request: {
        versionId: "v",
        config: { coin: "BTC", interval: "4h", leverage: 2 },
        lookback: { amount: 1, unit: "years" },
      },
    });
  });

  it("StrategyRpc 出参是完整宽进 schema：新字段剥掉、缺字段拒（SIG-228）", () => {
    const { getStrategy, listStrategies } = contract.strategyRpcContract.methods;
    const [item] = contract.strategyRpcContract.methods.listStrategies.examples[0]!.output;
    expect(listStrategies.output.parse([{ ...item, addedLater: 1 }])).toEqual([item]);
    expect(getStrategy.output.safeParse({ ok: true, overview: {} }).success).toBe(false);
    expect(getStrategy.output.parse({ ok: false, error: "script_not_found", x: 1 })).toEqual({
      ok: false,
      error: "script_not_found",
    });
  });

  it("每个 HTTP 端点都在 /v1 下，有样例", () => {
    const endpoints = Object.values(contract).filter(
      (value) =>
        typeof value === "object" && value !== null && "kind" in value && value.kind === "endpoint",
    );
    expect(endpoints.length).toBe(34);
    expect(
      contractProblems(Object.fromEntries(endpoints.map((e, i) => [String(i), e as never]))),
    ).toEqual([]);
  });

  it("实盘写的线上形状宽进：写请求每一层多带的字段剥掉；新结果字段剥掉不拒", () => {
    const request = {
      deploymentId: "d",
      key: { barOpenTime: 1, seq: 0 },
      override: { coin: "BTC", leverage: 3, maxOrderNotionalUsd: "1000" },
      action: { kind: "cancel", coin: "BTC", oids: [1] },
    } as const;
    expect(
      contract.liveWriteRequestWireSchema.parse({
        ...request,
        note: "x",
        key: { ...request.key, shard: 2 },
        action: { ...request.action, clientTag: "t" },
      }),
    ).toEqual(request);
    expect(
      contract.liveWriteOutcomeWireSchema.parse({
        status: "denied",
        reasons: ["x"],
        addedLater: 1,
      }),
    ).toEqual({
      status: "denied",
      reasons: ["x"],
    });
  });
});
