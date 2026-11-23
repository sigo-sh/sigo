import BigNumber from "bignumber.js";

import {
  executableTakeProfitTiers,
  planTakeProfitTiers,
  tieredExitOf,
  type TakeProfitPlan,
} from "../calculators/takeProfitTiers";
import { toLedger } from "../ledger/bridge";
import { entrySide, exitSide } from "../ledger/exitOrders";
import { roundPriceAgainstUser } from "../ledger/fills";
import type { ExitIntent } from "../signal/dsl";
import type { MarketSpec } from "../value-objects/marketData";
import { LIVE_FLOOR_STOP_ID } from "./floor";
import { activeLiveExits, type LiveLedgerSnapshot } from "./ledger";
import type { LivePlannedAction, LiveSkipped } from "./planner";
import type { LiveWriteOutcome } from "./write";

/**
 * 可供每分钟对账复用：只依赖当前账本声明、市场精度与保底价，不依赖 K 线或收盘求值。保底价（SIGLA-2270，`nextFloorStop`）
 * 并进仓位级止损：和脚本止损取离现价近的（多仓更高、空仓更低），选中保底价时止损归属 {@link LIVE_FLOOR_STOP_ID}。
 */
export function ensureLiveExitOrders(
  ledger: LiveLedgerSnapshot,
  market: MarketSpec,
  floor: string | null = null,
  now = 0,
): { actions: LivePlannedAction[]; skipped: LiveSkipped[]; takeProfitPlan?: TakeProfitPlan } {
  const position = ledger.position;
  if (position === null)
    return { actions: takeProfitWrites(ledger, market, undefined, now), skipped: [] };
  const declarations = activeLiveExits(ledger);
  const side = exitSide(position.direction);
  const price = (value: number) =>
    toLedger(value, { kind: "price", side, szDecimals: market.szDecimals }).toFixed();
  const nearest = (field: "stop" | "limit") => {
    const candidates = declarations.filter((exit) => exit[field] !== null);
    const highest = (field === "stop") === (position.direction === "long");
    return candidates.reduce<ExitIntent | null>((selected, exit) => {
      if (selected === null) return exit;
      const comparison = new BigNumber(price(exit[field]!)).comparedTo(price(selected[field]!));
      return (highest ? comparison === 1 : comparison === -1) ? exit : selected;
    }, null);
  };
  const stop = nearest("stop");
  const tiered = tieredExitOf(declarations, position.entryId);
  const takeProfitPlan = planTakeProfitTiers(
    position,
    tiered,
    ledger.takeProfitPlan,
    market.szDecimals,
  );
  const take = tiered === undefined ? nearest("limit") : null;
  const scriptStop = stop?.stop == null ? null : price(stop.stop);
  // 保底价往现价方向取整（多仓向上、空仓向下）：宁可早一点触发，也不越过回撤上限
  const floorStop =
    floor === null
      ? null
      : roundPriceAgainstUser(
          new BigNumber(floor),
          market.szDecimals,
          entrySide(position.direction),
        ).toFixed();
  // 多仓止损越高越近、空仓越低越近；一样近时用脚本的
  const floorNearer =
    floorStop !== null &&
    (scriptStop === null ||
      new BigNumber(floorStop).comparedTo(scriptStop) === (position.direction === "long" ? 1 : -1));
  const slTriggerPx = floorNearer ? floorStop : scriptStop;
  const slRole = floorNearer ? LIVE_FLOOR_STOP_ID : (stop?.id ?? null);
  const trails = declarations.filter((exit) => exit.trailOffset !== null);
  const trailing = trails.at(-1) ?? null;
  const activation = trailing?.trailPrice == null ? null : price(trailing.trailPrice);
  const actions: LivePlannedAction[] = [];
  const base = { coin: market.coin };
  const tpsl =
    slTriggerPx === null && take === null
      ? null
      : {
          kind: "position_tpsl" as const,
          ...base,
          tpTriggerPx: take?.limit == null ? null : price(take.limit),
          slTriggerPx,
        };
  const trail =
    trailing === null
      ? null
      : {
          kind: "trailing_stop" as const,
          ...base,
          retracementPx: price(trailing.trailOffset!),
          activationPx: activation,
        };
  const roles = { tp: take?.id ?? null, sl: slRole, trailing: trailing?.id ?? null };
  for (const kind of ["tpsl", "trailing"] as const) {
    const action = kind === "tpsl" ? tpsl : trail;
    const identity = [
      position.entryId,
      position.entryTime,
      position.direction,
      ...(kind === "trailing" ? [position.size, roles.trailing] : [roles.tp, roles.sl]),
    ];
    // 签名按声明的价位算：激活价被越过本身不触发重挂（SIG-205）
    const signature = action === null ? null : JSON.stringify([identity, action]);
    if (signature === ledger.protection[kind]) continue;
    const oids = ledger.orders
      .filter((order) =>
        kind === "tpsl"
          ? (order.role === "tp" && order.takeProfitTier === undefined) || order.role === "sl"
          : order.role === "trailing",
      )
      .map((order) => order.oid);
    const intentId =
      (kind === "trailing" ? trailing?.id : (slRole ?? take?.id)) ?? position.entryId;
    // 先挂新的再撤旧的（SIG-199）：HL 上同一仓位的仓位级止盈止损、追踪止损重复下单会并存，先触发的平掉整仓、其余随之
    // reduceOnlyCanceled（docs/spikes/hl-modify-trailing-tpsl/FINDINGS.md）。新的被拒时旧的（含保底止损）还在。
    if (action !== null)
      actions.push({
        action: placedAction(action, ledger.trailingActivated),
        intentId,
        reason: null,
        protection: { kind, signature },
        roles,
      });
    if (oids.length > 0)
      actions.push({
        action: { kind: "cancel", ...base, oids },
        intentId,
        reason: null,
        ...(action === null || signature === null
          ? { protection: { kind, signature } }
          : { afterProtection: { kind, signature } }),
      });
  }
  return {
    actions: [...actions, ...takeProfitWrites(ledger, market, takeProfitPlan, now)],
    ...(takeProfitPlan === undefined ? {} : { takeProfitPlan }),
    skipped: trails
      .slice(0, -1)
      .map((exit) => ({ intentId: exit.id, reason: "superseded_trailing" })),
  };
}

