/**
 * Spike（SIGLA-1838）：bot `hl__place_twap` / `hl__adjust_isolated_margin` / `hl__set_leverage` 落地前的协议空白，testnet 实测。
 *
 * 判官（文档已写的部分）：
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-a-twap-order
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#update-leverage
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#update-isolated-margin
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types（TWAP 段）
 * 文档没写、要实测的：
 *   W. spot 能不能跑 TWAP（spec §6.2 待 spike）；$100 下限 spot / perp / reduce-only 是否都适用；spot 带 `r: true`；`m` 上下界
 *      （SDK schema 卡 1440，kernel 说 10080）；受理后 twapHistory / 子单成交的形状。
 *   M. `updateIsolatedMargin` 正负 ntli、超额减保证金的拒单原句、对全仓 / 无仓位的行为；`topUpIsolatedOnlyMargin` 对普通（非
 *      onlyIsolated）币的逐仓仓位能否用、leverage 高于当前（= 减保证金）是否受理。
 *   L. `updateLeverage`：无仓位 / 有仓位时改杠杆、切 cross ↔ isolated、超过 maxLeverage、降杠杆保证金不够的拒单原句。
 *
 * 做法：一次性 master（DEV_WALLET_PK 经 Core sendAsset 入金），master 自签 L1（与 agent 签同一 action 语义）。全程 testnet，结束撤
 * TWAP + 平仓 + 卖回现货 + 余额退回资金钱包。
 * 用法：`docs/spikes/hl-twap-margin-leverage/run-spike.sh`（复制到 packages/shared-kernel/ 借它的 SDK / viem / bignumber.js）。
 * 🔒 私钥只按变量名从 ENV_FILE 读，不打印、不落盘；result.json 只有地址 / twapId / HL 原文。
 */

import { readFileSync, writeFileSync } from "node:fs";

import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import { signL1Action } from "@nktkas/hyperliquid/signing";
import BigNumber from "bignumber.js";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const API = "https://api.hyperliquid-testnet.xyz";
const transport = new HttpTransport({ isTestnet: true });
const info = new InfoClient({ transport });

function loadFunderPk(): Hex {
  const line = readFileSync(process.env.ENV_FILE!, "utf8")
    .split("\n")
    .find((l) => l.startsWith("DEV_WALLET_PK="));
  if (!line) throw new Error("DEV_WALLET_PK not found");
  return line.slice("DEV_WALLET_PK=".length).trim() as Hex;
}
const funder = privateKeyToAccount(loadFunderPk());
const masterKey = generatePrivateKey();
const master = privateKeyToAccount(masterKey);
const ex = new ExchangeClient({ wallet: master, transport, signatureChainId: "0x66eee" });

