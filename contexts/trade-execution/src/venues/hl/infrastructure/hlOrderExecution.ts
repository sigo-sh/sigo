import { builderFeeField, type BuilderFeeField, type BuilderFeeVenue } from "@sigla/account/server";
import type { ToolNetwork } from "@sigla/agent-tooling";
import {
  classifyL1ActionFailure,
  createExchangeClient,
  createL1ActionDispatcher,
  interpretHlOrderStatus,
  NetworkConfig,
  parseTwapOrderResponse,
  readHlOrderStatuses,
  type HlOrderStatus,
  type SigningWallet,
} from "@sigla/shared-kernel/server";

import type { DelegateAccount } from "../../../infrastructure/crypto/delegationKeyCustody";
import type {
  HlCancelOutcome,
  HlDefaultOutcome,
  HlOrderGateway,
  HlPlaceOutcome,
  HlTrailingStopOutcome,
  HlTwapOutcome,
} from "../write/core/hlOrderPorts";

// HL `order` / `cancel` / `twapCancel` action 的执行适配器（SIGLA-1832 / 1836，ADR-0218 §1 第 5 段 / ADR-0217 §3）：委托账户在 DO 内存里签 L1 action，经 kernel
// 的 SDK 封装（`createExchangeClient`）POST `/exchange`，builder 字段走 account `builderFeeField` 单点（ADR-0323 §4，不是入参）。回执逐腿
// 用 kernel `interpretHlOrderStatus` 解读，失败三分用 `classifyL1ActionFailure`——与 App 下单同一语义。
// 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order ·
// https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets（agent 签 L1 action，nonce 取毫秒时间戳）

/** viem 本地账户 → kernel 签名钱包形状（只转 EIP-712 四要素，不把账户本身交出去）。 */
function walletOf(account: DelegateAccount, chainId: number): SigningWallet {
  return {
    signTypedData: ({ domain, types, primaryType, message }) =>
      account.signTypedData({ domain, types, primaryType, message }),
    getAddresses: () => Promise.resolve([account.address]),
    getChainId: () => Promise.resolve(chainId),
  };
}

/**
 * asset id → builder 策略的 venue（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/asset-ids）：
 * perp `< 10000`、HIP-3 perp `100000 + dex*10000 + i`、spot `10000 + i`、outcome `1e8 + …`（HIP-4）。
 */
function venueOfAsset(asset: number): BuilderFeeVenue {
  if (asset >= 100_000_000) return "outcome";
  if (asset >= 100_000) return "perp";
  if (asset >= 10_000) return "spot";
  return "perp";
}

type BuilderParam =
  | { readonly ok: true; readonly param: { readonly builder?: BuilderFeeField } }
  | { readonly ok: false; readonly message: string };

/**
 * `order` action 的 builder 参数（策略判不带时省略字段）。一个 action 只有一个 builder 字段，所以批内各笔必须落在同一
 * builder 策略上：同一 venue（HL 本也拒绝 perp / spot 混批，SIGLA-2194）；outcome 买单不带、卖单带，故 outcome 批还须同方向。
 * 不满足即在发出前拒绝，不按首笔静默套用。
 */
function builderOf(
  config: NetworkConfig,
  legs: ReadonlyArray<{ readonly asset: number; readonly isBuy: boolean }>,
): BuilderParam {
  const first = legs[0];
  if (first === undefined) return { ok: true, param: {} };
  const venue = venueOfAsset(first.asset);
  if (legs.some((leg) => venueOfAsset(leg.asset) !== venue)) {
    return {
      ok: false,
      message:
        "one order action carries a single builder field: all orders must be on the same venue (perp / spot / outcome)",
    };
  }
  if (venue === "outcome" && legs.some((leg) => leg.isBuy !== first.isBuy)) {
    return {
      ok: false,
      message:
        "outcome orders in one action must share a side: builder fee applies to sells only, and one action carries a single builder field",
    };
  }
  const builder = builderFeeField(config, { venue, side: first.isBuy ? "buy" : "sell" });
  return { ok: true, param: builder ? { builder } : {} };
}