function takeProfitWrites(
  ledger: LiveLedgerSnapshot,
  market: MarketSpec,
  plan: TakeProfitPlan | undefined,
  now: number,
): LivePlannedAction[] {
  const position = ledger.position;
  const orders = ledger.orders.filter((order) => order.takeProfitTier !== undefined);
  const desired = new Map(
    plan === undefined ? [] : executableTakeProfitTiers(plan).map((tier) => [tier.index, tier]),
  );
  const cancels = orders.flatMap((order): LivePlannedAction[] => {
    const leg = order.takeProfitTier!;
    const tier = desired.get(leg.index);
    if (
      tier !== undefined &&
      order.intentId === plan?.id &&
      leg.entryTime === plan.entryTime &&
      leg.triggerPx === tier.price &&
      new BigNumber(order.size ?? "0").minus(order.filledSize ?? "0").eq(tier.size)
    ) {
      desired.delete(tier.index);
      return [];
    }
    return [
      {
        action: { kind: "cancel", coin: market.coin, oids: [order.oid] },
        intentId: order.intentId,
        reason: null,
        cancelTakeProfitTier: true,
      },
    ];
  });
  // 先确认撤单，再按分钟对账后的仓位与成交量补挂，避免新旧定量单同时成交。
  if (cancels.length > 0 || ledger.cancelsUnchecked || position === null || plan === undefined)
    return cancels;
  const reason = activeLiveExits(ledger).find((exit) => exit.id === plan.id)?.reason ?? null;
  return [...desired.values()]
    .filter((tier) => {
      const key = takeProfitRetryKey(
        plan.id,
        {
          entryTime: plan.entryTime,
          index: tier.index,
          triggerPx: tier.price,
        },
        tier.size,
      );
      return (ledger.takeProfitRetryAfter?.[key] ?? 0) <= now;
    })
    .map((tier) => ({
      action: {
        kind: "order",
        coin: market.coin,
        side: exitSide(position.direction),
        size: tier.size,
        type: "ioc",
        limitPx: null,
        triggerPx: tier.price,
        triggerKind: "tp",
        reduceOnly: true,
      },
      intentId: plan.id,
      reason,
      takeProfitTier: { index: tier.index, entryTime: position.entryTime, triggerPx: tier.price },
    }));
}

