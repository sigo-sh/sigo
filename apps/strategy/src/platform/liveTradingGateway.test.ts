import { describe, expect, it, vi } from "vitest";

import {
  liveCloidOf,
  liveWriteKeyOf,
  type LiveReadiness,
  type LiveWriteOutcome,
  type LiveWriteRequest,
} from "@sigla/strategy/server";
import type { TradeExecutionPort, TradeWriteOutcome } from "@sigla/trade-execution/server";

import { createExecutionLiveTradingGateway } from "./liveTradingGateway";

// 实盘写端口的真适配器（SIGLA-2041，SIG-90 改连执行环境）：经 service binding 调 apps/execution 的 `TradeExecutionRpc`。执行环境按幂等键
// 认重发，所以 RPC 断了可以原样重发一次；还是断着就按结果不明回（cloid 自己算得出来），部署暂停后查清——不当成没发出去。

const OWNER = "00000000-0000-4000-8000-0000000000aa";
const REQUEST: LiveWriteRequest = {
  deploymentId: "00000000-0000-4000-8000-000000000001",
  key: { barOpenTime: 1_700_000_000_000, seq: 2 },
  override: { coin: "ETH", leverage: 3, maxOrderNotionalUsd: "3000" },
  action: {
    kind: "order",
    coin: "ETH",
    side: "buy",
    size: "0.5",
    type: "ioc",
    limitPx: null,
    reduceOnly: false,
  },
};
const READINESS: LiveReadiness = {
  network: "testnet",
  masterAddress: `0x${"a".repeat(40)}`,
  delegation: { status: "active", validUntil: null },
  policy: {
    mode: "auto",
    killSwitch: false,
    maxOrderNotionalUsd: "100",
    maxDailyNotionalUsd: "1000",
    maxLeverage: null,
    dailyActionBudget: 100,
    perMinuteActionLimit: 10,
  },
};

/** 执行环境 RPC 替身：写意图按脚本依次答（`Error` = 这次调用断了）。 */
function execution(answers: (LiveWriteOutcome | Error)[]) {
  const requests: { owner: string; request: unknown }[] = [];
  const reports: unknown[] = [];
  const retired: unknown[] = [];
  const grants: unknown[] = [];
  const binding = {
    readiness: (owner: string, query: { report?: unknown }) => {
      reports.push(query.report);
      return owner === OWNER ? Promise.resolve(READINESS) : Promise.reject(new Error("owner"));
    },
    request: (owner: string, request: unknown): Promise<TradeWriteOutcome> => {
      requests.push({ owner, request });
      const next = answers.shift();
      return next === undefined || next instanceof Error
        ? Promise.reject(next ?? new Error("no answer"))
        : Promise.resolve({ status: "strategy", outcome: next });
    },
    retireDeployment: (owner: string, ref: unknown, reason: unknown) => {
      retired.push({ owner, ref, reason });
      return Promise.resolve({ retired: true });
    },
    grantLiveDeployment: (owner: string, request: unknown) => {
      grants.push({ owner, request });
      return Promise.resolve({ grantId: "g-1" });
    },
  } as unknown as TradeExecutionPort;
  return { binding, requests, reports, retired, grants };
}

describe("createExecutionLiveTradingGateway", () => {
  it("readiness 原样转；submit 以 strategy_deployment 来源转给执行环境（幂等键由 key 派生）", async () => {
    const filled: LiveWriteOutcome = { status: "resting", cloid: "0xc", oid: 7 };
    const { binding, requests, reports } = execution([filled]);
    const gateway = createExecutionLiveTradingGateway(binding);

    expect(await gateway.readiness(OWNER, { liveDeployments: 2 })).toEqual(READINESS);
    expect(reports).toEqual([{ liveDeployments: 2 }]);
    expect(await gateway.submit(OWNER, REQUEST)).toEqual(filled);
    expect(requests).toEqual([
      {
        owner: OWNER,
        request: {
          venue: "hl",
          request: REQUEST,
          origin: {
            type: "strategy_deployment",
            deploymentId: REQUEST.deploymentId,
            writeKey: liveWriteKeyOf(REQUEST.key),
          },
        },
      },
    ]);
  });

  it("RPC 断了一次：同一个键重发一次（执行环境按键幂等，不会重复下单）", async () => {
    const filled: LiveWriteOutcome = { status: "resting", cloid: "0xc", oid: 7 };
    const { binding, requests } = execution([new Error("network"), filled]);

    expect(await createExecutionLiveTradingGateway(binding).submit(OWNER, REQUEST)).toEqual(filled);
    expect(requests).toHaveLength(2);
  });

  it("重发也断了：结果不明，带自己算出的 cloid；每次断都记日志（只有事件名与错误类名，不带请求）", async () => {
    const { binding } = execution([new Error("network"), new Error("network")]);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(await createExecutionLiveTradingGateway(binding).submit(OWNER, REQUEST)).toEqual({
      status: "unknown",
      cloid: await liveCloidOf(REQUEST.deploymentId, liveWriteKeyOf(REQUEST.key)),
    });
    expect(logged.mock.calls.map(([line]) => JSON.parse(String(line)))).toEqual([
      { event: "execution_write_rpc_failed", attempt: 1, error: "Error" },
      { event: "execution_write_rpc_failed", attempt: 2, error: "Error" },
    ]);
    logged.mockRestore();
  });

  it("名册：停止按部署退役（stopped）、启动没成按授权退役（start_failed）；会话直开向执行环境要授权", async () => {
    const { binding, retired, grants } = execution([]);
    const gateway = createExecutionLiveTradingGateway(binding);

    await gateway.retireDeployment(OWNER, REQUEST.deploymentId);
    await gateway.retireDeployment(OWNER, REQUEST.deploymentId, "g-1");
    expect(retired).toEqual([
      { owner: OWNER, ref: { deploymentId: REQUEST.deploymentId }, reason: "stopped" },
      {
        owner: OWNER,
        ref: { deploymentId: REQUEST.deploymentId, grantId: "g-1" },
        reason: "start_failed",
      },
    ]);
    expect(await gateway.grantLiveStart(OWNER, { coin: "ETH", scriptVersion: "v1" })).toEqual({
      grantId: "g-1",
    });
    expect(grants).toEqual([
      { owner: OWNER, request: { venue: "hl", coin: "ETH", scriptVersion: "v1" } },
    ]);
  });
});