const log: Array<Record<string, unknown>> = [];
function note(step: string, data: unknown) {
  log.push({ step, at: new Date().toISOString(), data });
  console.log(`\n## ${step}\n${JSON.stringify(data)}`);
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let lastNonce = 0;
const nonce = () => (lastNonce = Math.max(Date.now(), lastNonce + 1));

async function post(path: "exchange" | "info", body: unknown): Promise<unknown> {
  const response = await fetch(`${API}/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return response.json();
}
function split(signature: `0x${string}`) {
  return {
    r: `0x${signature.slice(2, 66)}`,
    s: `0x${signature.slice(66, 130)}`,
    v: Number.parseInt(signature.slice(130, 132), 16),
  };
}
async function userSigned(
  key: { signTypedData: typeof master.signTypedData },
  primaryType: string,
  fields: { name: string; type: string }[],
  action: Record<string, unknown> & { nonce: number },
) {
  const message = Object.fromEntries(
    fields.map(({ name, type }) => [
      name,
      type === "uint64" ? BigInt(action[name] as number) : action[name],
    ]),
  );
  const signature = await key.signTypedData({
    domain: {
      name: "HyperliquidSignTransaction",
      version: "1",
      chainId: 0x66eee,
      verifyingContract: "0x0000000000000000000000000000000000000000",
    },
    types: { [primaryType]: fields },
    primaryType,
    message,
  });
  return post("exchange", { action, nonce: action.nonce, signature: split(signature) });
}
const SEND_ASSET_FIELDS = [
  { name: "hyperliquidChain", type: "string" },
  { name: "destination", type: "string" },
  { name: "sourceDex", type: "string" },
  { name: "destinationDex", type: "string" },
  { name: "token", type: "string" },
  { name: "amount", type: "string" },
  { name: "fromSubAccount", type: "string" },
  { name: "nonce", type: "uint64" },
];
const TESTNET_USDC = "USDC:0xeb62eee3685fc4c43992febcd9e75443";
function sendAsset(from: typeof master, destination: string, amount: string, sourceDex: string) {
  return userSigned(from, "HyperliquidTransaction:SendAsset", SEND_ASSET_FIELDS, {
    type: "sendAsset",
    signatureChainId: "0x66eee",
    hyperliquidChain: "Testnet",
    destination,
    sourceDex,
    destinationDex: "spot",
    token: TESTNET_USDC,
    amount,
    fromSubAccount: "",
    nonce: nonce(),
  });
}

/** 原样签 L1 action 发出（trailingStop 等 SDK 没有的）。键序即签名的一部分。 */
async function raw(action: Record<string, unknown>) {
  const n = nonce();
  const signature = await signL1Action({ wallet: master, action, nonce: n, isTestnet: true });
  return post("exchange", { action, nonce: n, signature });
}
async function sdk<T>(run: () => Promise<T>): Promise<unknown> {
  try {
    return await run();
  } catch (error) {
    const e = error as { message?: string; response?: unknown };
    return { thrown: e.message, response: e.response };
  }
}

const COIN = "ETH";
const user = master.address.toLowerCase() as `0x${string}`;

const ETH = "ETH";
const SPOT = "PURR/USDC";

async function ethPosition() {
  return (await info.clearinghouseState({ user })).assetPositions.find(
    (p) => p.position.coin === ETH,
  )?.position;
}
async function spotCtx() {
  const [meta, ctxs] = await info.spotMetaAndAssetCtxs();
  const index = meta.universe.findIndex((u) => u.name === SPOT);
  const pair = meta.universe[index]!;
  const base = meta.tokens.find((t) => t.index === pair.tokens[0])!;
  const ctx = ctxs.find((c) => c.coin === SPOT)!;
  return { asset: 10000 + pair.index, szDecimals: base.szDecimals, mark: new BigNumber(ctx.markPx), baseName: base.name };
}
const twap = (a: number, b: boolean, s: string, r: boolean, m: number, t = false) =>
  raw({ type: "twapOrder", twap: { a, b, s, r, m, t } });
const twapIdOf = (value: unknown): number | null =>
  ((value as { response?: { data?: { status?: { running?: { twapId?: number } } } } }).response?.data
    ?.status?.running?.twapId ?? null);
const spotBalance = async (coin: string) =>
  (await info.spotClearinghouseState({ user })).balances.find((b) => b.coin === coin)?.total ?? "0";

async function main() {
  note("accounts", { master: user, funder: funder.address });
  note("fund", await sendAsset(funder, user, "320", "spot"));
  note("abstraction", await post("info", { type: "userAbstraction", user }));
  note(
    "toPerp",
    await userSigned(
      master,
      "HyperliquidTransaction:UsdClassTransfer",
      [
        { name: "hyperliquidChain", type: "string" },
        { name: "amount", type: "string" },
        { name: "toPerp", type: "bool" },
        { name: "nonce", type: "uint64" },
      ],
      { type: "usdClassTransfer", signatureChainId: "0x66eee", hyperliquidChain: "Testnet", amount: "140", toPerp: true, nonce: nonce() },
    ),
  );

  const [meta, ctxs] = await info.metaAndAssetCtxs();
  const asset = meta.universe.findIndex((u) => u.name === ETH);
  const szDecimals = meta.universe[asset]!.szDecimals;
  const maxLeverage = meta.universe[asset]!.maxLeverage;
  const mark = new BigNumber(ctxs[asset]!.markPx);
  const px = (value: BigNumber, decimals = 6 - szDecimals) =>
    new BigNumber(value.toPrecision(5)).decimalPlaces(decimals, BigNumber.ROUND_DOWN).toFixed();
  note("market", { asset, szDecimals, maxLeverage, mark: mark.toFixed() });
  const sizeFor = (usd: number, at: BigNumber, dec: number) =>
    new BigNumber(usd).div(at).decimalPlaces(dec, BigNumber.ROUND_UP).toFixed();

  // —— L：updateLeverage（无仓位）——
  note("L1 isolated 5x (no position)", await sdk(() => ex.updateLeverage({ asset, isCross: false, leverage: 5 })));
  note("L2 isolated above max", await sdk(() => ex.updateLeverage({ asset, isCross: false, leverage: maxLeverage + 1 })));
  note("L3 leverage 0", await sdk(() => ex.updateLeverage({ asset, isCross: false, leverage: 0 })));
  note("L active after L1", await post("info", { type: "activeAssetData", user, coin: ETH }));

  // —— 开逐仓多 ETH ~$60（5x）——
  note(
    "open isolated long",
    await sdk(() =>
      ex.order({
        orders: [{ a: asset, b: true, p: px(mark.times(1.03)), s: sizeFor(60, mark, szDecimals), r: false, t: { limit: { tif: "Ioc" } } }],
        grouping: "na",
      }),
    ),
  );
  note("pos0", await ethPosition());

  // —— M：updateIsolatedMargin / topUpIsolatedOnlyMargin ——
  note("M1 add +5", await sdk(() => ex.updateIsolatedMargin({ asset, isBuy: true, ntli: 5_000_000 })));
  note("pos M1", await ethPosition());
  note("M2 remove -3", await sdk(() => ex.updateIsolatedMargin({ asset, isBuy: true, ntli: -3_000_000 })));
  note("pos M2", await ethPosition());
  note("M3 remove -1000 (too much)", await sdk(() => ex.updateIsolatedMargin({ asset, isBuy: true, ntli: -1_000_000_000 })));
  note("M3b remove -10 (≈ to ~ IM floor)", await sdk(() => ex.updateIsolatedMargin({ asset, isBuy: true, ntli: -10_000_000 })));
  note("pos M3b", await ethPosition());
  note("M4 topUpIsolatedOnlyMargin leverage 3 (normal coin)", await sdk(() => ex.topUpIsolatedOnlyMargin({ asset, leverage: "3" })));
  note("pos M4", await ethPosition());
  note("M5 topUpIsolatedOnlyMargin leverage 8 (above current = remove)", await sdk(() => ex.topUpIsolatedOnlyMargin({ asset, leverage: "8" })));
  note("pos M5", await ethPosition());
  note("M6 add on coin without position (BTC)", await sdk(() => ex.updateIsolatedMargin({ asset: meta.universe.findIndex((u) => u.name === "BTC"), isBuy: true, ntli: 1_000_000 })));
  note("M7 add +0.5 (fractional)", await sdk(() => ex.updateIsolatedMargin({ asset, isBuy: true, ntli: 500_000 })));

  // —— L：有仓位时 ——
  note("L4 isolated 10x with position (raise)", await sdk(() => ex.updateLeverage({ asset, isCross: false, leverage: 10 })));
  note("pos L4", await ethPosition());
  note("L5 isolated 2x with position (lower)", await sdk(() => ex.updateLeverage({ asset, isCross: false, leverage: 2 })));
  note("pos L5", await ethPosition());
  note("L6 isolated 1x (needs more margin)", await sdk(() => ex.updateLeverage({ asset, isCross: false, leverage: 1 })));
  note("pos L6", await ethPosition());
  note("L7 switch to cross with isolated position", await sdk(() => ex.updateLeverage({ asset, isCross: true, leverage: 5 })));
  note("pos L7", await ethPosition());
  note("L8 back to isolated with cross position", await sdk(() => ex.updateLeverage({ asset, isCross: false, leverage: 5 })));
  note("pos L8", await ethPosition());
  note("M8 updateIsolatedMargin on cross position", await sdk(() => ex.updateIsolatedMargin({ asset, isBuy: true, ntli: 1_000_000 })));
  await sleep(61_000);

  // —— W：TWAP ——
  const spot = await spotCtx();
  note("spot market", { ...spot, mark: spot.mark.toFixed() });
  const w1 = await twap(spot.asset, true, sizeFor(105, spot.mark, spot.szDecimals), false, 5);
  note("W1 spot buy $105 5m", w1);
  note("W2 spot buy $50 5m (below min)", await twap(spot.asset, true, sizeFor(50, spot.mark, spot.szDecimals), false, 5));
  note("W3 spot buy $105 reduceOnly", await twap(spot.asset, true, sizeFor(105, spot.mark, spot.szDecimals), true, 5));
  note("W4 spot sell $105 without balance", await twap(spot.asset, false, sizeFor(105, spot.mark, spot.szDecimals), false, 5));
  note("W5 perp m=4", await twap(asset, true, sizeFor(105, mark, szDecimals), false, 4));
  note("W6 perp m=10081", await twap(asset, true, sizeFor(105, mark, szDecimals), false, 10081));
  const w7 = await twap(asset, true, sizeFor(105, mark, szDecimals), false, 10080, true);
  note("W7 perp m=10080 randomize", w7);
  const pos = await ethPosition();
  const w8 = await twap(asset, false, new BigNumber(pos!.szi).abs().toFixed(), true, 5);
  note("W8 perp reduceOnly sell = position (<$100)", w8);
  note("W9 perp reduceOnly sell BTC no position $105", await twap(meta.universe.findIndex((u) => u.name === "BTC"), false, sizeFor(105, new BigNumber(ctxs[meta.universe.findIndex((u) => u.name === "BTC")]!.markPx), meta.universe.find((u) => u.name === "BTC")!.szDecimals), true, 5));
  note("W10 perp buy $95 5m (below min)", await twap(asset, true, sizeFor(95, mark, szDecimals), false, 5));
  await sleep(45_000);
  note("W twapHistory", await post("info", { type: "twapHistory", user }));
  note("W slice fills", await post("info", { type: "userTwapSliceFills", user }));
  note("W spot balance", await info.spotClearinghouseState({ user }));
  note("W frontendOpenOrders", await info.frontendOpenOrders({ user }));
  for (const [label, response, a] of [["W1", w1, spot.asset], ["W7", w7, asset], ["W8", w8, asset]] as const) {
    const id = twapIdOf(response);
    if (id !== null) note(`cancel ${label}`, await sdk(() => ex.twapCancel({ a, t: id })));
  }

  // —— 清场 ——
  await sleep(2_000);
  const p = await ethPosition();
  if (p && !new BigNumber(p.szi).isZero()) {
    const mk = new BigNumber((await info.metaAndAssetCtxs())[1][asset]!.markPx);
    const long = new BigNumber(p.szi).gt(0);
    note("cleanup close", await sdk(() => ex.order({ orders: [{ a: asset, b: !long, p: px(long ? mk.times(0.97) : mk.times(1.03)), s: new BigNumber(p.szi).abs().toFixed(), r: true, t: { limit: { tif: "Ioc" } } }], grouping: "na" })));
  }
  const purr = new BigNumber(await spotBalance(spot.baseName)).decimalPlaces(spot.szDecimals, BigNumber.ROUND_DOWN);
  if (purr.gt(0)) {
    const s2 = await spotCtx();
    note("cleanup sell spot", await sdk(() => ex.order({ orders: [{ a: s2.asset, b: false, p: px(s2.mark.times(0.95), 8 - s2.szDecimals), s: purr.toFixed(), r: false, t: { limit: { tif: "Ioc" } } }], grouping: "na" })));
  }
  await sleep(2_000);
  const final = await info.clearinghouseState({ user });
  note("final perp", { accountValue: final.marginSummary.accountValue, withdrawable: final.withdrawable, positions: final.assetPositions.length });
  const toSpot = new BigNumber(final.withdrawable).decimalPlaces(2, BigNumber.ROUND_DOWN);
  if (toSpot.gt(0))
    note("perp→spot", await userSigned(master, "HyperliquidTransaction:UsdClassTransfer", [
      { name: "hyperliquidChain", type: "string" }, { name: "amount", type: "string" }, { name: "toPerp", type: "bool" }, { name: "nonce", type: "uint64" },
    ], { type: "usdClassTransfer", signatureChainId: "0x66eee", hyperliquidChain: "Testnet", amount: toSpot.toFixed(), toPerp: false, nonce: nonce() }));
  await sleep(1_500);
  const usdc = new BigNumber(await spotBalance("USDC")).minus(1).decimalPlaces(2, BigNumber.ROUND_DOWN);
  if (usdc.gt(0)) note("refund spot→funder", await sendAsset(master, funder.address.toLowerCase(), usdc.toFixed(), "spot"));
  note("final spot", await info.spotClearinghouseState({ user }));
}

main()
  .catch((error) => note("FATAL", { message: (error as Error).message, stack: (error as Error).stack }))
  .finally(() => writeFileSync(process.env.OUT!, JSON.stringify(log, null, 2)));