export function takeProfitRetryKey(
  id: string,
  tier: NonNullable<LivePlannedAction["takeProfitTier"]>,
  size: string,
): string {
  return JSON.stringify([id, tier.entryTime, tier.index, tier.triggerPx, size]);
}

export function takeProfitMinimumRejected(
  write: Pick<LivePlannedAction, "takeProfitTier">,
  outcome: LiveWriteOutcome,
): boolean {
  if (write.takeProfitTier === undefined) return false;
  return outcome.status === "rejected"
    ? outcome.reason === "below_min_notional"
    : outcome.status === "denied" &&
        outcome.reasons.length === 1 &&
        outcome.reasons[0] === "below_min_notional";
}

/**
 * 实际发出的离场单（SIG-205）：追踪止损的激活价已经越过时（`trailingActivated` 记的就是它）不带激活价。加减仓后数量变了要重挂
 * 追踪止损，若照旧带着已越过的激活价，Bot 会以 `price_would_cross` 拒掉（`hlPositionTpsl.ts` 的 `activationAlreadyReached`）；
 * 激活价已满足时下单即激活，与不给等价。
 */
function placedAction(
  action: LivePlannedAction["action"],
  trailingActivated: string | undefined,
): LivePlannedAction["action"] {
  if (action.kind !== "trailing_stop" || action.activationPx === null) return action;
  return action.activationPx === trailingActivated ? { ...action, activationPx: null } : action;
}

/**
 * 当前仓位的追踪止损激活价按 `price`（收盘价）已经越过：多头价 ≥ 激活价、空头价 ≤ 激活价（同 Bot 按 mark 判的口径）。越过了
 * 返回取整后的激活价，供账本记下（`LiveLedger.markTrailingActivated`）；没有追踪止损、没有激活价、还没越过 → null。
 */
export function reachedTrailingActivation(
  ledger: LiveLedgerSnapshot,
  market: MarketSpec,
  price: string,
): string | null {
  const position = ledger.position;
  if (position === null) return null;
  const trailing = activeLiveExits(ledger).findLast((exit) => exit.trailOffset !== null);
  if (trailing?.trailPrice == null) return null;
  const activation = toLedger(trailing.trailPrice, {
    kind: "price",
    side: exitSide(position.direction),
    szDecimals: market.szDecimals,
  });
  const reached = position.direction === "long" ? !activation.gt(price) : !activation.lt(price);
  return reached ? activation.toFixed() : null;
}

/** Bot 以「追踪止损的激活价已越过」拒了这张追踪止损（SIG-205）：下一次不带激活价重挂，这次不算连拒、不推送。 */
export function trailingActivationPassed(
  action: LivePlannedAction["action"],
  outcome: LiveWriteOutcome,
): action is Extract<LivePlannedAction["action"], { kind: "trailing_stop" }> {
  return (
    action.kind === "trailing_stop" &&
    action.activationPx !== null &&
    outcome.status === "denied" &&
    outcome.reasons.includes(PRICE_WOULD_CROSS)
  );
}

/** Bot 报价时触发价会立即成交 / 激活价已越过的拒因（`hlPositionTpsl.ts`）。 */
const PRICE_WOULD_CROSS = "price_would_cross";

/** 这笔撤旧单要等新单挂上（`afterProtection`），而新单还没挂上：不发，留到下一分钟（SIG-199）。 */
export function waitsForReplacement(
  write: Pick<LivePlannedAction, "afterProtection">,
  ledger: LiveLedgerSnapshot,
): boolean {
  const after = write.afterProtection;
  return after !== undefined && ledger.protection[after.kind] !== after.signature;
}
