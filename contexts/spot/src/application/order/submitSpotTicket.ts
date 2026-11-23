import BigNumber from "bignumber.js";

import type { UnresolvedAttemptLedger } from "@sigla/account";
import { runTrackedWrite, settleTradingWrite } from "@sigla/account/server";
import { chaseOrphanCloidOf, type ChaseRunner } from "@sigla/trading-kernel";

import type { SpotMarket } from "../../domain/entities/SpotMarket";
import type { SpotOrderAuthority } from "../../domain/order/SpotOrderAuthority";
import type {
  PlaceSpotOrderResult,
  PlaceSpotScaleResult,
  PlaceSpotTwapResult,
  Side,
  SpotExchangeRepository,
  SubmitTimeInForce,
} from "../../infrastructure/SpotExchangeRepository";
import type { SpotOrderTicketVars } from "./resolveSpotOrderTicket";
import { resolveSpotMarketPrice } from "./SpotOrderAssessment";
import {
  classifySpotOrderReceipt,
  SPOT_WITHHELD_RECHECK,
  type SpotOrderReceipt,
  type SpotPlacementResult,
  type SpotRecheckOutcome,
} from "./spotOrderFeedback";
import { spotTicketWriteTarget } from "./spotUnresolvedAttempt";

export async function submitWithRepository(
  repo: SpotExchangeRepository,
  vars: Exclude<SpotOrderTicketVars, { readonly kind: "chase" }>,
): Promise<PlaceSpotOrderResult | PlaceSpotScaleResult | PlaceSpotTwapResult> {
  if (vars.kind === "twap") {
    return repo.submitTwap(vars.market, {
      side: vars.side,
      size: vars.size,
      minutes: vars.minutes,
      randomize: vars.randomize,
      ...(vars.trigger ? { trigger: vars.trigger } : {}),
      ...(vars.priceBound ? { priceBound: vars.priceBound } : {}),
    });
  }
  if (vars.kind === "scale") {
    return repo.submitScale(vars.market, {
      side: vars.side,
      size: vars.size,
      startPrice: vars.startPrice,
      endPrice: vars.endPrice,
      totalOrders: vars.totalOrders,
      sizeSkew: vars.sizeSkew,
      tif: vars.tif,
    });
  }
  const price =
    vars.kind === "limit"
      ? vars.price
      : resolveSpotMarketPrice(vars.market, vars.mid, vars.side, vars.slippageBps);
  // 市价单照官方发 `FrontendMarket`（IOC 撮合语义；SIGLA-1081 testnet 两站对拍）。
  const tif: SubmitTimeInForce = vars.kind === "limit" ? vars.tif : "FrontendMarket";
  return repo.submitOrder(vars.market, { side: vars.side, size: vars.size, price, tif });
}

/** 模糊回执只查询原 cloid；不重新构造或重发订单，TWAP 不进入此路径。 */
export async function recoverSpotTicket(
  result: PlaceSpotOrderResult | PlaceSpotScaleResult | PlaceSpotTwapResult,
  read: (cloid: PlaceSpotOrderResult["cloid"]) => Promise<SpotOrderAuthority>,
): Promise<PlaceSpotOrderResult | PlaceSpotScaleResult | PlaceSpotTwapResult> {
  if ("kind" in result && result.kind === "twap") return result;
  const recover = async (order: PlaceSpotOrderResult): Promise<PlaceSpotOrderResult> => {
    if (order.status !== "unknown") return order;
    try {
      const authority = await read(order.cloid);
      if (authority.status === "rejected")
        return { ...order, status: "error", error: authority.reason };
      if (authority.status === "existing" && authority.orderStatus === "open")
        return { ...order, status: "resting", oid: authority.oid };
      if (authority.status === "existing" && authority.orderStatus === "filled")
        return { ...order, status: "filled", oid: authority.oid };
    } catch {
      // 权威查询也失败时保留 unknown，不能把缺证据解释为 rejected。
    }
    return order;
  };
  if ("results" in result) {
    const results = await Promise.all(
      result.results.map(async (order) => ({ ...order, ...(await recover(order)) })),
    );
    const accepted = results.filter(
      (order) => order.status === "resting" || order.status === "filled",
    ).length;
    const outcome = results.some((order) => order.status === "unknown")
      ? "unknown"
      : accepted === results.length
        ? "accepted"
        : accepted === 0
          ? "rejected"
          : "partial";
    return { ...result, results, outcome };
  }
  return recover(result);
}

export interface SpotTicketExecutorInput {
  /** 写口未就绪（signer 缺席）传 undefined ⇒ `notSent`，不发请求。 */
  readonly repo: SpotExchangeRepository | undefined;
  /** 写口未就绪（runner 缺席）传 null ⇒ `notSent`。 */
  readonly runner: Pick<ChaseRunner<SpotMarket>, "start"> | null;
  readonly readAuthority: Parameters<typeof recoverSpotTicket>[1];
  /** 设备侧在线判据（ADR-0187 决策 5）：离线不调写口，直接回 `notSent`。 */
  readonly isOnline: () => boolean;
  /**
   * 当前会话的未决写尝试（ADR-0204 决策 3）：回执 `unknown` 时按票据（市场 × 方向）登记（带原 cloid）；
   * 解除只走显式重查（`recheck`）或用户「我已核实」。缺省 = 不登记。
   */
  readonly unresolved?: UnresolvedAttemptLedger;
}

