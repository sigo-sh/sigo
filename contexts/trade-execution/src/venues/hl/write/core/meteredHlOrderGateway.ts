import { classifyReject } from "@sigla/perps/server";

import type { HlOrderGateway } from "./hlOrderPorts";

/** 一次真打到 HL 的 `/exchange` 请求（`hl_request` 指标的原料，与 `/info` 同一条）。 */
export interface HlExchangeRequest {
  /** `exchange:<action type>`（如 `exchange:order`）；不含地址 / 币种。 */
  readonly endpoint: string;
  readonly weight: number;
  /** 200 = HL 给了答复（含拒单）；429 = 被限流；0 = 没拿到确定的答复（结果不明）。 */
  readonly status: number;
}

/** 计量口（apps/bot 的 `HlWeightMeter`）：每次调用现造（先确认出口 colo）。 */
export interface HlExchangeMeter {
  record(request: HlExchangeRequest): void;
}

type Outcome = { readonly kind: string; readonly message?: string };

/** HL `/exchange` 权重：`1 + floor(batch_length / 40)`（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits）。计数是整数次数，不是金融值。 */
function weightOf(batchLength: number): number {
  return 1 + (batchLength - (batchLength % 40)) / 40;
}

function statusOf(outcome: Outcome): number {
  if (outcome.kind === "unknown") return 0;
  if (outcome.kind === "rejected" && classifyReject(outcome.message ?? "").kind === "rateLimited")
    return 429;
  return 200;
}

/**
 * 写管线的 `/exchange` 计入 `hl_request`（SIGLA-2041，spec §12 第 8 条）：同一出口 IP 的 REST 权重是 `/info` 与 `/exchange` 合计的，
 * 只计 `/info` 会低估红线。每个 L1 action 一条；确定没发出去（`not_sent`）的不记。
 */
export function meteredHlOrderGateway(
  inner: HlOrderGateway,
  meter: () => Promise<HlExchangeMeter>,
): HlOrderGateway {
  const metered =
    <I, O extends Outcome>(
      type: string,
      batchLength: (input: I) => number,
      call: (input: I) => Promise<O>,
    ) =>
    async (input: I): Promise<O> => {
      const record = async (status: number) =>
        (await meter()).record({
          endpoint: `exchange:${type}`,
          weight: weightOf(batchLength(input)),
          status,
        });
      let outcome: O;
      try {
        outcome = await call(input);
      } catch (error) {
        // 执行网关自己会把失败归成结局；真抛出来就是不知道发没发，按没拿到确定答复记
        await record(0);
        throw error;
      }
      if (outcome.kind !== "not_sent") await record(statusOf(outcome));
      return outcome;
    };
  const single = () => 1;
  return {
    place: metered(
      "order",
      (input) => input.wire.legs.length,
      (input) => inner.place(input),
    ),
    placeOrders: metered(
      "order",
      (input) => input.orders.length,
      (input) => inner.placeOrders(input),
    ),
    cancel: metered(
      "cancel",
      (input) => input.cancels.length,
      (input) => inner.cancel(input),
    ),
    cancelTwap: metered("twapCancel", single, (input) => inner.cancelTwap(input)),
    batchModify: metered(
      "batchModify",
      (input) => input.modifies.length,
      (input) => inner.batchModify(input),
    ),
    placePositionTpsl: metered(
      "order",
      (input) => input.legs.length,
      (input) => inner.placePositionTpsl(input),
    ),
    trailingStop: metered("trailingStop", single, (input) => inner.trailingStop(input)),
    placeTwap: metered("twapOrder", single, (input) => inner.placeTwap(input)),
    updateIsolatedMargin: metered("updateIsolatedMargin", single, (input) =>
      inner.updateIsolatedMargin(input),
    ),
    updateLeverage: metered("updateLeverage", single, (input) => inner.updateLeverage(input)),
  };
}