export function createHlOrderGateway(): HlOrderGateway {
  const clientOf = (account: DelegateAccount, network: ToolNetwork, nonce: number) => {
    const config = networkConfigOf(network);
    return {
      config,
      client: createExchangeClient(config, {
        wallet: walletOf(account, config.getChainId()),
        nonceManager: () => nonce,
      }),
    };
  };
  return {
    async place({ account, network, wire, cloid, nonce }) {
      const { config, client } = clientOf(account, network, nonce);
      const builder = builderOf(
        config,
        wire.legs.map((leg) => ({ asset: wire.asset, isBuy: leg.isBuy })),
      );
      if (!builder.ok) return { kind: "rejected", message: builder.message };
      try {
        const response = await client.order({
          orders: wire.legs.map((leg, index) => ({
            a: wire.asset,
            b: leg.isBuy,
            p: leg.px,
            s: leg.sz,
            r: leg.reduceOnly,
            t: leg.type,
            // 只给主单单号：执行账本与回读都按它（TP / SL 腿随主单走）
            ...(index === 0 ? { c: cloid } : {}),
          })),
          grouping: wire.grouping,
          ...builder.param,
        });
        return statusesOf(response.response.data.statuses);
      } catch (error) {
        return failureOf(error);
      }
    },
    // 批量下单（SIGLA-2209）：一个 action、grouping `na`、每笔各带 cloid；builder 同单笔下单按网络注入
    async placeOrders({ account, network, orders, nonce }) {
      const { config, client } = clientOf(account, network, nonce);
      const builder = builderOf(
        config,
        orders.map(({ asset, leg }) => ({ asset, isBuy: leg.isBuy })),
      );
      if (!builder.ok) return { kind: "rejected", message: builder.message };
      try {
        const response = await client.order({
          orders: orders.map(({ asset, leg, cloid }) => ({
            a: asset,
            b: leg.isBuy,
            p: leg.px,
            s: leg.sz,
            r: leg.reduceOnly,
            t: leg.type,
            c: cloid,
          })),
          grouping: "na",
          ...builder.param,
        });
        return statusesOf(response.response.data.statuses);
      } catch (error) {
        return failureOf(error);
      }
    },
    // 撤单不带 builder（builder 只在 order 上）；不带 `f`（fast 对触发单会拒，文档要求 false 时省略）。
    async cancel({ account, network, cancels, nonce }) {
      const { client } = clientOf(account, network, nonce);
      try {
        const response = await client.cancel({
          cancels: cancels.map(({ asset, oid }) => ({ a: asset, o: oid })),
        });
        return cancelStatusesOf(response.response.data.statuses);
      } catch (error) {
        return cancelFailureOf(error);
      }
    },
    // 改单（SIGLA-1837）：一律 batchModify（单笔 modify 成功只回 default、拿不到新 oid），不带 `a`（always_place）。协议没有
    // builder 字段：改后的新单不带 builder fee（HL 设计如此，非入参）。
    async batchModify({ account, network, modifies, nonce }) {
      const { client } = clientOf(account, network, nonce);
      try {
        const response = await client.batchModify({
          modifies: modifies.map(({ oid, order }) => ({ oid, order: { ...order } })),
        });
        return statusesOf(response.response.data.statuses);
      } catch (error) {
        return failureOf(error);
      }
    },
    async placePositionTpsl({ account, network, asset, legs, nonce }) {
      const { config, client } = clientOf(account, network, nonce);
      const builder = builderOf(
        config,
        legs.map((leg) => ({ asset, isBuy: leg.isBuy })),
      );
      if (!builder.ok) return { kind: "rejected", message: builder.message };
      try {
        const response = await client.order({
          orders: legs.map((leg) => ({
            a: asset,
            b: leg.isBuy,
            p: leg.px,
            s: leg.sz,
            r: leg.reduceOnly,
            t: leg.type,
            c: leg.cloid,
          })),
          grouping: "positionTpsl",
          ...builder.param,
        });
        return statusesOf(response.response.data.statuses);
      } catch (error) {
        return failureOf(error);
      }
    },
    // 🔴 键序即签名的一部分（msgpack 按 insertion order）：照官方文档 / 官方 bundle 构造器
    // `{type, asset, isBuy, sz, reduceOnly, retracement, activationPx}`，与 perps `PerpsOrderSubmissionWriter` 同一份顺序，不要重排。
    async trailingStop({ account, network, wire, nonce }) {
      const config = networkConfigOf(network);
      const dispatcher = createL1ActionDispatcher({
        network: config,
        wallet: walletOf(account, config.getChainId()),
        nonceManager: () => nonce,
      });
      try {
        const response = await dispatcher.dispatch({
          type: "trailingStop",
          asset: wire.asset,
          isBuy: wire.isBuy,
          sz: wire.sz,
          reduceOnly: wire.reduceOnly,
          retracement: wire.retracement,
          activationPx: wire.activationPx,
        });
        return trailingStopOutcomeOf(response);
      } catch (error) {
        switch (classifyL1ActionFailure(error)) {
          case "preDispatch":
            return { kind: "not_sent" };
          case "rejected":
            return { kind: "rejected", message: rejectionText(undefined, error) };
          case "ambiguous":
            return { kind: "unknown" };
        }
      }
    },
    // TWAP（SIGLA-1838）：键序照 kernel / perps / spot 同一份 `{type, twap: {a, b, s, r, m, t}}`（msgpack 按 insertion order 进签名），
    // 不经 SDK `twapOrder`（其 schema 的 m ≤ 1440 已过期，HL 实收 10080）。回执解析用 kernel `parseTwapOrderResponse`。
    async placeTwap({ account, network, wire, nonce }) {
      const config = networkConfigOf(network);
      const dispatcher = createL1ActionDispatcher({
        network: config,
        wallet: walletOf(account, config.getChainId()),
        nonceManager: () => nonce,
      });
      try {
        const twapId = parseTwapOrderResponse(
          await dispatcher.dispatch({
            type: "twapOrder",
            twap: {
              a: wire.asset,
              b: wire.isBuy,
              s: wire.sz,
              r: wire.reduceOnly,
              m: wire.minutes,
              t: wire.randomize,
            },
          }),
        );
        return { kind: "running", twapId } satisfies HlTwapOutcome;
      } catch (error) {
        return defaultFailureOf(error);
      }
    },
    async updateIsolatedMargin({ account, network, asset, isBuy, ntli, nonce }) {
      const { client } = clientOf(account, network, nonce);
      const amount = safeIntegerOf(ntli);
      if (amount === null) return { kind: "not_sent" };
      try {
        await client.updateIsolatedMargin({ asset, isBuy, ntli: amount });
        return { kind: "ok" };
      } catch (error) {
        return defaultFailureOf(error);
      }
    },
    async updateLeverage({ account, network, asset, isCross, leverage, nonce }) {
      const { client } = clientOf(account, network, nonce);
      try {
        await client.updateLeverage({ asset, isCross, leverage });
        return { kind: "ok" };
      } catch (error) {
        return defaultFailureOf(error);
      }
    },
    async cancelTwap({ account, network, asset, twapId, nonce }) {
      const { client } = clientOf(account, network, nonce);
      try {
        const response = await client.twapCancel({ a: asset, t: twapId });
        return cancelStatusesOf([response.response.data.status]);
      } catch (error) {
        return cancelFailureOf(error);
      }
    },
  };
}

