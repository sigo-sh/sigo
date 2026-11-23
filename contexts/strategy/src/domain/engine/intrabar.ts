import { safeBN } from "@sigla/shared-kernel/server";

import { SimulatedAccount } from "../ledger/account";
import { toLedgerBar } from "../ledger/ledgerBar";
import type { ClosedTrade, Fill, SkippedOrder } from "../ledger/records";
import type { ArchiveCandle, FundingRate, MarketSpec } from "../value-objects/marketData";
import type { RunConfig } from "../value-objects/runConfig";
import { TIMEFRAME_MS } from "../value-objects/timeframe";
import { fundingByHour, ledgerCosts, type EngineSnapshot } from "./session";

// 模拟部署的盘中检查（spec §5「盘中止损检查」，SIGLA-1878，口径 2026-11-02 大佬定：按 1m 即时成交）：正在走的那根里，从
// 上一根收盘后的快照出发，按这根开盘以来的 1m 逐分钟走账本——
// 1. 开盘：旧仓已越过强平线先强平，再执行上一根的市价单，同收盘推进；
// 2. 每分钟之前到点的整点资金费：按那一刻的仓位、这一分钟的开盘价结算（实际持有到哪个整点就结到哪个）；
// 3. 强平与离场单按这一分钟的高低价判断，规则同回测（触及即触发、按触发价加滑点、跳空按开盘价、同一分钟都触到先止损）。
// 第一次触发就停：成交落在那一分钟，仓位平掉，之后收盘那一步照常走（限价入场单按整根撮合、收盘求值），没有仓位可再平。
// 没触发什么都不落库（同一根下一次检查又从上一根收盘的快照重走），返回开盘之后的触发区间供采集 DO 比对。
// 同一分钟强平后又开新仓：等新仓离场或收盘才一起落库，避免收盘从开盘重放新仓、重复结资金费。
// 和同一段回测的差别（预期内）：回测只有整根的高低价，同一根里止损和止盈都碰到按先止损；4h / 1d 一根里开盘之后的整点资金费
// 回测在开盘时按整根提前扣，盘中平掉的仓位这里只结实际持有过的整点。

const HOUR_MS = TIMEFRAME_MS["1h"];

export interface IntrabarInput {
  readonly config: RunConfig;
  readonly market: MarketSpec;
  /** 上一根收盘推进完的快照。 */
  readonly snapshot: EngineSnapshot;
  /** 正在走的那根的开盘时刻（= 部署游标 + 一根）。 */
  readonly barTime: number;
  /** 这根开盘以来已收盘的 1m（升序；从开盘那一分钟起是完整的，没成交的分钟可以没有）。这根之外的忽略。 */
  readonly minutes: readonly ArchiveCandle[];
  /** 至少覆盖这根开盘到最后一分钟的整点资金费。 */
  readonly funding: readonly FundingRate[];
  /** 归档里还没收录的整点资金费：`wait` = 触发了也先不成交（返回 `funding_pending`），`skip` = 不收付（等过了上限）。 */
  readonly missingFunding: "wait" | "skip";
  /** 仅部署开启：开盘强平后不再执行待成交意图，立即返回以停止并落库。 */
  readonly stopOnLiquidation?: boolean;
}

/** 触发区间（价位是十进制字符串）：最低价 ≤ `below` 或最高价 ≥ `above` 就可能触发；null = 那一侧没有价位。 */
export interface IntrabarBand {
  readonly below: string | null;
  readonly above: string | null;
}

export type IntrabarOutcome =
  /** 这些分钟里没触发；`band` = 走完这些分钟之后的触发区间（没有仓位 / 没有价位 = null）。 */
  | { readonly kind: "none"; readonly band: IntrabarBand | null }
  /** 触发了，但触发之前有个整点的资金费归档还没收录（它会影响现金与强平价）：等一等再来。 */
  | { readonly kind: "funding_pending"; readonly hour: number }
  | {
      readonly kind: "exited";
      /** 触发的那一分钟。 */
      readonly time: number;
      readonly band?: IntrabarBand | null;
      readonly snapshot: EngineSnapshot;
      /** 开盘成交的市价单与盘中平仓那笔。 */
      readonly fills: readonly Fill[];
      readonly trades: readonly ClosedTrade[];
      readonly skippedOrders: readonly SkippedOrder[];
    };

