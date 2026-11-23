// cloudflare:test 用的 apps/execution 替身：只实现 `TradeExecutionRpc` 里 strategy 用到的几个方法（实盘写端口，SIG-90；SIGLA-2041 起契约是
// `LiveTradingGateway`）。真入口由 apps/execution 的 rpc/strategyWrites.integration.test.ts 覆盖；实盘部署的用例在 DO 里换成
// `FakeLiveTradingGateway`，这里只让 binding 解析得到，答「委托不在 / 不下单」。
import { WorkerEntrypoint } from "cloudflare:workers";

/** 收到的 TraceCarrier（ADR-0317 §4，SIG-56）：测试断言 strategy → execution 的 trace 贯穿。 */
const traces = [];

export class TradeExecutionRpc extends WorkerEntrypoint {
  readiness(_owner, _query, trace) {
    traces.push({ method: "readiness", trace });
    return {
      network: "testnet",
      masterAddress: null,
      delegation: { status: "inactive", validUntil: null },
      policy: {
        mode: "per_trade",
        killSwitch: false,
        maxOrderNotionalUsd: "100",
        maxDailyNotionalUsd: "1000",
        maxLeverage: null,
        dailyActionBudget: 100,
        perMinuteActionLimit: 10,
      },
    };
  }

  request(_owner, _request, trace) {
    traces.push({ method: "request", trace });
    return { status: "strategy", outcome: { status: "denied", reasons: ["delegation_required"] } };
  }

  grantLiveDeployment(_owner, _request, trace) {
    traces.push({ method: "grantLiveDeployment", trace });
    return { grantId: "00000000-0000-4000-8000-0000000000f1" };
  }

  liveDeploymentOfGrant(_owner, _grantId, trace) {
    traces.push({ method: "liveDeploymentOfGrant", trace });
    return { deploymentId: null };
  }

  retireDeployment(_owner, _ref, _reason, trace) {
    traces.push({ method: "retireDeployment", trace });
    return { retired: false };
  }

  /** 测试专用：某方法最近一次收到的 TraceCarrier。 */
  lastTraceOf(method) {
    return traces.findLast((entry) => entry.method === method)?.trace ?? null;
  }
}
