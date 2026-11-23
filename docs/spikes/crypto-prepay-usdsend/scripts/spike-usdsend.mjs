// SIGLA-1932 spike（testnet）：usdSend 金额小数位上限 + 收款方账本里的变体名 / 字段。
// 资金：DEV_WALLET_PK（apps/web/.env.local，只按变量名读、不打印）给一次性付款地址 A 入金；A 向一次性收款地址 B 转账。
// 用法（仓库根）：node docs/spikes/crypto-prepay-usdsend/scripts/spike-usdsend.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// eslint-disable-next-line import-x/no-extraneous-dependencies -- 一次性 spike 脚本，借仓库根 hoisted 的 viem，不进任何运行时产物
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const API = "https://api.hyperliquid-testnet.xyz";
const USDC = "USDC:0xeb62eee3685fc4c43992febcd9e75443";
const here = dirname(fileURLToPath(import.meta.url));
const rawDir = join(here, "..", "raw");
const DOMAIN = {
  name: "HyperliquidSignTransaction",
  version: "1",
  chainId: 0x66eee,
  verifyingContract: "0x0000000000000000000000000000000000000000",
};

function devKey() {
  const env = readFileSync(join(here, "../../../../apps/web/.env.local"), "utf8");
  const line = env.split("\n").find((l) => l.startsWith("DEV_WALLET_PK="));
  if (!line) throw new Error("DEV_WALLET_PK missing");
  const v = line
    .slice("DEV_WALLET_PK=".length)
    .trim()
    .replace(/^["']|["']$/g, "");
  return v.startsWith("0x") ? v : `0x${v}`;
}

async function post(path, body) {
  const r = await fetch(`${API}/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

let lastNonce = 0;
const nextNonce = () => (lastNonce = Math.max(Date.now(), lastNonce + 1));

async function userSigned(key, primaryType, fields, action) {
  const message = Object.fromEntries(
    fields.map(({ name, type }) => [name, type === "uint64" ? BigInt(action[name]) : action[name]]),
  );
  const sig = await privateKeyToAccount(key).signTypedData({
    domain: DOMAIN,
    types: { [primaryType]: fields },
    primaryType,
    message,
  });
  const nonce = action.nonce ?? action.time;
  return post("exchange", {
    action,
    nonce,
    signature: {
      r: `0x${sig.slice(2, 66)}`,
      s: `0x${sig.slice(66, 130)}`,
      v: parseInt(sig.slice(130, 132), 16),
    },
  });
}

const S = (n) => ({ name: n, type: "string" });
function sendAsset(key, destination, amount, sourceDex, destinationDex) {
  return userSigned(
    key,
    "HyperliquidTransaction:SendAsset",
    [
      S("hyperliquidChain"),
      S("destination"),
      S("sourceDex"),
      S("destinationDex"),
      S("token"),
      S("amount"),
      S("fromSubAccount"),
      { name: "nonce", type: "uint64" },
    ],
    {
      type: "sendAsset",
      signatureChainId: "0x66eee",
      hyperliquidChain: "Testnet",
      destination,
      sourceDex,
      destinationDex,
      token: USDC,
      amount,
      fromSubAccount: "",
      nonce: nextNonce(),
    },
  );
}
function usdSend(key, destination, amount) {
  return userSigned(
    key,
    "HyperliquidTransaction:UsdSend",
    [S("hyperliquidChain"), S("destination"), S("amount"), { name: "time", type: "uint64" }],
    {
      type: "usdSend",
      signatureChainId: "0x66eee",
      hyperliquidChain: "Testnet",
      destination,
      amount,
      time: nextNonce(),
    },
  );
}
function toPerp(key, amount) {
  return userSigned(
    key,
    "HyperliquidTransaction:UsdClassTransfer",
    [
      S("hyperliquidChain"),
      S("amount"),
      { name: "toPerp", type: "bool" },
      { name: "nonce", type: "uint64" },
    ],
    {
      type: "usdClassTransfer",
      signatureChainId: "0x66eee",
      hyperliquidChain: "Testnet",
      amount,
      toPerp: true,
      nonce: nextNonce(),
    },
  );
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const aKey = generatePrivateKey();
const A = privateKeyToAccount(aKey).address.toLowerCase();
const B = privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
const log = { A, B, steps: [] };
const step = async (name, p) => {
  const res = await p;
  log.steps.push({ name, res });
  console.log(name, JSON.stringify(res));
  await sleep(1500);
};

await step("fund DEV→A sendAsset spot→spot 12", sendAsset(devKey(), A, "12", "spot", "spot"));
await step("A toPerp 9", toPerp(aKey, "9"));
await step("A→B usdSend 1 (B 首笔，激活费)", usdSend(aKey, B, "1"));
await step("A→B usdSend 1.000001 (6dp)", usdSend(aKey, B, "1.000001"));
await step("A→B usdSend 1.0000001 (7dp)", usdSend(aKey, B, "1.0000001"));
await step("A→B usdSend 1.00000001 (8dp)", usdSend(aKey, B, "1.00000001"));
await step("A→B sendAsset perp→perp 1.000001", sendAsset(aKey, B, "1.000001", "", ""));
await step("A→B sendAsset spot→spot 1", sendAsset(aKey, B, "1", "spot", "spot"));
await sleep(3000);
log.ledgerB = await post("info", { type: "userNonFundingLedgerUpdates", user: B, startTime: 0 });
log.ledgerA = await post("info", { type: "userNonFundingLedgerUpdates", user: A, startTime: 0 });
log.stateB = await post("info", { type: "clearinghouseState", user: B });
log.spotB = await post("info", { type: "spotClearinghouseState", user: B });
writeFileSync(join(rawDir, "testnet-run.json"), JSON.stringify(log, null, 1));
console.log("ledgerB", JSON.stringify(log.ledgerB, null, 1));
console.log(
  "B perp withdrawable",
  log.stateB?.withdrawable,
  "spot",
  JSON.stringify(log.spotB?.balances),
);