/** 账本的触发区间 → 十进制字符串。 */
function bandOf(account: SimulatedAccount): IntrabarBand | null {
  const band = account.exitBand();
  if (band === null) return null;
  return { below: band.below?.toFixed() ?? null, above: band.above?.toFixed() ?? null };
}

/**
 * 从两根之间的快照算触发区间（所有者 DO 报给采集 DO）：有待开盘成交的市价单 → `open_pending`（开盘之后的仓位、追踪起点与
 * 强平价要看开盘价：有了这根第一分钟就唤醒一次，由盘中检查算出区间）；没有仓位或没有价位 → null。
 */
export function exitBandOf(
  snapshot: EngineSnapshot,
  config: RunConfig,
  market: MarketSpec,
): IntrabarBand | "open_pending" | null {
  if (snapshot.pending.length > 0) return "open_pending";
  return bandOf(SimulatedAccount.restore(snapshot.ledger, market, ledgerCosts(config)));
}

/** 第一个不早于 `time` 的整点。 */
function hourAtOrAfter(time: number): number {
  const remainder = time % HOUR_MS;
  return remainder === 0 ? time : time - remainder + HOUR_MS;
}

/** 正在走的那根里的盘中检查（只走账本、不跑脚本，不用进沙箱）。 */
export function intrabarStep(input: IntrabarInput): IntrabarOutcome {
  const { config, market, snapshot, barTime } = input;
  const end = barTime + TIMEFRAME_MS[config.interval];
  const through = snapshot.intrabarThrough;
  const resumed = through !== undefined && through >= barTime && through < end;
  const minutes = input.minutes.filter(
    (minute) => minute.time >= barTime && minute.time < end && (!resumed || minute.time > through),
  );
  const account = SimulatedAccount.restore(snapshot.ledger, market, ledgerCosts(config));
  const first = minutes[0];
  if (first === undefined) return { kind: "none", band: resumed ? bandOf(account) : null };
  const open = safeBN(first.open);
  const openingLiquidated = !resumed && account.liquidateAtOpen(open, barTime);
  if (!resumed && (!openingLiquidated || !input.stopOnLiquidation)) {
    for (const intent of snapshot.pending) account.executeMarket(intent, open, barTime);
  }
  const rates = fundingByHour(input.funding);
  let nextHour = hourAtOrAfter(resumed ? through + 1 : barTime);
  let missingHour: number | null = null;
  let settled: Extract<IntrabarOutcome, { readonly kind: "exited" }> | undefined;
  for (const minute of minutes) {
    for (; nextHour <= minute.time; nextHour += HOUR_MS) {
      const rate = rates.get(nextHour);
      if (rate !== undefined) account.settleFunding(rate, safeBN(minute.open));
      else if (account.position !== null) missingHour ??= nextHour;
    }
    const exited = account.exitWithin(toLedgerBar(minute));
    const liquidatedWithoutNewPosition = openingLiquidated && account.position === null;
    if (!exited && !liquidatedWithoutNewPosition) continue;
    if (missingHour !== null && input.missingFunding === "wait") {
      return settled ?? { kind: "funding_pending", hour: missingHour };
    }
    const partial = account.position !== null;
    const band = partial ? bandOf(account) : null;
    const checkpoint = partial || resumed || settled !== undefined;
    settled = {
      kind: "exited",
      ...(partial ? { band } : {}),
      time: minute.time,
      snapshot: {
        ...snapshot,
        ledger: account.snapshot(),
        pending: [],
        ...(checkpoint ? { intrabarThrough: minute.time } : {}),
        buyAndHoldOpen: snapshot.buyAndHoldOpen ?? open.toFixed(),
      },
      fills: [...account.fills],
      trades: [...account.trades],
      skippedOrders: [...account.skipped],
    };
    if (!partial) return settled;
  }
  return settled ?? { kind: "none", band: bandOf(account) };
}
