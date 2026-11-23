import type {
  LiveAccountFill,
  LiveAccountFunding,
  LiveAccountPosition,
  LiveOrderStatus,
  LiveTriggerOrder,
} from "../../../domain/live/account";
import type { LiveDelegationState, NewRiskBlock } from "../../../domain/live/delegation";
import type { LiveWriteOutcome, LiveWriteRequest } from "../../../domain/live/write";

export type {
  LiveAccountFill,
  LiveAccountFunding,
  LiveAccountPosition,
  LiveOrderStatus,
  LiveTriggerOrder,
} from "../../../domain/live/account";
export type { LiveWriteOutcome, LiveWriteRequest } from "../../../domain/live/write";

/** strategy 看到的「实盘写」端口；实现在 apps/strategy，经 service binding 调交易执行环境（apps/execution，SIG-90）。 */
export interface LiveTradingGateway {
  /**
   * 启动预检与委托到期判断用（spec §11.1、§11.6）。`report` = 顺带报给 Bot 的（SIGLA-2152，spec §12 第 9 条）：Bot 的委托续期提醒据此
   * 注明依赖它的实盘部署数；不报就不动 Bot 存的那份。
   */
  readiness(owner: string, report?: LiveReadinessReport): Promise<LiveReadiness>;
  /** 一次只提交一个 HL action，返回结果；同一个 key 重发时幂等。 */
  submit(owner: string, request: LiveWriteRequest): Promise<LiveWriteOutcome>;
  /**
   * 实盘部署退役（SIG-90）：停止 / 启动没成时告诉执行环境把名册里这个部署作废，之后它的写一律被拒。`grantId` = 启动那笔带的授权（部署
   * 还没绑进名册就失败时，按授权作废）。幂等；失败抛，调用方只记日志。
   */
  retireDeployment(owner: string, deploymentId: string, grantId?: string): Promise<void>;
  /**
   * 这份开实盘授权已绑上的部署 id（SIG-47）：Bot 确认卡路径开部署先问它，已绑就回那个部署（批准事件重投 / 对账重放幂等）。没绑 / 不认识
   * 为 null；失败抛，调用方按没绑处理。
   */
  deploymentOfGrant(owner: string, grantId: string): Promise<string | null>;
  /**
   * 手机会话在 App 里亲手开实盘（SIG-90）：会话本身就是所有者的批准，由 strategy 向执行环境要一份开实盘授权（Bot 确认卡路径的授权
   * 来自手机上批的那张审批，不走这里）。
   */
  grantLiveStart(
    owner: string,
    start: { readonly coin: string; readonly scriptVersion: string },
  ): Promise<{ readonly grantId: string }>;
}

/** strategy 调 `readiness` 时顺带报给 Bot 的（SIGLA-2152）：运行中 + 暂停中的实盘部署数。 */
export interface LiveReadinessReport {
  readonly liveDeployments: number;
}

export interface LiveReadiness {
  network: "mainnet" | "testnet";
  masterAddress: string | null; // 委托绑定的主账户；strategy 拿它直接读 HL info
  delegation: LiveDelegationState;
  policy: {
    mode: "per_trade" | "auto";
    killSwitch: boolean;
    maxOrderNotionalUsd: string;
    maxDailyNotionalUsd: string;
    maxLeverage: number | null;
    dailyActionBudget: number;
    perMinuteActionLimit: number;
  };
}

/** 主账户在一个标的上的状态；余额只读 HL，不走 Bot。 */
export interface LiveAccountState {
  readonly positions: readonly { readonly size: string }[];
  readonly openOrders: readonly { readonly oid: number }[];
  readonly availableUsdc: string;
}