/** 下单票 runtime 的写侧依赖：提交与对未知单的显式重查。 */
export interface SpotTicketExecutor {
  /** 提交并分类成回执（ADR-0187）：离线 / 写口未就绪 / 抛错都折进回执，不向壳抛。 */
  readonly execute: (vars: SpotOrderTicketVars) => Promise<SpotOrderReceipt>;
  /**
   * 显式重查该票据（市场 × 方向）最新一次未知单（ADR-0204 修订）：只按该次尝试登记的原 cloid 回读，
   * 本入口永不重新下单；得出结论只结案这一次尝试。无可重查（写口缺席 / 无未决 / 无 cloid）⇒ `withheld`。
   */
  readonly recheck: (
    market: Pick<SpotMarket, "wsCoin" | "baseDisplayName">,
    side: Side,
  ) => Promise<SpotRecheckOutcome>;
}

/** 回包里可查询的订单身份（TWAP 无 cloid）。 */
function cloidsOf(result: SpotPlacementResult): ReadonlyArray<PlaceSpotOrderResult["cloid"]> {
  if ("kind" in result && result.kind === "twap") return [];
  if ("results" in result) return result.results.map(({ cloid }) => cloid);
  return [result.cloid];
}

/** 只凭 cloid 重建待回读的未知回包：单腿 = 单笔；多腿 = Scale（分类只读腿状态与计数）。 */
function unknownPlacementOf(
  cloids: ReadonlyArray<PlaceSpotOrderResult["cloid"]>,
): PlaceSpotOrderResult | PlaceSpotScaleResult {
  const [first] = cloids;
  if (cloids.length === 1 && first !== undefined) return { cloid: first, status: "unknown" };
  return {
    kind: "scale",
    outcome: "unknown",
    results: cloids.map((cloid, index) => ({
      index,
      cloid,
      price: "",
      size: "",
      status: "unknown" as const,
    })),
  };
}

/**
 * 现货下单提交编排（ADR-0187 决策 1 / 5，ADR-0215）：仪式（预检 / 失败三分 / 签名者 / 未决登记 /
 * Chase 孤儿腿）归 account `runTrackedWrite`；本 module 只交 spot 的提交、分类器与显式重查。回执
 * `unknown`（含 spot.unknown / scaleUnknown / twapUnknown）即登记该票据（带原 cloid）；不传 `readBack`
 * ——表单还留着同一笔，后台静默解锁再点一次就是重复下单（ADR-0204 修订）。
 */
export function createSpotTicketExecutor(input: SpotTicketExecutorInput): SpotTicketExecutor {
  const execute = (vars: SpotOrderTicketVars): Promise<SpotOrderReceipt> => {
    const order = { side: vars.side, coin: vars.market.baseDisplayName };
    const { repo, unresolved } = input;
    const tracked = {
      isOnline: input.isOnline,
      ...(unresolved
        ? {
            unresolved: {
              ledger: unresolved,
              target: spotTicketWriteTarget(vars.market, vars.side),
            },
          }
        : {}),
    };
    // 签名者读 repo（chase 腿同一 agent 签名）。
    const signer = repo ? { signerAddress: () => repo.signerAddress() } : {};
    if (vars.kind === "chase") {
      const { runner } = input;
      return runTrackedWrite({
        ...tracked,
        writer: runner ? { runner, ...signer } : undefined,
        submit: (writer) =>
          writer.runner.start({
            market: vars.market,
            side: vars.side,
            size: vars.size,
            reduceOnly: vars.reduceOnly,
            boundaryPrice: vars.boundaryPrice === null ? null : new BigNumber(vars.boundaryPrice),
          }),
        classify: (settlement) =>
          classifySpotOrderReceipt(
            order,
            settlement.kind === "outcome"
              ? { kind: "chaseStarted", chaseId: settlement.outcome }
              : settlement,
          ),
        orphanCloidOf: chaseOrphanCloidOf,
      });
    }
    return runTrackedWrite({
      ...tracked,
      writer: repo,
      submit: async (writer): Promise<SpotPlacementResult> =>
        recoverSpotTicket(await submitWithRepository(writer, vars), input.readAuthority),
      classify: (settlement) => classifySpotOrderReceipt(order, settlement),
      cloidsOf,
    });
  };
  const recheck: SpotTicketExecutor["recheck"] = async (market, side) => {
    const { repo, unresolved } = input;
    const attempt = unresolved?.latestAttempt(spotTicketWriteTarget(market, side));
    if (!repo || attempt === undefined || attempt.cloids.length === 0) return SPOT_WITHHELD_RECHECK;
    // `recoverSpotTicket` 自己吞掉读失败（保留 unknown）：缺证据不解释成拒单。
    const settlement = await settleTradingWrite(repo, () =>
      recoverSpotTicket(unknownPlacementOf(attempt.cloids), input.readAuthority),
    );
    const receipt = classifySpotOrderReceipt({ side, coin: market.baseDisplayName }, settlement);
    // 只结案这一次尝试：重查在途时同一目标又登记的更新尝试不受影响。
    if (receipt.status !== "unknown") attempt.conclude();
    return receipt;
  };
  return { execute, recheck };
}
