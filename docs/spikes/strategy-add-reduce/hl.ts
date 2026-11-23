/* eslint-disable import-x/no-relative-packages -- spike 不进 workspace，解析不到 @sigla/strategy 的门；价格取整直接用产品源码 */
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

import { HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import {
  CancelRequest,
  OrderRequest,
  UpdateLeverageRequest,
} from "@nktkas/hyperliquid/api/exchange";
import { canonicalize, signL1Action } from "@nktkas/hyperliquid/signing";
import BigNumber from "bignumber.js";
import { privateKeyToAccount } from "viem/accounts";

import { roundPriceAgainstUser } from "../../../contexts/strategy/src/domain/ledger/fills";

/* eslint-enable import-x/no-relative-packages -- 产品源码只从这里进 */

// SIG-205 testnet 实测的 HL 侧：只连 testnet、只动一个币（缺省 SOL）、单笔名义约 $12。签名、发 action、读账户、收尾清理。
// 下单与仓位级止盈止损的 wire 口径同 Bot 写管线（HlOrderPipeline / quotePositionTpsl），见 SIG-199 的 strategy-exit-adjust 探针。

const API_URL = "https://api.hyperliquid-testnet.xyz";
const directory = new URL("./", import.meta.url);

export const transport = new HttpTransport({ isTestnet: true, apiUrl: API_URL, timeout: 15_000 });
export const info = new InfoClient({ transport });

export interface Probe {
  readonly coin: string;
  readonly record: (label: string, value: unknown) => void;
  readonly output: string;
  readonly ownedOids: Set<number>;
}

function redact(value: unknown): string {
  return JSON.stringify(value)
    .replace(/(?:0x)?[\da-f]{64}/gi, "<redacted-64-hex>")
    .replace(/0x[\da-f]{40}/gi, "<address>");
}

export function createProbe(mode: string, coin: string): Probe {
  const output = new URL(
    `results/${new Date().toISOString().replaceAll(":", "-")}-${mode}.jsonl`,
    directory,
  );
  return {
    coin,
    output: fileURLToPath(output),
    ownedOids: new Set<number>(),
    record(label, value) {
      mkdirSync(new URL("results/", directory), { recursive: true });
      appendFileSync(output, redact({ time: new Date().toISOString(), label, value }) + "\n");
      process.stdout.write(label + "\n");
    },
  };
}

export interface Market {
  readonly coin: string;
  readonly asset: number;
  readonly szDecimals: number;
  readonly maxLeverage: number;
  readonly mark: string;
}

export async function market(coin: string): Promise<Market> {
  const [meta, contexts] = await info.metaAndAssetCtxs();
  const asset = meta.universe.findIndex((entry) => entry.name === coin);
  const metadata = meta.universe[asset];
  const context = contexts[asset];
  assert(metadata && context && !metadata.isDelisted, "找不到市场");
  return {
    coin,
    asset,
    szDecimals: metadata.szDecimals,
    maxLeverage: metadata.maxLeverage,
    mark: context.markPx,
  };
}

interface ExchangeStatus {
  readonly error?: string;
  readonly resting?: { readonly oid: number };
  readonly filled?: { readonly totalSz: string; readonly avgPx: string; readonly oid: number };
}

export interface ExchangeReply {
  readonly status: string;
  readonly response:
    | string
    | {
        readonly type: string;
        readonly data?: { readonly statuses?: readonly (string | ExchangeStatus)[] };
      };
}

export function credentials() {
  const file =
    process.env["HL_ENV_FILE"] ?? fileURLToPath(new URL("../../../.env.local", directory));
  const key = parseEnv(readFileSync(file, "utf8"))["HL_TESTNET_TEST_PRIVATE_KEY"];
  assert(
    typeof key === "string" && /^0x[\da-f]{64}$/i.test(key),
    "缺少 HL_TESTNET_TEST_PRIVATE_KEY",
  );
  const wallet = privateKeyToAccount(key as `0x${string}`);
  return { wallet, user: wallet.address };
}
export type Credentials = ReturnType<typeof credentials>;

export async function exchange(
  probe: Probe,
  auth: Credentials,
  label: string,
  action: Record<string, unknown>,
): Promise<ExchangeReply> {
  assert(transport.isTestnet && transport.apiUrl === API_URL, "禁止非 testnet 请求");
  const nonce = Date.now();
  const expiresAfter = nonce + 30_000;
  const signature = await signL1Action({
    wallet: auth.wallet,
    action,
    nonce,
    expiresAfter,
    isTestnet: true,
  });
  probe.record(`${label}.request`, { action, nonce, expiresAfter });
  let reply: ExchangeReply;
  try {
    reply = await transport.request<ExchangeReply>("exchange", {
      action,
      nonce,
      signature,
      expiresAfter,
    });
  } catch (error) {
    probe.record(`${label}.transportError`, {
      message: error instanceof Error ? error.message : "?",
    });
    // 回执丢失不代表没执行：等 action 过期再清理
    await delay(Math.max(0, expiresAfter - Date.now()) + 1_500);
    throw new Error("exchange 回执未知，已等过期后转入清理");
  }
  probe.record(`${label}.response`, reply);
  if (typeof reply.response === "object") {
    for (const entry of reply.response.data?.statuses ?? []) {
      if (typeof entry !== "object") continue;
      const oid = entry.resting?.oid ?? entry.filled?.oid;
      if (oid !== undefined) probe.ownedOids.add(oid);
    }
  }
  return reply;
}

/** 回执里每一笔的状态；整单被拒时抛错。 */
export function statusesOf(reply: ExchangeReply): readonly (string | ExchangeStatus)[] {
  assert(reply.status === "ok" && typeof reply.response !== "string", "exchange 拒绝，见回执");
  return reply.response.data?.statuses ?? [];
}

export function accepted(reply: ExchangeReply) {
  const statuses = statusesOf(reply);
  assert(
    statuses.every((entry) => (typeof entry === "string" ? true : entry.error === undefined)),
    "订单被拒，见回执",
  );
  return statuses;
}

export async function snapshot(probe: Probe, user: `0x${string}`, label: string) {
  const [state, spot, openOrders, frontendOpenOrders] = await Promise.all([
    info.clearinghouseState({ user }),
    info.spotClearinghouseState({ user }),
    info.openOrders({ user }),
    info.frontendOpenOrders({ user }),
  ]);
  probe.record(label, { clearinghouseState: state, openOrders, frontendOpenOrders });
  return { state, spot, openOrders, frontendOpenOrders };
}
export type Snapshot = Awaited<ReturnType<typeof snapshot>>;

export const coinPosition = (probe: Probe, value: Snapshot) =>
  value.state.assetPositions.find((entry) => entry.position.coin === probe.coin)?.position;

/** 交易所上该币的仓位级止盈止损：按触发方向分 tp / sl。 */
export function positionTpsl(probe: Probe, value: Snapshot) {
  const orders = value.frontendOpenOrders.filter(
    (order) => order.coin === probe.coin && order.isPositionTpsl,
  );
  for (const order of orders) probe.ownedOids.add(order.oid);
  const role = (orderType: string): "tp" | "sl" =>
    orderType.startsWith("Take Profit") ? "tp" : "sl";
  return orders.map((order) => ({
    oid: order.oid,
    role: role(order.orderType),
    triggerPx: new BigNumber(order.triggerPx).toFixed(),
    orderType: order.orderType,
    sz: order.sz,
  }));
}

export function setIsolatedLeverage(current: Market, leverage: number) {
  return canonicalize(UpdateLeverageRequest.entries.action, {
    type: "updateLeverage",
    asset: current.asset,
    isCross: false,
    leverage,
  });
}

/** IOC 下单（同 Bot 的市价口径：保护价 = mark ± 3% 按 tick 取整）。 */
export function iocOrder(
  current: Market,
  side: "buy" | "sell",
  size: string,
  reduceOnly: boolean,
): Record<string, unknown> {
  const px = roundPriceAgainstUser(
    new BigNumber(current.mark).times(side === "buy" ? "1.03" : "0.97"),
    current.szDecimals,
    side,
  ).toFixed();
  return canonicalize(OrderRequest.entries.action, {
    type: "order",
    orders: [
      {
        a: current.asset,
        b: side === "buy",
        p: px,
        s: size,
        r: reduceOnly,
        t: { limit: { tif: "Ioc" } },
      },
    ],
    grouping: "na",
  });
}

/** Bot 写管线的仓位级止盈止损 wire（`quotePositionTpsl`）：平多 = 卖，触发腿 s "0"、r true、市价触发，保护价 = 触发价 × 0.9 向下取 tick。 */
export function positionTpslOrder(
  current: Market,
  legs: { readonly tp: string | null; readonly sl: string | null },
): Record<string, unknown> {
  const orders = (["tp", "sl"] as const).flatMap((tpsl) => {
    const triggerPx = legs[tpsl];
    if (triggerPx === null) return [];
    const p = roundPriceAgainstUser(
      new BigNumber(triggerPx).times("0.9"),
      current.szDecimals,
      "sell",
    ).toFixed();
    return [
      {
        a: current.asset,
        b: false,
        p,
        s: "0",
        r: true,
        t: { trigger: { isMarket: true, triggerPx, tpsl } },
      },
    ];
  });
  return canonicalize(OrderRequest.entries.action, {
    type: "order",
    orders,
    grouping: "positionTpsl",
  });
}

export function cancelOrders(current: Market, oids: readonly number[]) {
  return canonicalize(CancelRequest.entries.action, {
    type: "cancel",
    cancels: oids.map((oid) => ({ a: current.asset, o: oid })),
  });
}

/** 开实验之前：主账户、该币没有仓位与挂单、可用余额够。返回基线快照。 */
export async function preflight(probe: Probe, auth: Credentials): Promise<Snapshot> {
  const role = await info.userRole({ user: auth.user });
  probe.record("account.role", role);
  assert(role.role === "user", "测试账户应是主账户（signer = master）");
  const abstraction = await info.userAbstraction({ user: auth.user });
  probe.record("account.abstraction", abstraction);
  const baseline = await snapshot(probe, auth.user, "baseline");
  assert(coinPosition(probe, baseline) === undefined, `${probe.coin} 已有仓位，先人工确认`);
  assert(
    !baseline.frontendOpenOrders.some((order) => order.coin === probe.coin),
    `${probe.coin} 已有挂单`,
  );
  const usdc = baseline.spot.balances.find((entry) => entry.coin === "USDC");
  const available =
    abstraction === "unifiedAccount" && usdc !== undefined
      ? new BigNumber(usdc.total).minus(usdc.hold)
      : new BigNumber(baseline.state.withdrawable);
  assert(available.gte(40), "需至少 40 testnet USDC");
  return baseline;
}

/** 共用账户上别的会话可能动同一个币：仓位没了就停，不把后面的断言算成产品问题。 */
export async function requireHeld(probe: Probe, auth: Credentials, label: string) {
  const held = coinPosition(probe, await snapshot(probe, auth.user, `${label}.held`));
  assert(held !== undefined && !new BigNumber(held.szi).isZero(), `${label} 之后仓位不在了`);
  return held;
}

/** 收尾：只撤本实验的单号、只减仓平掉这个币，核对其他仓位与挂单没变。 */
export async function cleanup(probe: Probe, auth: Credentials, baseline: Snapshot) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = await snapshot(probe, auth.user, `cleanup.${attempt}.before`);
    const current = await market(probe.coin);
    const mine = [...before.openOrders, ...before.frontendOpenOrders].filter(
      (order) => order.coin === probe.coin && probe.ownedOids.has(order.oid),
    );
    const oids = [...new Set(mine.map((order) => order.oid))];
    if (oids.length > 0) {
      try {
        accepted(
          await exchange(probe, auth, `cleanup.${attempt}.cancel`, cancelOrders(current, oids)),
        );
      } catch (error) {
        probe.record("cleanup.cancelError", {
          message: error instanceof Error ? error.message : "?",
        });
      }
    }
    const position = coinPosition(probe, before);
    if (position !== undefined && !new BigNumber(position.szi).isZero()) {
      const size = new BigNumber(position.szi).abs().toFixed();
      const side = new BigNumber(position.szi).gt(0) ? "sell" : "buy";
      accepted(
        await exchange(
          probe,
          auth,
          `cleanup.${attempt}.close`,
          iocOrder(current, side, size, true),
        ),
      );
    }
    await delay(1_500);
    const after = await snapshot(probe, auth.user, `cleanup.${attempt}.after`);
    const left =
      coinPosition(probe, after) !== undefined ||
      after.openOrders.some((order) => order.coin === probe.coin) ||
      after.frontendOpenOrders.some((order) => order.coin === probe.coin);
    if (left) continue;
    const others = (value: Snapshot) =>
      value.state.assetPositions
        .filter((entry) => entry.position.coin !== probe.coin)
        .map(({ position }) => ({
          coin: position.coin,
          szi: position.szi,
          entryPx: position.entryPx,
        }));
    assert.deepEqual(others(after), others(baseline), "非实验仓位发生变化");
    assert.deepEqual(
      after.openOrders.filter((order) => order.coin !== probe.coin),
      baseline.openOrders.filter((order) => order.coin !== probe.coin),
      "非实验挂单发生变化",
    );
    probe.record("cleanup.verified", {
      coin: probe.coin,
      position: 0,
      openOrders: 0,
      preserved: others(after),
    });
    return;
  }
  throw new Error("清理未完成，检查最后的 clearinghouseState / openOrders");
}

export { delay, roundPriceAgainstUser as hlPrice };