export interface LiveAccountReader {
  read(masterAddress: string, coin: string): Promise<LiveAccountState>;
  /** 该币在账户上的有符号仓位（多正空负，空仓 "0"）；每分钟对账只读它（`clearinghouseState`，权重 2）。 */
  positionSize(masterAddress: string, coin: string): Promise<string>;
  /** 该币的仓位与开仓价（同一个 `clearinghouseState`）：仓位偏差时给所有者看「部署记录 vs 交易所实际」、按实际继续时对齐。 */
  openPosition(masterAddress: string, coin: string): Promise<LiveAccountPosition>;
  /** `startTime`（含）以来全部币的成交，已按时间翻完页（`userFillsByTime`）。 */
  fills(masterAddress: string, startTime: number): Promise<readonly LiveAccountFill[]>;
  /** `startTime`（含）以来全部币的整点资金费（`userFunding`）。 */
  funding(masterAddress: string, startTime: number): Promise<readonly LiveAccountFunding[]>;
  /** 按 cloid 查一张单子（`orderStatus`，权重 2）：下单结果不明时查清（SIGLA-2049）；HL 不认识这个 cloid 为 null。 */
  orderStatus(masterAddress: string, cloid: string): Promise<LiveOrderStatus | null>;
  /** 该币上挂着的仓位级止盈 / 止损（`frontendOpenOrders`）：下单回执不带 oid，靠它认领。 */
  triggerOrders(masterAddress: string, coin: string): Promise<readonly LiveTriggerOrder[]>;
}

export class LiveAccountReadBusyError extends Error {
  readonly retryAfter: number;

  constructor(retryAfter: number) {
    super("hl_account_read_throttled");
    this.name = "LiveAccountReadBusyError";
    this.retryAfter = retryAfter;
  }
}

export interface LiveAccountReadBusy {
  readonly ok: false;
  readonly error: "account_read_busy";
  /** 最早可重试的等待秒数，至少为 1。 */
  readonly retryAfter: number;
}

export function accountReadBusy(error: unknown): LiveAccountReadBusy {
  if (!(error instanceof LiveAccountReadBusyError)) throw error;
  return { ok: false, error: "account_read_busy", retryAfter: error.retryAfter };
}

export const STRATEGY_RPC_ACCOUNT_READ_BUSY = "ACCOUNT_READ_BUSY";

/** 命名 RPC 的可重试错误，保留旧版停止响应的形状。 */
export class StrategyRpcAccountReadBusyError extends Error {
  readonly code = STRATEGY_RPC_ACCOUNT_READ_BUSY;
  readonly retryAfter: number;

  constructor(retryAfter: number) {
    super(STRATEGY_RPC_ACCOUNT_READ_BUSY);
    this.name = "StrategyRpcAccountReadBusyError";
    this.retryAfter = retryAfter;
  }
}

/** client 来自服务端签发的会话，不接受请求体自报。 */
export type StrategySessionClient = "mobile" | "web" | "desktop";

export interface LivePreflightAccountCache {
  get(key: string, now: number, consume: boolean): LiveAccountState | null;
  clear(readAt: number): void;
  save(key: string, readAt: number, account: LiveAccountState): void;
}

export interface LiveDeploymentDeps {
  readonly enabled: boolean;
  readonly owner: string;
  readonly network: "mainnet" | "testnet";
  readonly gateway: LiveTradingGateway;
  readonly accounts: LiveAccountReader;
  readonly preflightAccounts?: LivePreflightAccountCache;
  /** 停止可以使用普通账户读预留的额度。 */
  readonly stopAccounts?: LiveAccountReader;
}

export async function submitLiveWrite(
  live: LiveDeploymentDeps,
  request: LiveWriteRequest,
): Promise<LiveWriteOutcome> {
  const outcome = await live.gateway.submit(live.owner, request);
  // 旧 Bot 在任一目标已结束时拒整批，只有单笔能据此确认已经离开订单簿。
  return request.action.kind === "cancel" &&
    request.action.oids.length === 1 &&
    outcome.status === "denied" &&
    outcome.reasons.length === 1 &&
    outcome.reasons[0] === "order_not_open"
    ? { status: "applied" }
    : outcome;
}

/** 委托不在有效状态（或离到期不到 24 小时）时不能恢复实盘部署（SIGLA-2050，`newRiskBlockedBy`）。 */
export interface LiveDelegationBlocked {
  readonly ok: false;
  readonly error: NewRiskBlock;
}

/** 执行环境拉下 kill switch 时（`kill_switch.changed` 事件，SIG-90）暂停了几个运行中的实盘部署（SIGLA-2051）。 */
export interface LiveKillSwitchPauseResult {
  readonly paused: number;
}

/** 所有者在执行环境拉着 kill switch：实盘部署不能恢复，先解除（SIGLA-2051）。 */
export interface LiveKillSwitchBlocked {
  readonly ok: false;
  readonly error: "kill_switch";
}

/** 实盘的恢复、换版本会产生新风险，只接受手机会话（spec §11.7）。 */
export interface LivePhoneOnly {
  readonly ok: false;
  readonly error: "phone_only";
}