/** 撤单逐笔回执：`"success"` / `{ error }`；其它形状记 null（结论交给回读）。 */
function cancelStatusesOf(raw: ReadonlyArray<unknown>): HlCancelOutcome {
  return {
    kind: "statuses",
    statuses: raw.map((status) => {
      if (status === "success") return { kind: "success" as const };
      if (
        typeof status === "object" &&
        status !== null &&
        typeof (status as { error?: unknown }).error === "string"
      )
        return { kind: "error" as const, message: (status as { error: string }).error };
      return null;
    }),
  };
}

/**
 * SDK 对含 error 项的回执也抛 `ApiRequestError`，逐笔回执仍在 `error.response`：`cancel` 是 `data.statuses[]`，`twapCancel` 是
 * `data.status`。其余按 kernel 三分。
 */
function cancelFailureOf(error: unknown): HlCancelOutcome {
  const body =
    typeof error === "object" && error !== null
      ? (error as { response?: unknown }).response
      : undefined;
  const statuses = readHlOrderStatuses(body);
  if (statuses !== undefined) return cancelStatusesOf(statuses);
  const single = singleStatusOf(body);
  if (single !== undefined) return cancelStatusesOf([single]);
  switch (classifyL1ActionFailure(error)) {
    case "preDispatch":
      return { kind: "not_sent" };
    case "rejected":
      return { kind: "rejected", message: rejectionText(body, error) };
    case "ambiguous":
      return { kind: "unknown" };
  }
}

