// cloudflare:test 用的 apps/strategy 替身（SIGLA-1876）：实现 `StrategyRpc` 命名入口契约（@sigla/strategy/contract 的
// `strategyRpcContract`，对象入参），回固定的策略 / 版本 / 回测 / 模拟部署（SIGLA-1880），记下收到的调用（测试经 `calls()` 读出、
// `reset()` 清空）。
// 真入口由 apps/strategy 的 strategyRpc.integration.test.ts 覆盖；这里只验 Bot 侧的 tool 契约与接线。
import { WorkerEntrypoint } from "cloudflare:workers";

const SCRIPT_ID = "22222222-2222-4222-8222-222222222222";
const VERSION_ID = "44444444-4444-4444-8444-444444444444";
const BACKTEST_ID = "11111111-1111-4111-8111-111111111111";
const RUN_CONFIG_ID = "55555555-5555-4555-8555-555555555555";
/** 收到这个版本 id 就抛错：模拟 strategy Worker 不可达（发版中 / 没部署）。 */
const UNREACHABLE_VERSION_ID = "99999999-9999-4999-8999-999999999999";
/** 模拟部署（SIGLA-1880）：运行中的那个、已停止的那个；换版本的目标是 v2。 */
const DEPLOYMENT_ID = "77777777-7777-4777-8777-777777777777";
const STOPPED_DEPLOYMENT_ID = "88888888-8888-4888-8888-888888888888";
/** 运行中、但停止时归档里没有最新价（执行回 `no_price`）。 */
const NO_PRICE_DEPLOYMENT_ID = "33333333-3333-4333-8333-333333333333";
const NEXT_VERSION_ID = "66666666-6666-4666-8666-666666666666";
/** 实盘部署（SIGLA-2056）：运行中的那个。 */
const LIVE_DEPLOYMENT_ID = "abababab-abab-4bab-8bab-abababababab";
const JAN = Date.UTC(2025, 0, 1);
const APR = Date.UTC(2025, 3, 1);

const STATS = {
  tradeCount: 18,
  winningTrades: 10,
  losingTrades: 8,
  winRatePct: "55.5556",
  payoffRatio: "1.2000",
  profitFactor: "1.5000",
  netPnl: "1240",
};

let calls = [];
/** 说明书正文（`setGuide` 可换，`reset` 复原）：上下文预算用例借它造任意长的 tool 输出（SIGLA-2006）。 */
const DEFAULT_GUIDE = "# fake strategy guide";
let guideText = DEFAULT_GUIDE;

function script(name) {
  return { id: SCRIPT_ID, name, description: "", createdAt: JAN };
}

function versionSummary() {
  return {
    id: VERSION_ID,
    scriptId: SCRIPT_ID,
    number: 1,
    createdAt: JAN,
    dslVersion: 2,
    origin: { kind: "user" },
    params: [{ kind: "int", title: "RSI length", defval: 14 }],
    provenance: null,
  };
}

const RUN_CONFIG = {
  coin: "BTC",
  interval: "4h",
  leverage: 2,
  initialCapital: "5000",
  params: {},
  costs: { slippageBps: 5, hlFeeRate: "0.00045" },
};

function deployment(id, status) {
  return {
    id,
    mode: "paper",
    scriptId: SCRIPT_ID,
    versionId: VERSION_ID,
    runConfigId: RUN_CONFIG_ID,
    config: RUN_CONFIG,
    status,
    pauseReason: status === "paused" ? "user" : null,
    stopReason: status === "stopped" ? "user" : null,
    startedAt: JAN,
    stoppedAt: status === "stopped" ? APR : null,
    cursor: JAN,
    lastClose: "95000",
    nextRunAt: status === "stopped" ? null : APR,
    maxDrawdownPct: "25",
    peakEquity: "5200",
    consecutiveErrors: 0,
    muted: false,
    engineVersion: "fake",
    provenance: null,
  };
}

