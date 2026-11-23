/**
 * TwapOrder entity —— TWAP 母单的 domain 读视角（Active / History 子表共用）。
 *
 * 来源：`TwapState` DTO（HL `twapStates` 订阅 / `twapHistory` 条目，side 已归一为 buy/sell）。
 * 目的：收编 TWAP 列表的派生——**均价 = executedNtl ÷ executedSz**（HL 无此字段，BigNumber
 * 派生，未成交回 undefined → UI 显「—」），让 Active/History 表吃读模型而非裸 DTO。
 * 口径决策见 contexts/perps/CONTEXT.md「TWAP 列表读模型」。
 *
 * 不收编「已跑时长 elapsed」——它是 now − startTime 的时间派生（非确定性），留 UI 每秒 tick。
 * Fill History 不走本 entity（复用 Fill）。
 */
import type BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel/server";

import type { TwapActive, TwapHistoryEntry } from "./AccountDto";

/** TWAP 状态（HL `twapHistory.status`，含实测未文档化的两态与 mapper 收敛的 unknown）；Active 订阅项恒 "activated"。 */
export type TwapStatus = TwapHistoryEntry["status"];

const STATUS_LABEL: Record<TwapStatus, string> = {
  activated: "Activated",
  finished: "Finished",
  terminated: "Terminated",
  error: "Error",
  waitingForTrigger: "Untriggered",
  stopped: "Stopped",
  unknown: "Unknown",
};

export interface TwapOrderFields {
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly size: Numeric;
  readonly executedSize: Numeric;
  readonly executedNotional: Numeric;
  readonly totalMinutes: number;
  readonly randomize: boolean;
  readonly reduceOnly: boolean;
  /** 起始时间（ms）。 */
  readonly startTime: number;
  readonly status: TwapStatus;
  readonly errorDescription?: string;
  readonly twapId?: number;
  /** History 行创建时间（ms）；Active 无此值。 */
  readonly createdTime?: number;
  readonly triggerPrice?: Numeric;
  readonly stopPrice?: Numeric;
  /** 显式标记等待触发（Active 项没有 wire status，由 `trigger` 非 null 判定）；缺省按 status 推。 */
  readonly waitingForTrigger?: boolean;
}

export class TwapOrder {
  readonly coin: string;
  readonly side: "buy" | "sell";
  readonly size: BigNumber;
  readonly executedSize: BigNumber;
  readonly executedNotional: BigNumber;
  readonly totalMinutes: number;
  readonly randomize: boolean;
  readonly reduceOnly: boolean;
  readonly startTime: number;
  readonly status: TwapStatus;
  readonly errorDescription?: string;
  readonly twapId?: number;
  readonly createdTime?: number;
  /** 触发价（带触发条件、尚未触发时才有）。 */
  readonly triggerPrice?: BigNumber;
  /** 止价（HL `stopPx`：买单最高价 / 卖单最低价）。 */
  readonly stopPrice?: BigNumber;
  /**
   * 是否等待触发（官方 Untriggered）。Active 项：`twapStates.trigger` 非 null（HL 触发后置 null）；
   * History 项：wire `status === "waitingForTrigger"`。两条来源统一在此，UI 不自己推断。
   */
  readonly isWaitingForTrigger: boolean;

  constructor(fields: TwapOrderFields) {
    this.coin = fields.coin;
    this.side = fields.side;
    this.size = safeBN(fields.size);
    this.executedSize = safeBN(fields.executedSize);
    this.executedNotional = safeBN(fields.executedNotional);
    this.totalMinutes = fields.totalMinutes;
    this.randomize = fields.randomize;
    this.reduceOnly = fields.reduceOnly;
    this.startTime = fields.startTime;
    this.status = fields.status;
    this.isWaitingForTrigger = fields.waitingForTrigger ?? fields.status === "waitingForTrigger";
    if (fields.errorDescription !== undefined) this.errorDescription = fields.errorDescription;
    if (fields.twapId !== undefined) this.twapId = fields.twapId;
    if (fields.createdTime !== undefined) this.createdTime = fields.createdTime;
    if (fields.triggerPrice !== undefined) this.triggerPrice = safeBN(fields.triggerPrice);
    if (fields.stopPrice !== undefined) this.stopPrice = safeBN(fields.stopPrice);
  }

  get isBuy(): boolean {
    return this.side === "buy";
  }

  /** 是否已有成交（executedSz > 0）——控制均价/已成交量列显值 vs 「—」。 */
  get hasExecution(): boolean {
    return this.executedSize.gt(0);
  }

  /** 均价 = 已成交名义 ÷ 已成交量（USDC/coin，BigNumber）；未成交回 undefined。 */
  get averagePrice(): BigNumber | undefined {
    if (!this.hasExecution) return undefined;
    return this.executedNotional.div(this.executedSize);
  }

  /** 状态人话标签（首字母大写，对齐设计稿 History 列）。 */
  get statusLabel(): string {
    return STATUS_LABEL[this.status];
  }
}

function triggerFields(
  s: TwapHistoryEntry["state"],
): Pick<TwapOrderFields, "triggerPrice" | "stopPrice"> {
  return {
    ...(s.triggerPx !== undefined ? { triggerPrice: s.triggerPx } : {}),
    ...(s.stopPx !== undefined ? { stopPrice: s.stopPx } : {}),
  };
}

/** 从 Active 订阅项构造（状态恒 activated；带 trigger 即等待触发）。 */
export function twapOrderFromActive(raw: TwapActive): TwapOrder {
  const s = raw.state;
  return new TwapOrder({
    coin: s.coin,
    side: s.side,
    size: s.sz,
    executedSize: s.executedSz,
    executedNotional: s.executedNtl,
    totalMinutes: s.minutes,
    randomize: s.randomize,
    reduceOnly: s.reduceOnly,
    startTime: s.timestamp,
    status: "activated",
    waitingForTrigger: s.triggerPx !== undefined,
    twapId: raw.twapId,
    ...triggerFields(s),
  });
}

/** 从 History 条目构造（带创建时间 + 终态状态）。 */
export function twapOrderFromHistoryEntry(raw: TwapHistoryEntry): TwapOrder {
  const s = raw.state;
  return new TwapOrder({
    coin: s.coin,
    side: s.side,
    size: s.sz,
    executedSize: s.executedSz,
    executedNotional: s.executedNtl,
    totalMinutes: s.minutes,
    randomize: s.randomize,
    reduceOnly: s.reduceOnly,
    startTime: s.timestamp,
    status: raw.status,
    createdTime: raw.time,
    ...triggerFields(s),
    ...(raw.errorDescription !== undefined ? { errorDescription: raw.errorDescription } : {}),
    ...(raw.twapId !== undefined ? { twapId: raw.twapId } : {}),
  });
}
