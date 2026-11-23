import BigNumber from "bignumber.js";

import type { TakeProfitPlan } from "../calculators/takeProfitTiers";
import type { Direction, EntryIntent, ExitIntent } from "../signal/dsl";
import type { ArmedExitSnapshot } from "./exitOrders";
import type { OpenPosition } from "./records";

export type RestingEntry = EntryIntent & { readonly breakoutBar?: number };

/** 等待同 ID 反手成交的新离场声明；成交前原挂载仍属于旧仓。 */
export type RestingExit = ExitIntent & { readonly pendingDirection?: Direction };

// 账本落盘的形态（模拟部署两根之间存进引擎快照，SIGLA-1877）：金额与价位记成十进制字符串，还原后 BigNumber 逐位相同。

/** 仓位的落盘形态：金额与价位记成十进制字符串。 */
export interface StoredPosition {
  readonly entryId: string;
  readonly direction: Direction;
  readonly size: string;
  readonly entryTime: number;
  readonly entryPrice: string;
  readonly entryHlFee: string;
  readonly entryBuilderFee: string;
  readonly entryReason: string | null;
  readonly funding: string;
  readonly lowest: string;
  readonly highest: string;
  /** 见 `OpenPosition.partialCloseFees`；没减过仓不写（旧快照、没减过仓的快照逐字不变）。 */
  readonly partialCloseFees?: string;
  /** 见 `OpenPosition.priorMae` / `priorMfe`；没加过仓不写。 */
  readonly priorMae?: string;
  readonly priorMfe?: string;
  /** 见 `OpenPosition.adds`；没加过仓不写。 */
  readonly adds?: number;
}

export interface ClosedPositionTimes {
  readonly entryTime: number;
  readonly exitTime: number;
}

/**
 * 账本落盘的状态（模拟部署两根之间存进引擎快照，SIGLA-1877）：只在两根 K 线之间取。金额是十进制字符串，还原后 BigNumber
 * 逐位相同；挂单按挂上的先后排（撮合按这个顺序）。成交、平仓、跳过的单子不在里面——它们是每根的事件，由调用方另存。
 */
export interface LedgerSnapshot {
  readonly cash: string;
  readonly position: StoredPosition | null;
  /** 旧快照可能没有最近一次完全平仓的记录。 */
  readonly lastClosedPosition?: ClosedPositionTimes;
  readonly fees: { readonly hl: string; readonly builder: string };
  readonly funding: string;
  /** 开仓挂单。突破限价激活后会清空该单的 stop，继续等待限价成交。 */
  readonly limitEntries: readonly RestingEntry[];
  readonly exits: readonly RestingExit[];
  readonly armed: readonly ArmedExitSnapshot[];
  readonly takeProfitPlan?: TakeProfitPlan;
}

export function snapshotPosition(position: OpenPosition): StoredPosition {
  return {
    entryId: position.entryId,
    direction: position.direction,
    size: position.size.toFixed(),
    entryTime: position.entryTime,
    entryPrice: position.entryPrice.toFixed(),
    entryHlFee: position.entryHlFee.toFixed(),
    entryBuilderFee: position.entryBuilderFee.toFixed(),
    entryReason: position.entryReason,
    funding: position.funding.toFixed(),
    lowest: position.lowest.toFixed(),
    highest: position.highest.toFixed(),
    ...(position.partialCloseFees === undefined || position.partialCloseFees.isZero()
      ? {}
      : { partialCloseFees: position.partialCloseFees.toFixed() }),
    ...(position.priorMae === undefined ? {} : { priorMae: position.priorMae.toFixed() }),
    ...(position.priorMfe === undefined ? {} : { priorMfe: position.priorMfe.toFixed() }),
    ...(position.adds === undefined ? {} : { adds: position.adds }),
  };
}

export function restorePosition(snapshot: StoredPosition): OpenPosition {
  return {
    entryId: snapshot.entryId,
    direction: snapshot.direction,
    size: new BigNumber(snapshot.size),
    entryTime: snapshot.entryTime,
    entryPrice: new BigNumber(snapshot.entryPrice),
    entryHlFee: new BigNumber(snapshot.entryHlFee),
    entryBuilderFee: new BigNumber(snapshot.entryBuilderFee),
    entryReason: snapshot.entryReason,
    funding: new BigNumber(snapshot.funding),
    lowest: new BigNumber(snapshot.lowest),
    highest: new BigNumber(snapshot.highest),
    ...(snapshot.partialCloseFees === undefined
      ? {}
      : { partialCloseFees: new BigNumber(snapshot.partialCloseFees) }),
    ...(snapshot.priorMae === undefined ? {} : { priorMae: new BigNumber(snapshot.priorMae) }),
    ...(snapshot.priorMfe === undefined ? {} : { priorMfe: new BigNumber(snapshot.priorMfe) }),
    ...(snapshot.adds === undefined ? {} : { adds: snapshot.adds }),
  };
}
