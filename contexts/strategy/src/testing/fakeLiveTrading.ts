import type {
  LiveAccountFill,
  LiveAccountFunding,
  LiveAccountPosition,
  LiveAccountReader,
  LiveAccountState,
  LiveOrderStatus,
  LiveReadiness,
  LiveReadinessReport,
  LiveTradingGateway,
  LiveTriggerOrder,
  LiveWriteOutcome,
  LiveWriteRequest,
} from "../application/deployment/live/liveTrading";

/** 执行环境闸当场拒的（不建审批）；审批收掉的回 `expired` / `denied`（`HlStrategyWrites.outcomeOf`）。 */
function isGateDenial(outcome: LiveWriteOutcome): boolean {
  return (
    outcome.status === "denied" &&
    !outcome.reasons.every((reason) => reason === "expired" || reason === "denied")
  );
}

/** 可改预检与结果的执行环境替身；收件箱用于逐字段断言写端口契约。 */
export class FakeLiveTradingGateway implements LiveTradingGateway {
  state: LiveReadiness = {
    network: "testnet",
    masterAddress: `0x${"a".repeat(40)}`,
    delegation: { status: "active", validUntil: null },
    policy: {
      mode: "auto",
      killSwitch: false,
      maxOrderNotionalUsd: "1000000",
      maxDailyNotionalUsd: "2000000",
      maxLeverage: null,
      dailyActionBudget: 100,
      perMinuteActionLimit: 10,
    },
  };
  outcome: LiveWriteOutcome = { status: "applied" };
  /**
   * 按提交顺序回放；为空时回落到 outcome。重放同一个幂等键返回首次结果；被闸拒的不记，同真 Bot：闸拒不建审批，同一个键重发
   * 重新过闸（SIGLA-2342 顺延重发靠它）。审批过期 / 被拒（`expired` / `denied`）有审批记录，照记。
   */
  outcomes: LiveWriteOutcome[] = [];
  private readonly receipts = new Map<string, LiveWriteOutcome>();
  private readonly payloads = new Map<string, string>();
  readonly requests: { readonly owner: string; readonly request: LiveWriteRequest }[] = [];
  /** 每次 `readiness` 顺带报来的（SIGLA-2152）；没报为 undefined。 */
  readonly reports: (LiveReadinessReport | undefined)[] = [];
  /** 手机会话直开时向执行环境要的授权（SIG-90）。 */
  readonly grants: {
    readonly owner: string;
    readonly coin: string;
    readonly scriptVersion: string;
  }[] = [];
  /** 退役调用（停止 / 启动没成，SIG-90）。 */
  readonly retired: {
    readonly owner: string;
    readonly deploymentId: string;
    readonly grantId: string | undefined;
  }[] = [];
  /** 设成 true：授权 / 退役调用抛错（执行环境不可达）。 */
  executionDown = false;
  /** 授权 → 已绑的部署（SIG-47 开部署幂等）：测试按需预置。 */
  readonly boundGrants = new Map<string, string>();
  deploymentOfGrant(_owner: string, grantId: string): Promise<string | null> {
    if (this.executionDown) return Promise.reject(new Error("execution unavailable"));
    return Promise.resolve(this.boundGrants.get(grantId) ?? null);
  }
  retireDeployment(owner: string, deploymentId: string, grantId?: string): Promise<void> {
    if (this.executionDown) return Promise.reject(new Error("execution unavailable"));
    this.retired.push({ owner, deploymentId, grantId });
    return Promise.resolve();
  }
  grantLiveStart(
    owner: string,
    start: { readonly coin: string; readonly scriptVersion: string },
  ): Promise<{ readonly grantId: string }> {
    if (this.executionDown) return Promise.reject(new Error("execution unavailable"));
    this.grants.push({ owner, ...start });
    return Promise.resolve({ grantId: crypto.randomUUID() });
  }
  readiness(_owner: string, report?: LiveReadinessReport): Promise<LiveReadiness> {
    this.reports.push(report);
    return Promise.resolve(this.state);
  }
  submit(owner: string, request: LiveWriteRequest): Promise<LiveWriteOutcome> {
    this.requests.push({ owner, request });
    const key = JSON.stringify([owner, request.deploymentId, request.key]);
    const payload = JSON.stringify(request);
    const before = this.payloads.get(key);
    if (before !== undefined && before !== payload)
      return Promise.reject(new Error("idempotency key reused with a different live request"));
    this.payloads.set(key, payload);
    const receipt = this.receipts.get(key) ?? this.outcomes.shift() ?? this.outcome;
    if (!isGateDenial(receipt)) this.receipts.set(key, receipt);
    return Promise.resolve(receipt);
  }
}

/** HL 账户替身：预检读 `state`；对账读 `position` / `accountFills` / `accountFunding` / `triggers`，并记下每次调用。 */
export class FakeLiveAccountReader implements LiveAccountReader {
  state: LiveAccountState = { positions: [], openOrders: [], availableUsdc: "1000000" };
  /** 该币有符号仓位（多正空负）。 */
  position = "0";
  /** 该币仓位的开仓价（空仓 null）。 */
  entryPrice: string | null = null;
  accountFills: LiveAccountFill[] = [];
  accountFunding: LiveAccountFunding[] = [];
  triggers: LiveTriggerOrder[] = [];
  /** 按 cloid 查到的单子（HL `orderStatus`）；查不到 = HL 不知道这个 cloid。 */
  orderStatuses: Record<string, LiveOrderStatus> = {};
  readonly requests: { readonly masterAddress: string; readonly coin: string }[] = [];
  readonly calls: {
    readonly method:
      "positionSize" | "openPosition" | "fills" | "funding" | "triggerOrders" | "orderStatus";
    readonly masterAddress: string;
    readonly arg: string | number;
  }[] = [];
  read(masterAddress: string, coin: string): Promise<LiveAccountState> {
    this.requests.push({ masterAddress, coin });
    return Promise.resolve(this.state);
  }
  positionSize(masterAddress: string, coin: string): Promise<string> {
    this.calls.push({ method: "positionSize", masterAddress, arg: coin });
    return Promise.resolve(this.position);
  }
  openPosition(masterAddress: string, coin: string): Promise<LiveAccountPosition> {
    this.calls.push({ method: "openPosition", masterAddress, arg: coin });
    return Promise.resolve({ size: this.position, entryPrice: this.entryPrice });
  }
  fills(masterAddress: string, startTime: number): Promise<readonly LiveAccountFill[]> {
    this.calls.push({ method: "fills", masterAddress, arg: startTime });
    return Promise.resolve(this.accountFills.filter((fill) => fill.time >= startTime));
  }
  funding(masterAddress: string, startTime: number): Promise<readonly LiveAccountFunding[]> {
    this.calls.push({ method: "funding", masterAddress, arg: startTime });
    return Promise.resolve(this.accountFunding.filter((entry) => entry.time >= startTime));
  }
  orderStatus(masterAddress: string, cloid: string): Promise<LiveOrderStatus | null> {
    this.calls.push({ method: "orderStatus", masterAddress, arg: cloid });
    return Promise.resolve(this.orderStatuses[cloid] ?? null);
  }
  triggerOrders(masterAddress: string, coin: string): Promise<readonly LiveTriggerOrder[]> {
    this.calls.push({ method: "triggerOrders", masterAddress, arg: coin });
    return Promise.resolve(this.triggers);
  }
}
