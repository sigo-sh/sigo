/**
 * SpotTwapOrder / SpotTwapFill —— 现货 TWAP 的 domain 读投影（Active / History / Fill 三子表共用）。
 *
 * 来源：spot 侧已过滤的 `SpotTwapActive` / `SpotTwapHistoryEntry` / `SpotTwapSliceFillDto`
 * （infra 按 `classifyMarket(coin) === "spot"` 切分，perp 母单不进本读模型）。
 * 与 perps `TwapOrder` 并列、**不复用**：现货无 reduce-only 语义（HL `twap.r` 恒 false），
 * `coin` 是 spot pair identifier（`@{index}`），须由壳按 `SpotMarket.wsCoin` 反查显示名。
 *
 * 收编的派生：**均价 = executedNtl ÷ executedSz**（HL 无此字段）、子单成交额 = px × sz、
 * **TWAP 子单 hash 全 0 的识别**（HL 用全 0 占位符，不能当普通交易哈希去 explorer）。
 * 不收编「已跑时长 elapsed」——它是 now − startTime 的非确定性时间派生，留 UI 每秒 tick。
 */
import type BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel";

import type {
  SpotTwapActive,
  SpotTwapHistoryEntry,
  SpotTwapSliceFillDto,
} from "../account/SpotAccountDto";

/** TWAP 终态（HL `twapHistory.status`）；Active 订阅项恒 "activated"。 */
export type SpotTwapStatus = "activated" | "finished" | "terminated" | "error";

const STATUS_LABEL: Record<SpotTwapStatus, string> = {
  activated: "Activated",
  finished: "Finished",
  terminated: "Terminated",
  error: "Error",
};

/** TWAP 子单成交的 hash 占位符：HL 返回全 0（非真实 L1 tx）。 */
const ZERO_TX_HASH = /^0x0*$/;

export interface SpotTwapOrderFields {
  /** spot pair identifier（`@{index}` / `PURR/USDC`），非显示名。 */
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly size: Numeric;
  readonly executedSize: Numeric;
  readonly executedNotional: Numeric;
  readonly totalMinutes: number;
  readonly randomize: boolean;
  /** 起始时间（ms）。 */
  readonly startTime: number;
  readonly status: SpotTwapStatus;
  readonly errorDescription?: string;
  /** 权威 twapId（终止用）；History 早期条目可能缺省。 */
  readonly twapId?: number;
  /** History 行创建时间（ms）；Active 无此值。 */
  readonly createdTime?: number;
}

export class SpotTwapOrder {
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly size: BigNumber;
  readonly executedSize: BigNumber;
  readonly executedNotional: BigNumber;
  readonly totalMinutes: number;
  readonly randomize: boolean;
  readonly startTime: number;
  readonly status: SpotTwapStatus;
  readonly errorDescription?: string;
  readonly twapId?: number;
  readonly createdTime?: number;

  constructor(fields: SpotTwapOrderFields) {
    this.coin = fields.coin;
    this.side = fields.side;
    this.size = safeBN(fields.size);
    this.executedSize = safeBN(fields.executedSize);
    this.executedNotional = safeBN(fields.executedNotional);
    this.totalMinutes = fields.totalMinutes;
    this.randomize = fields.randomize;
    this.startTime = fields.startTime;
    this.status = fields.status;
    if (fields.errorDescription !== undefined) this.errorDescription = fields.errorDescription;
    if (fields.twapId !== undefined) this.twapId = fields.twapId;
    if (fields.createdTime !== undefined) this.createdTime = fields.createdTime;
  }

  get isBuy(): boolean {
    return this.side === "buy";
  }

  /** 是否已有成交（executedSz > 0）——控制均价/已成交量列显值 vs 「—」。 */
  get hasExecution(): boolean {
    return this.executedSize.gt(0);
  }

  /** 均价 = 已成交名义 ÷ 已成交量（quote/base，BigNumber）；未成交回 undefined。 */
  get averagePrice(): BigNumber | undefined {
    if (!this.hasExecution) return undefined;
    return this.executedNotional.div(this.executedSize);
  }

  /** 状态人话标签（对齐 perps History 列）。 */
  get statusLabel(): string {
    return STATUS_LABEL[this.status];
  }
}

/** 从 Active 订阅项构造（状态恒 activated）。 */
export function spotTwapOrderFromActive(raw: SpotTwapActive): SpotTwapOrder {
  const state = raw.state;
  return new SpotTwapOrder({
    coin: state.coin,
    side: state.side,
    size: state.sz,
    executedSize: state.executedSz,
    executedNotional: state.executedNtl,
    totalMinutes: state.minutes,
    randomize: state.randomize,
    startTime: state.timestamp,
    status: "activated",
    twapId: raw.twapId,
  });
}

/** 从 History 条目构造（带创建时间 + 终态状态）。 */
export function spotTwapOrderFromHistoryEntry(raw: SpotTwapHistoryEntry): SpotTwapOrder {
  const state = raw.state;
  return new SpotTwapOrder({
    coin: state.coin,
    side: state.side,
    size: state.sz,
    executedSize: state.executedSz,
    executedNotional: state.executedNtl,
    totalMinutes: state.minutes,
    randomize: state.randomize,
    startTime: state.timestamp,
    status: raw.status,
    createdTime: raw.time,
    ...(raw.errorDescription !== undefined ? { errorDescription: raw.errorDescription } : {}),
    ...(raw.twapId !== undefined ? { twapId: raw.twapId } : {}),
  });
}

export class SpotTwapFill {
  readonly twapId: number;
  readonly tid: number;
  readonly oid: number;
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly price: BigNumber;
  readonly size: BigNumber;
  readonly timestamp: number;
  readonly fee: BigNumber;
  readonly feeToken: string;
  private readonly hash: string;

  constructor(dto: SpotTwapSliceFillDto) {
    this.twapId = dto.twapId;
    this.tid = dto.tid;
    this.oid = dto.oid;
    this.coin = dto.coin;
    this.side = dto.side;
    this.price = safeBN(dto.px);
    this.size = safeBN(dto.sz);
    this.timestamp = dto.timestamp;
    this.fee = safeBN(dto.fee);
    this.feeToken = dto.feeToken;
    this.hash = dto.hash;
  }

  get isBuy(): boolean {
    return this.side === "buy";
  }

  /** 成交额 = 价格 × 数量（BigNumber 派生）。 */
  get notional(): BigNumber {
    return this.price.times(this.size);
  }

  /**
   * 是否是可用于 explorer 跳转的真实 L1 tx hash。
   * TWAP 子单的 `hash` 是全 0 占位符——壳据此隐藏跳转，不能拿去拼 explorer URL。
   */
  get hasTxHash(): boolean {
    return !ZERO_TX_HASH.test(this.hash);
  }
}

export function spotTwapFillFromDto(dto: SpotTwapSliceFillDto): SpotTwapFill {
  return new SpotTwapFill(dto);
}
