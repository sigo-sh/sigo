/**
 * Spike（SIGLA-2194）：一个 HL `order` action（grouping `na`）能否同时含 perp 与 spot 单，逐笔 `statuses` 什么形态。
 *
 * 官方口径（未写明能否混合）：
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-an-order
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/asset-ids
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/trading/builder-codes
 *
 * testnet only。master 私钥从 ENV_FILE 的 DEV_WALLET_PK 读，不经 shell、不打印。
 * 只挂远离盘口（买价 = 参考价 × 0.8）的 Gtc 限价买单，不会成交；实验 oid 全部在 finally 撤掉。
 *
 * 运行（同 hl-named-agent-fourth-approve：拷进 packages/shared-kernel 借它的 SDK 依赖，跑完删掉拷贝）：
 *   cp docs/spikes/hl-mixed-perp-spot-order/probe.mts packages/shared-kernel/.spike-mixed-order.mts
 *   cd packages/shared-kernel
 *   MODE=read|run ENV_FILE=../../apps/web/.env.local OUT=../../docs/spikes/hl-mixed-perp-spot-order/result.json \
 *     pnpm exec tsx .spike-mixed-order.mts
 */
import { readFileSync, writeFileSync } from "node:fs";

import { ApiRequestError, ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import BigNumber from "bignumber.js";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const PERP_COIN = "BTC";
const NOTIONAL_USD = "11";
const BUILDER = { b: "0x1924b8561eef20e70ede628a296175d358be80e5", f: 50 } as const;

const transport = new HttpTransport({ isTestnet: true });
const info = new InfoClient({ transport });
const line = readFileSync(process.env.ENV_FILE ?? "", "utf8")
  .split("\n")
  .find((l) => l.startsWith("DEV_WALLET_PK="));
if (!line) throw new Error("DEV_WALLET_PK missing");
const master = privateKeyToAccount(line.slice("DEV_WALLET_PK=".length).trim() as Hex);
const ex = new ExchangeClient({ wallet: master, transport, signatureChainId: "0x66eee" });
const user = master.address;

const log: unknown[] = [];
function record(step: string, data: unknown) {
  const entry = { at: new Date().toISOString(), step, data };
  log.push(entry);
  console.log(JSON.stringify(entry));
}

/** HL 价格：≤ 5 位有效数字，且小数位 ≤ maxDecimals - szDecimals（perp 6 / spot 8）。整数价恒合法。 */
function formatPx(raw: BigNumber, maxDecimals: number, szDecimals: number): string {
  const sig = new BigNumber(raw.toPrecision(5, BigNumber.ROUND_DOWN));
  return sig.decimalPlaces(maxDecimals - szDecimals, BigNumber.ROUND_DOWN).toFixed();
}

function sizeFor(notional: BigNumber.Value, px: string, szDecimals: number): string {
  return new BigNumber(notional).div(px).decimalPlaces(szDecimals, BigNumber.ROUND_UP).toFixed();
}

type Leg = { label: string; a: number; p: string; s: string; coin: string };

async function markets() {
  const [perpMeta, perpCtxs] = await info.metaAndAssetCtxs();
  const perpIndex = perpMeta.universe.findIndex((u) => u.name === PERP_COIN);
  if (perpIndex < 0) throw new Error(`${PERP_COIN} missing`);
  const perpMark = new BigNumber(perpCtxs[perpIndex]!.markPx);
  const perpSz = perpMeta.universe[perpIndex]!.szDecimals;

  const [spotMeta, spotCtxs] = await info.spotMetaAndAssetCtxs();
  // 钉 PURR/USDC（官方 asset-id 文档的示例对，asset = 10000 + 0）
  const spotIndex = spotMeta.universe.findIndex((pair) => pair.name === "PURR/USDC");
  if (spotIndex < 0) throw new Error("PURR/USDC missing");
  const spot = { pair: spotMeta.universe[spotIndex]!, ctx: spotCtxs[spotIndex]! };
  const baseToken = spotMeta.tokens.find((t) => t.index === spot.pair.tokens[0])!;
  const spotMid = new BigNumber(spot.ctx.midPx!);

  const perpPx = formatPx(perpMark.times("0.8"), 6, perpSz);
  const spotPx = formatPx(spotMid.times("0.8"), 8, baseToken.szDecimals);
  const perp: Leg = {
    label: `perp ${PERP_COIN}`,
    a: perpIndex,
    p: perpPx,
    s: sizeFor(NOTIONAL_USD, perpPx, perpSz),
    coin: PERP_COIN,
  };
  const spotLeg: Leg = {
    label: `spot ${spot.pair.name} (${baseToken.name}/USDC)`,
    a: 10000 + spot.pair.index,
    p: spotPx,
    s: sizeFor(NOTIONAL_USD, spotPx, baseToken.szDecimals),
    coin: spot.pair.name,
  };
  // 低于 $10 最小名义的现货单：用于观察「同一 action 里一笔非法」是否连坐另一笔
  const tinySpot: Leg = {
    ...spotLeg,
    label: `${spotLeg.label} below-min`,
    s: sizeFor("3", spotPx, baseToken.szDecimals),
  };
  // 预算：有效腿 $10–$30，below-min 腿 < $10
  for (const leg of [perp, spotLeg]) {
    const n = new BigNumber(leg.s).times(leg.p);
    if (n.lt(10) || n.gt(30)) throw new Error(`${leg.label} notional ${n.toFixed()} out of budget`);
  }
  if (new BigNumber(tinySpot.s).times(tinySpot.p).gte(10))
    throw new Error("tinySpot not below min");
  record("markets", {
    perp: { ...perp, mark: perpMark.toFixed(), szDecimals: perpSz },
    spot: { ...spotLeg, mid: spotMid.toFixed(), szDecimals: baseToken.szDecimals },
    tinySpot,
  });
  return { perp, spot: spotLeg, tinySpot };
}

async function snapshot(step: string) {
  const [abstraction, role, perp, spot, open, maxFee] = await Promise.all([
    info.userAbstraction({ user }).catch((e: unknown) => `err: ${String(e)}`),
    info.userRole({ user }),
    info.clearinghouseState({ user }),
    info.spotClearinghouseState({ user }),
    info.frontendOpenOrders({ user }),
    info.maxBuilderFee({ user, builder: BUILDER.b }),
  ]);
  record(step, {
    user,
    abstraction,
    role,
    positions: perp.assetPositions.map((p) => ({
      coin: p.position.coin,
      szi: p.position.szi,
      entryPx: p.position.entryPx,
      leverage: p.position.leverage,
    })),
    withdrawable: perp.withdrawable,
    spotBalances: spot.balances.filter((b) => new BigNumber(b.total).gt(0)),
    openOrders: open.map((o) => ({
      coin: o.coin,
      oid: o.oid,
      side: o.side,
      limitPx: o.limitPx,
      sz: o.sz,
    })),
    maxBuilderFee: maxFee,
  });
  return { open, maxFee };
}

const owned: { a: number; o: number }[] = [];

async function place(step: string, legs: Leg[], builder: boolean) {
  const orders = legs.map((leg) => ({
    a: leg.a,
    b: true,
    p: leg.p,
    s: leg.s,
    r: false,
    t: { limit: { tif: "Gtc" as const } },
  }));
  const request = { orders, grouping: "na" as const, ...(builder ? { builder: BUILDER } : {}) };
  let response: unknown;
  try {
    response = await ex.order(request);
  } catch (error) {
    // SDK 在任一笔 status 为 error 时整体抛错，原始回包在 `response` 上
    if (!(error instanceof ApiRequestError)) throw error;
    response = error.response;
  }
  record(step, { legs: legs.map((l) => l.label), request, response });
  const statuses =
    (response as { response?: { data?: { statuses?: unknown[] } } })?.response?.data?.statuses ??
    [];
  statuses.forEach((s, i) => {
    const oid =
      (s as { resting?: { oid: number } }).resting?.oid ??
      (s as { filled?: { oid: number } }).filled?.oid;
    if (typeof oid === "number") owned.push({ a: legs[i]!.a, o: oid });
  });
  return statuses;
}

async function cancelOwned(step: string) {
  if (owned.length === 0) return;
  const cancels = owned.splice(0);
  let response: unknown;
  try {
    response = await ex.cancel({ cancels });
  } catch (error) {
    if (!(error instanceof ApiRequestError)) throw error;
    response = error.response;
  }
  record(step, { cancels, response });
}

async function run() {
  const before = await snapshot("before");
  const builder = new BigNumber(before.maxFee).gte(BUILDER.f);
  record("builderApproved", {
    maxBuilderFee: before.maxFee,
    required: BUILDER.f,
    useBuilder: builder,
  });
  const { perp, spot, tinySpot } = await markets();
  try {
    await place("A.perpThenSpot", [perp, spot], builder);
    await place("B.spotThenPerp", [spot, perp], builder);
    await place("C.perpPlusInvalidSpot", [perp, tinySpot], builder);
    await place("D.withoutBuilder", [perp, spot], false);
    await snapshot("afterPlace");
    // 一个 cancel action 同时撤 perp 与 spot 的 oid
    await cancelOwned("E.mixedCancel");
  } finally {
    await cancelOwned("cleanup");
    const after = await snapshot("after");
    const leftover = after.open.filter((o) => o.coin === perp.coin || o.coin === spot.coin);
    record("leftover", leftover);
  }
}

const mode = process.env.MODE ?? "read";
try {
  if (mode === "read") {
    await snapshot("read");
    await markets();
  } else if (mode === "run") {
    await run();
  } else {
    throw new Error(`unknown MODE ${mode}`);
  }
} finally {
  if (process.env.OUT) writeFileSync(process.env.OUT, `${JSON.stringify(log, null, 2)}\n`);
}