function singleStatusOf(body: unknown): unknown {
  if (typeof body !== "object" || body === null) return undefined;
  const response = (body as { response?: unknown }).response;
  if (typeof response !== "object" || response === null) return undefined;
  const data = (response as { data?: unknown }).data;
  if (typeof data !== "object" || data === null || !("status" in data)) return undefined;
  return data.status;
}

function networkConfigOf(network: ToolNetwork): NetworkConfig {
  const config = new NetworkConfig(null);
  config.lockNetwork(network);
  return config;
}

function statusesOf(raw: ReadonlyArray<unknown>): HlPlaceOutcome {
  return {
    kind: "statuses",
    statuses: raw.map((status): HlOrderStatus => interpretHlOrderStatus(status)),
  };
}

/**
 * SDK 遇到含 error 腿的 bulk ack 会抛 `ApiRequestError`，逐腿 statuses 仍在 `error.response`；整单被拒（`status: "err"`）给原句。
 * 其余按 kernel 三分：确定没发出 / 明确拒绝 / 结果未知（不得重发）。
 */
function failureOf(error: unknown): HlPlaceOutcome {
  const body =
    typeof error === "object" && error !== null
      ? (error as { response?: unknown }).response
      : undefined;
  const statuses = readHlOrderStatuses(body);
  if (statuses !== undefined) return statusesOf(statuses);
  switch (classifyL1ActionFailure(error)) {
    case "preDispatch":
      return { kind: "not_sent" };
    case "rejected":
      return { kind: "rejected", message: rejectionText(body, error) };
    case "ambiguous":
      return { kind: "unknown" };
  }
}

function rejectionText(body: unknown, error: unknown): string {
  if (typeof body === "object" && body !== null) {
    const response = (body as { response?: unknown }).response;
    if (typeof response === "string") return response;
  }
  return error instanceof Error ? error.message : "order rejected";
}

/**
 * `trailingStop` 回执（实测）：受理 `{"status":"ok","response":{"type":"trailingStop","data":{"oid":…}}}`；拒绝
 * `{"status":"err","response":"Order has zero size."}`。`ok` 信封里的 error 形状未实测，按 order / twapOrder 的形状都认；认不出 = 未知。
 */
function trailingStopOutcomeOf(body: unknown): HlTrailingStopOutcome {
  if (typeof body !== "object" || body === null) return { kind: "unknown" };
  const { status, response } = body as { status?: unknown; response?: unknown };
  if (status === "err" && typeof response === "string")
    return { kind: "rejected", message: response };
  if (status !== "ok" || typeof response !== "object" || response === null)
    return { kind: "unknown" };
  const data = (response as { data?: unknown }).data;
  if (typeof data !== "object" || data === null) return { kind: "unknown" };
  const record = data as { oid?: unknown; error?: unknown; status?: unknown };
  if (typeof record.oid === "number") return { kind: "placed", oid: record.oid };
  if (typeof record.error === "string") return { kind: "rejected", message: record.error };
  if (
    typeof record.status === "object" &&
    record.status !== null &&
    typeof (record.status as { error?: unknown }).error === "string"
  )
    return { kind: "rejected", message: (record.status as { error: string }).error };
  return { kind: "unknown" };
}

/** `ntli` 十进制串 → SDK 要的安全整数（非整数 / 越界 / 0 = 不发）。整数微 USDC 是 wire 计数单位，算术已在 domain 的 BigNumber 里做完。 */
function safeIntegerOf(value: string): number | null {
  if (!/^-?[1-9]\d*$/.test(value)) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/** 设置类 action / TWAP 的失败三分（HL 拒单原句保留：`{status:"err", response:"<原句>"}` 或 `data.status.error`）。 */
function defaultFailureOf(
  error: unknown,
): Extract<HlDefaultOutcome, { kind: "rejected" | "not_sent" | "unknown" }> {
  const body =
    typeof error === "object" && error !== null
      ? (error as { response?: unknown }).response
      : undefined;
  switch (classifyL1ActionFailure(error)) {
    case "preDispatch":
      return { kind: "not_sent" };
    case "rejected":
      return { kind: "rejected", message: rejectionText(body, error) };
    case "ambiguous":
      return { kind: "unknown" };
  }
}
