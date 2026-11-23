import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { parseEnv } from "node:util";

import { HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import { CancelRequest, OrderRequest } from "@nktkas/hyperliquid/api/exchange";
import { canonicalize, signL1Action } from "@nktkas/hyperliquid/signing";
import BigNumber from "bignumber.js";
import { privateKeyToAccount } from "viem/accounts";

import { assertBudget, decimal, price, redact, retryRead, sizeFor } from "./safety";

const API_URL = "https://api.hyperliquid-testnet.xyz";
const directory = new URL("./", import.meta.url);
export const mode = process.argv[2] ?? "read";
export const coin = process.argv[3] ?? "BTC";
assert(
  [
    "read",
    "account",
    "tpsl",
    "trailing",
    "ioc",
    "ioc-cap",
    "funding",
    "cleanup",
    "self-test",
  ].includes(mode),
  "未知模式",
);
assert(coin === "ETH" || coin === "BTC", "只允许 BTC / ETH");
assert(
  ["read", "self-test"].includes(mode) || coin === "BTC",
  "当前授权只允许 BTC 签名实验，禁止动 ETH",
);
export const ownedOids = new Set<number>(
  process.argv.slice(4).map((oid) => {
    const value = Number(oid);
    assert(Number.isSafeInteger(value) && value > 0, "无效 oid");
    return value;
  }),
);
class ProbeTransport extends HttpTransport {
  override request<T>(
    endpoint: "info" | "exchange" | "explorer",
    payload: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    // 只重试幂等 info；exchange 回执未知时必须等过期后对账。
    return endpoint === "info"
      ? retryRead(() => super.request<T>(endpoint, payload, signal))
      : super.request<T>(endpoint, payload, signal);
  }
}
const transport = new ProbeTransport({ isTestnet: true, apiUrl: API_URL, timeout: 15_000 });
export const info = new InfoClient({ transport });
let interrupted = false;
export const output = new URL(
  `results/${new Date().toISOString().replaceAll(":", "-")}-${mode}.jsonl`,
  directory,
);

export function record(label: string, value: unknown): void {
  mkdirSync(new URL("results/", directory), { recursive: true });
  appendFileSync(output, redact({ time: new Date().toISOString(), label, value }) + "\n");
  process.stdout.write(label + "\n");
}

interface Market {
  asset: number;
  szDecimals: number;
  mark: string;
}

export async function market(): Promise<Market> {
  const [meta, contexts] = await info.metaAndAssetCtxs();
  const asset = meta.universe.findIndex((entry) => entry.name === coin);
  assert(asset >= 0 && contexts[asset], "找不到市场");
  const metadata = meta.universe[asset];
  const context = contexts[asset];
  assert(!metadata.isDelisted && decimal(context.markPx).isPositive(), "市场不可用");
  return { asset, szDecimals: metadata.szDecimals, mark: context.markPx };
}

interface ExchangeReply {
  status: string;
  response:
    | string
    | {
        type: string;
        data?: {
          oid?: number;
          statuses?: Array<
            | string
            | {
                error?: string;
                resting?: { oid: number };
                filled?: { totalSz: string; avgPx: string; oid: number };
              }
          >;
        };
      };
}

export function statuses(reply: ExchangeReply) {
  assert(
    reply.status === "ok" && typeof reply.response !== "string",
    "exchange 拒绝，见脱敏原始回执",
  );
  return reply.response.data?.statuses ?? [];
}

export function requireAccepted(reply: ExchangeReply): void {
  const entries = statuses(reply);
  assert(
    entries.every((entry) =>
      typeof entry === "string"
        ? ["success", "waitingForFill", "waitingForTrigger"].includes(entry)
        : !entry.error,
    ),
    "订单拒绝，见原始回执",
  );
}

function isHex(value: string | undefined, length: number): value is `0x${string}` {
  return typeof value === "string" && value.length === length && /^0x[\da-f]+$/i.test(value);
}

export function credentials() {
  const env = parseEnv(readFileSync(new URL(".env.local", directory), "utf8"));
  const key = env.HL_TESTNET_AGENT_PRIVATE_KEY;
  const user = env.HL_TESTNET_MASTER_ADDRESS;
  assert(isHex(key, 66), "缺少或无效的 HL_TESTNET_AGENT_PRIVATE_KEY");
  assert(isHex(user, 42), "缺少或无效的 HL_TESTNET_MASTER_ADDRESS");
  const wallet = privateKeyToAccount(key);
  return { wallet, user };
}

export type Credentials = ReturnType<typeof credentials>;
type Snapshot = Awaited<ReturnType<typeof snapshot>>;

export async function snapshot(user: `0x${string}`, label: string) {
  const [state, spotState, openOrders, frontendOpenOrders] = await Promise.all([
    info.clearinghouseState({ user }),
    info.spotClearinghouseState({ user }),
    info.openOrders({ user }),
    info.frontendOpenOrders({ user }),
  ]);
  record(label, {
    clearinghouseState: state,
    spotClearinghouseState: spotState,
    openOrders,
    frontendOpenOrders,
  });
  return { state, spotState, openOrders, frontendOpenOrders };
}

export function position(snapshot: Snapshot) {
  return snapshot.state.assetPositions.find((entry) => entry.position.coin === coin)?.position;
}

export function requireEmpty(snapshot: Snapshot): void {
  const currentPosition = position(snapshot);
  assert(!currentPosition || decimal(currentPosition.szi).isZero(), "BTC 仍有仓位");
  assert(
    !snapshot.openOrders.some((entry) => entry.coin === coin) &&
      !snapshot.frontendOpenOrders.some((entry) => entry.coin === coin),
    "BTC 仍有挂单",
  );
}

export async function exchange(
  auth: Credentials,
  label: string,
  action: Record<string, unknown>,
): Promise<ExchangeReply> {
  assert(!interrupted || label.startsWith("cleanup."), "已中断，转入清理");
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
  record(`${label}.request`, { action, nonce, expiresAfter });
  // 不记录 signature、wallet、环境变量或错误对象上的 request。
  let reply: ExchangeReply;
  try {
    reply = await transport.request<ExchangeReply>("exchange", {
      action,
      nonce,
      signature,
      expiresAfter,
    });
  } catch (error) {
    record(`${label}.transportError`, {
      message: error instanceof Error ? error.message : "未知错误",
    });
    // 回执丢失不代表未执行，等 action 过期再对账，避免清理后迟到开仓。
    await delay(Math.max(0, expiresAfter - Date.now()) + 1_500);
    throw new Error("exchange 回执未知，已等过期后转入清理");
  }
  record(`${label}.response`, reply);
  if (typeof reply.response === "object") {
    if (reply.response.data?.oid) ownedOids.add(reply.response.data.oid);
    for (const entry of reply.response.data?.statuses ?? []) {
      if (typeof entry !== "object") continue;
      const oid = entry.resting?.oid ?? entry.filled?.oid;
      if (oid) ownedOids.add(oid);
    }
  }
  return reply;
}

export async function cancel(auth: Credentials, asset: number, oid: number, label: string) {
  const action = canonicalize(CancelRequest.entries.action, {
    type: "cancel",
    cancels: [{ a: asset, o: oid }],
  });
  const reply = await exchange(auth, label, action);
  requireAccepted(reply);
}

export async function ioc(
  auth: Credentials,
  label: string,
  isBuy: boolean,
  size: string,
  reduceOnly: boolean,
  limit?: string,
) {
  const current = await market();
  assertBudget(size, current.mark);
  const px =
    limit === undefined
      ? price(decimal(current.mark).times(isBuy ? "1.03" : "0.97"), current.szDecimals)
      : decimal(limit).toFixed();
  const action = canonicalize(OrderRequest.entries.action, {
    type: "order",
    orders: [
      { a: current.asset, b: isBuy, p: px, s: size, r: reduceOnly, t: { limit: { tif: "Ioc" } } },
    ],
    grouping: "na",
  });
  return exchange(auth, label, action);
}

export async function open(auth: Credentials, label: string) {
  const current = await market();
  const size = sizeFor(current.mark, current.szDecimals);
  const reply = await ioc(auth, label, true, size, false);
  requireAccepted(reply);
  const entry = statuses(reply)[0];
  assert(
    typeof entry === "object" && entry.filled && decimal(entry.filled.totalSz).eq(size),
    "开仓未全成",
  );
  return size;
}

export async function inspectOid(auth: Credentials, oid: number, label: string) {
  record(`${label}.orderStatus`, await info.orderStatus({ user: auth.user, oid }));
  return snapshot(auth.user, label);
}

export async function cleanup(auth: Credentials, baseline: Snapshot): Promise<void> {
  // 只处理当前实验的 BTC；账户原有 ETH 仓位和其他订单不能动。
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = await snapshot(auth.user, `cleanup.${attempt}.before`);
    const [meta] = await info.metaAndAssetCtxs();
    const orders = [
      ...new Map(
        [...before.openOrders, ...before.frontendOpenOrders]
          .filter((entry) => entry.coin === coin && ownedOids.has(entry.oid))
          .map((entry) => [entry.oid, entry]),
      ).values(),
    ];
    for (const order of orders) {
      const asset = meta.universe.findIndex((entry) => entry.name === order.coin);
      try {
        await cancel(auth, asset, order.oid, `cleanup.cancel.${order.oid}`);
      } catch (error) {
        record("cleanup.cancel.error", {
          message: error instanceof Error ? error.message : "未知错误",
        });
      }
    }
    for (const entry of before.state.assetPositions) {
      if (entry.position.coin !== coin || decimal(entry.position.szi).isZero()) continue;
      const current = await market();
      const remaining = decimal(entry.position.szi);
      const size = (
        remaining.abs().times(current.mark).gt("30")
          ? remaining.abs().div("2").decimalPlaces(current.szDecimals, BigNumber.ROUND_DOWN)
          : remaining.abs()
      ).toFixed();
      // reduceOnly 清理残余时也遵守单笔 $10–$30；不足 $10 则报告并交协调者处置。
      const reply = await ioc(auth, `cleanup.close.${attempt}`, remaining.isNegative(), size, true);
      requireAccepted(reply);
    }
    await delay(1_500);
    const after = await snapshot(auth.user, `cleanup.${attempt}.after`);
    if (
      !position(after) &&
      !after.openOrders.some((entry) => entry.coin === coin) &&
      !after.frontendOpenOrders.some((entry) => entry.coin === coin)
    ) {
      requireEmpty(after);
      const others = (value: Snapshot) =>
        value.state.assetPositions
          .filter((entry) => entry.position.coin !== coin)
          .map(({ position: entry }) => ({
            coin: entry.coin,
            szi: entry.szi,
            entryPx: entry.entryPx,
            leverage: entry.leverage,
          }));
      assert.deepEqual(others(after), others(baseline), "非实验仓位发生变化");
      assert.deepEqual(
        after.openOrders.filter((entry) => entry.coin !== coin),
        baseline.openOrders.filter((entry) => entry.coin !== coin),
        "非实验挂单发生变化",
      );
      record("cleanup.verified", {
        coin,
        positions: 0,
        openOrders: 0,
        frontendOpenOrders: 0,
        preservedPositions: others(after),
      });
      return;
    }
  }
  throw new Error("清理未完成，必须检查最后 clearinghouseState / openOrders");
}

export function stop() {
  interrupted = true;
}
export function requireRunning() {
  assert(!interrupted, "已中断，转入清理");
}
