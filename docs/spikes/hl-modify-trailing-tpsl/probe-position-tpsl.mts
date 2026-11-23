/**
 * Spike（SIGLA-1837）第二段（positionTpsl 重复 / modify）：bot `hl__modify_order` / `hl__set_position_tpsl` 落地前的协议空白，testnet 实测。
 *
 * 判官（文档已写的部分）：
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-an-order
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#modify-multiple-orders
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-a-trailing-stop-order
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types（Trailing Stop 段）
 * 文档没写、要实测的：
 *   T. trailingStop `activationPx` 的方向语义（按 side 定 above/below，还是按下单时相对 mark？已越过的激活价怎么处理？）、
 *      reduce-only 的 `sz` 能不能给 "0" / 大于仓位、能不能被 modify。
 *   P. positionTpsl（size 0）重复下：替换旧的还是并存？
 *   M. modify / batchModify：oid 是否保留、cloid 是否保留、`a`（always_place）省略时改触发单 / 改成可成交价 / 改已撤单的行为、
 *      batchModify 部分失败的回执形状、single modify 的回执形状。
 *
 * 做法：一次性 master（DEV_WALLET_PK 经 Core sendAsset 入金），master 自签 L1（与 agent 签同一 action 语义）。全程 testnet，结束撤单 +
 * 平仓 + 余额退回资金钱包。
 * 用法：`docs/spikes/hl-modify-trailing-tpsl/run-spike.sh`（复制到 packages/shared-kernel/ 借它的 SDK / viem / bignumber.js）。
 * 🔒 私钥只按变量名从 ENV_FILE 读，不打印、不落盘；result.json 只有地址 / oid / HL 原文。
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

async function openOrders() {
  return (await info.frontendOpenOrders({ user })).filter((o) => o.coin === COIN);
}
async function markOf(): Promise<BigNumber> {
  const [meta, ctxs] = await info.metaAndAssetCtxs();
  const index = meta.universe.findIndex((u) => u.name === COIN);
  return new BigNumber(ctxs[index]!.markPx);
}

async function main() {
  note("accounts", { master: user, funder: funder.address });
  note("fund", await sendAsset(funder, user, "60", "spot"));
  note("toPerp", await userSigned(master, "HyperliquidTransaction:UsdClassTransfer", [
      { name: "hyperliquidChain", type: "string" },
      { name: "amount", type: "string" },
      { name: "toPerp", type: "bool" },
      { name: "nonce", type: "uint64" },
    ], { type: "usdClassTransfer", signatureChainId: "0x66eee", hyperliquidChain: "Testnet", amount: "55", toPerp: true, nonce: nonce() }));
  const meta = await info.meta();
  const asset = meta.universe.findIndex((u) => u.name === COIN);
  const szDecimals = meta.universe[asset]!.szDecimals;
  const maxPxDecimals = 6 - szDecimals;
  const px = (value: BigNumber) =>
    new BigNumber(value.toPrecision(5)).decimalPlaces(maxPxDecimals, BigNumber.ROUND_DOWN).toFixed();
  const mark = await markOf();
  const size = new BigNumber(25).div(mark).decimalPlaces(szDecimals, BigNumber.ROUND_UP).toFixed();
  note("P0 open long", await sdk(() => ex.order({ orders: [{ a: asset, b: true, p: px(mark.times(1.03)), s: size, r: false, t: { limit: { tif: "Ioc" } } }], grouping: "na" })));
  const m1 = await markOf();
  const leg = (kind: "tp" | "sl", trigger: BigNumber, s = "0") => ({ a: asset, b: false, p: px(trigger.times(0.9)), s, r: true, t: { trigger: { isMarket: true, triggerPx: px(trigger), tpsl: kind } } });
  note("P1 positionTpsl tp +10%", await sdk(() => ex.order({ orders: [leg("tp", m1.times(1.1))], grouping: "positionTpsl" })));
  note("P2 positionTpsl tp +12% again", await sdk(() => ex.order({ orders: [leg("tp", m1.times(1.12))], grouping: "positionTpsl" })));
  note("P3 positionTpsl sl -10%", await sdk(() => ex.order({ orders: [leg("sl", m1.times(0.9))], grouping: "positionTpsl" })));
  note("P4 positionTpsl tp+sl together", await sdk(() => ex.order({ orders: [leg("tp", m1.times(1.15)), leg("sl", m1.times(0.85))], grouping: "positionTpsl" })));
  note("P5 positionTpsl sl only with sl above mark (would fire)  — SKIPPED to keep position", null);
  note("P6 positionTpsl fixed size tp", await sdk(() => ex.order({ orders: [leg("tp", m1.times(1.2), size)], grouping: "positionTpsl" })));
  await sleep(1_500);
  const orders = await openOrders();
  note("P orders", orders.map((o) => ({ oid: o.oid, type: o.orderType, sz: o.sz, origSz: o.origSz, triggerPx: o.triggerPx, limitPx: o.limitPx, isPositionTpsl: o.isPositionTpsl, reduceOnly: o.reduceOnly, cond: o.triggerCondition, tif: o.tif })));
  const pTp = orders.find((o) => o.isPositionTpsl && o.orderType.startsWith("Take Profit") && new BigNumber(o.sz).isZero());
  if (pTp) {
    note("M1 batchModify positionTpsl tp triggerPx (s=0, no a)", await sdk(() => ex.batchModify({ modifies: [{ oid: pTp.oid, order: leg("tp", m1.times(1.3)) }] })));
    await sleep(1_500);
    note("M1 orders after", (await openOrders()).map((o) => ({ oid: o.oid, type: o.orderType, sz: o.sz, triggerPx: o.triggerPx, isPositionTpsl: o.isPositionTpsl })));
  }
  const fixed = (await openOrders()).find((o) => o.isPositionTpsl && !new BigNumber(o.sz).isZero());
  if (fixed) {
    note("M2 batchModify fixed positionTpsl size", await sdk(() => ex.batchModify({ modifies: [{ oid: fixed.oid, order: leg("tp", new BigNumber(fixed.triggerPx), new BigNumber(size).div(2).decimalPlaces(szDecimals).toFixed()) }] })));
    await sleep(1_500);
    note("M2 orders after", (await openOrders()).map((o) => ({ oid: o.oid, type: o.orderType, sz: o.sz, triggerPx: o.triggerPx, isPositionTpsl: o.isPositionTpsl })));
  }
  // 平仓 → 看 positionTpsl 是否随仓位消失
  const pos = (await info.clearinghouseState({ user })).assetPositions.find((p) => p.position.coin === COIN)?.position;
  const mk = await markOf();
  note("P7 close position", await sdk(() => ex.order({ orders: [{ a: asset, b: false, p: px(mk.times(0.97)), s: new BigNumber(pos!.szi).abs().toFixed(), r: true, t: { limit: { tif: "Ioc" } } }], grouping: "na" })));
  await sleep(2_000);
  note("P7 orders after close", (await openOrders()).map((o) => ({ oid: o.oid, type: o.orderType, sz: o.sz, isPositionTpsl: o.isPositionTpsl })));
  const hist = (await info.historicalOrders({ user })).slice(0, 12);
  note("P7 historical", hist.map((h) => ({ oid: h.order.oid, type: h.order.orderType, status: h.status, isPositionTpsl: h.order.isPositionTpsl })));
  const left = await info.frontendOpenOrders({ user });
  if (left.length > 0) note("cleanup cancel", await sdk(() => ex.cancel({ cancels: left.map((o) => ({ a: asset, o: o.oid })) })));
  await sleep(1_500);
  const final = await info.clearinghouseState({ user });
  note("final perp", { withdrawable: final.withdrawable, positions: final.assetPositions.length, openOrders: (await info.frontendOpenOrders({ user })).length });
  const back = new BigNumber(final.withdrawable).minus(1).decimalPlaces(2, BigNumber.ROUND_DOWN);
  if (back.gt(0)) note("refund perp→funder", await sendAsset(master, funder.address.toLowerCase(), back.toFixed(), ""));
}

main()
  .catch((error) => note("FATAL", { message: (error as Error).message, stack: (error as Error).stack }))
  .finally(() => writeFileSync(process.env.OUT!, JSON.stringify(log, null, 2)));