export class StrategyRpc extends WorkerEntrypoint {
  // 对象入参（`/strategy/contract` 的 `strategyRpcContract`，SIG-76）；末位 `_trace` = 调用方的 TraceCarrier（ADR-0317 §4，SIG-56），替身不用。
  async guide(_input, _trace) {
    calls.push({ method: "guide", ownerId: null, request: null });
    return { dslVersion: 2, text: guideText };
  }

  async listStrategies({ ownerId }, _trace) {
    calls.push({ method: "listStrategies", ownerId, request: null });
    return [];
  }

  async getStrategy({ ownerId, request }, _trace) {
    calls.push({ method: "getStrategy", ownerId, request });
    return { ok: false, error: "script_not_found" };
  }

  async saveStrategyVersion({ ownerId, request }, _trace) {
    calls.push({ method: "saveStrategyVersion", ownerId, request });
    if (request.source.includes("Date")) {
      return {
        ok: false,
        error: "invalid_script",
        issues: [{ line: 1, column: 1, message: "`Date` is not available in strategy scripts" }],
      };
    }
    return {
      ok: true,
      script: script(request.name ?? "Existing"),
      version: { ...versionSummary(), source: request.source, compiled: request.source },
    };
  }

  async runStrategyBacktest({ ownerId, request }, _trace) {
    calls.push({ method: "runStrategyBacktest", ownerId, request });
    if (request.versionId === UNREACHABLE_VERSION_ID)
      throw new Error("strategy worker unavailable");
    return {
      ok: true,
      reused: false,
      script: script("BTC RSI dip"),
      version: versionSummary(),
      backtest: {
        id: BACKTEST_ID,
        versionId: VERSION_ID,
        runConfigId: RUN_CONFIG_ID,
        config: request.config,
        requestedRange: { from: JAN, to: APR },
        range: { from: JAN, to: APR },
        truncated: false,
        dataRevision: 1,
        engineVersion: "fake",
        createdAt: APR,
        outcome: {
          status: "completed",
          result: {
            engineVersion: "fake",
            dslVersion: 2,
            coin: request.config.coin,
            interval: request.config.interval,
            period: { from: JAN, to: APR, bars: 540 },
            params: versionSummary().params,
            paramValues: { "RSI length": 14 },
            summary: {
              ...STATS,
              initialCapital: "10000",
              finalEquity: "11240",
              totalReturnPct: "12.4000",
              maxDrawdownPct: "8.2000",
              annualizedReturnPct: null,
              sharpeRatio: null,
              sortinoRatio: null,
              calmarRatio: null,
              long: STATS,
              short: STATS,
              buyAndHold: { finalEquity: "10910", returnPct: "9.1000" },
              fees: { hl: "30", builder: "12", total: "42" },
              funding: "-3.5",
              liquidations: 0,
            },
            openPosition: null,
          },
        },
      },
      equity: [
        { time: JAN, equity: "10000", buyAndHold: "10000" },
        { time: APR, equity: "11240", buyAndHold: "10910" },
      ],
    };
  }

  // —— 模拟部署（SIGLA-1880）——

  async checkPaperDeployment({ ownerId, request }, _trace) {
    calls.push({ method: "checkPaperDeployment", ownerId, request });
    if (request.versionId === UNREACHABLE_VERSION_ID)
      throw new Error("strategy worker unavailable");
    return {
      ok: true,
      script: script("BTC RSI dip"),
      version: versionSummary(),
      config: request.config,
    };
  }

  async getPaperDeployment({ ownerId, request }, _trace) {
    calls.push({ method: "getPaperDeployment", ownerId, request });
    const known = [DEPLOYMENT_ID, STOPPED_DEPLOYMENT_ID, NO_PRICE_DEPLOYMENT_ID];
    if (!known.includes(request.deploymentId)) return { ok: false, error: "deployment_not_found" };
    const status = request.deploymentId === STOPPED_DEPLOYMENT_ID ? "stopped" : "running";
    return {
      ok: true,
      preview: {
        deployment: deployment(request.deploymentId, status),
        script: script("BTC RSI dip"),
        version: versionSummary(),
        targetVersion:
          request.versionId === undefined
            ? null
            : { ...versionSummary(), id: NEXT_VERSION_ID, number: 2 },
        account: {
          cash: "5000",
          equity: "5123.4",
          fees: { hl: "1", builder: "0.5" },
          funding: "0",
          position: null,
        },
      },
    };
  }

  async startPaperDeployment({ ownerId, request }, _trace) {
    calls.push({ method: "startPaperDeployment", ownerId, request });
    return { ok: true, deployment: deployment(DEPLOYMENT_ID, "running") };
  }

  async pausePaperDeployment({ ownerId, deploymentId }, _trace) {
    calls.push({ method: "pausePaperDeployment", ownerId, request: deploymentId });
    return { ok: true, deployment: deployment(deploymentId, "paused") };
  }

  async stopPaperDeployment({ ownerId, deploymentId }, _trace) {
    calls.push({ method: "stopPaperDeployment", ownerId, request: deploymentId });
    if (deploymentId === NO_PRICE_DEPLOYMENT_ID) return { ok: false, error: "no_price" };
    return { ok: true, deployment: deployment(deploymentId, "stopped") };
  }

  async switchDeploymentVersion({ ownerId, request }, _trace) {
    calls.push({ method: "switchDeploymentVersion", ownerId, request });
    return {
      ok: true,
      deployment: { ...deployment(request.deploymentId, "running"), versionId: request.versionId },
    };
  }

  // —— 实盘部署（SIGLA-2056）——

  async checkLiveDeployment({ ownerId, request }, _trace) {
    calls.push({ method: "checkLiveDeployment", ownerId, request });
    return {
      ok: true,
      script: script("BTC RSI dip"),
      version: versionSummary(),
      config: request.config,
      maxDrawdownPct: request.maxDrawdownPct ?? "30",
      warnings: [],
      backtestSample: null,
    };
  }

  async getLiveDeployment({ ownerId, request }, _trace) {
    calls.push({ method: "getLiveDeployment", ownerId, request });
    if (request.deploymentId !== LIVE_DEPLOYMENT_ID)
      return { ok: false, error: "deployment_not_found" };
    return {
      ok: true,
      preview: {
        deployment: { ...deployment(LIVE_DEPLOYMENT_ID, "running"), mode: "live" },
        script: script("BTC RSI dip"),
        version: versionSummary(),
        targetVersion: null,
        account: {
          cash: "990",
          equity: "1012.5",
          fees: { hl: "0.4", builder: "0" },
          funding: "0",
          position: null,
        },
      },
    };
  }

  /** `grantId` 是手机上批准开实盘的授权 id（SIG-90）：不是 UUID 就拒（同真入口）。 */
  async startLiveDeployment({ ownerId, request, grantId }, _trace) {
    calls.push({ method: "startLiveDeployment", ownerId, request: { ...request, grantId } });
    if (!/^[0-9a-f-]{36}$/.test(grantId)) {
      return { ok: false, error: "invalid_request", message: "grantId must be a UUID" };
    }
    return {
      ok: true,
      deployment: { ...deployment(LIVE_DEPLOYMENT_ID, "running"), mode: "live" },
      warnings: [],
    };
  }

  async pauseLiveDeployment({ ownerId, deploymentId }, _trace) {
    calls.push({ method: "pauseLiveDeployment", ownerId, request: deploymentId });
    return { ok: true, deployment: { ...deployment(deploymentId, "paused"), mode: "live" } };
  }

  async stopLiveDeployment({ ownerId, deploymentId, position }, _trace) {
    calls.push({ method: "stopLiveDeployment", ownerId, request: { deploymentId, position } });
    return { ok: true, deployment: { ...deployment(deploymentId, "stopped"), mode: "live" } };
  }

  /** 测试专用：收到的全部调用。 */
  async calls() {
    return calls;
  }

  /** 测试专用：清空调用记录、复原说明书正文。 */
  async reset() {
    calls = [];
    guideText = DEFAULT_GUIDE;
  }

  /** 测试专用：换说明书正文。 */
  async setGuide(text) {
    guideText = text;
  }
}
