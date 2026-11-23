// SIGLA-1932 testnet 预付闭环：本地 server（真 HL testnet 账本）下单 → 付款人 usdSend → cron 入账 → entitlements 变档。
// 两步：
//   node closed-loop.mjs setup <stateFile>        生成一次性付款人 P 与收款地址 R，DEV_WALLET_PK 给 P 入金、给 R 激活（首笔扣 1 USDC）
//   node closed-loop.mjs pay <stateFile> <api>    P 登录本地 server → 下单（含幂等重放）→ 按应付额 usdSend 到 R
// 🔒 DEV_WALLET_PK 只按变量名从 apps/web/.env.local 读、不打印；一次性私钥只写进调用方给的 stateFile（放 scratchpad）。
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// eslint-disable-next-line import-x/no-extraneous-dependencies -- 一次性 spike 脚本，借仓库根 hoisted 的 viem，不进任何运行时产物
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const API = "https://api.hyperliquid-testnet.xyz";
const USDC = "USDC:0xeb62eee3685fc4c43992febcd9e75443";
const here = dirname(fileURLToPath(import.meta.url));
const DOMAIN = {
  name: "HyperliquidSignTransaction",
  version: "1",
  chainId: 0x66eee,
  verifyingContract: "0x0000000000000000000000000000000000000000",
};
const [mode, stateFile, base] = process.argv.slice(2);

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
const post = async (path, body) =>
  (
    await fetch(`${API}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  ).json();
let last = 0;
const nonce = () => (last = Math.max(Date.now(), last + 1));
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
  return post("exchange", {
    action,
    nonce: action.nonce ?? action.time,
    signature: {
      r: `0x${sig.slice(2, 66)}`,
      s: `0x${sig.slice(66, 130)}`,
      v: parseInt(sig.slice(130, 132), 16),
    },
  });
}
const S = (n) => ({ name: n, type: "string" });
const sendAsset = (key, destination, amount) =>
  userSigned(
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
      sourceDex: "spot",
      destinationDex: "spot",
      token: USDC,
      amount,
      fromSubAccount: "",
      nonce: nonce(),
    },
  );
const usdSend = (key, destination, amount) =>
  userSigned(
    key,
    "HyperliquidTransaction:UsdSend",
    [S("hyperliquidChain"), S("destination"), S("amount"), { name: "time", type: "uint64" }],
    {
      type: "usdSend",
      signatureChainId: "0x66eee",
      hyperliquidChain: "Testnet",
      destination,
      amount,
      time: nonce(),
    },
  );
const toPerp = (key, amount) =>
  userSigned(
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
      nonce: nonce(),
    },
  );
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (mode === "setup") {
  // setup 的第 3 个参数（pay 模式下是 api 位）给定 = staging 用团队固定收款地址（已激活，不再转）；不给 = 一次性收款地址并激活。
  const fixedPayTo = base?.toLowerCase();
  const payerKey = generatePrivateKey();
  const payTo = fixedPayTo ?? privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
  const payer = privateKeyToAccount(payerKey).address.toLowerCase();
  const dev = devKey();
  const steps = {
    fundPayer: await sendAsset(dev, payer, "40"),
    activatePayTo: fixedPayTo ? "skipped" : (await sleep(1200), await sendAsset(dev, payTo, "2")),
    payerToPerp: (await sleep(1200), await toPerp(payerKey, "38")),
  };
  writeFileSync(stateFile, JSON.stringify({ payerKey, payer, payTo }, null, 1));
  console.log(JSON.stringify({ payer, payTo, steps }));
} else if (mode === "pay") {
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
  const account = privateKeyToAccount(state.payerKey);
  const call = async (method, path, body, token) => {
    const res = await fetch(`${base}/api/user/v1${path}`, {
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  const challenge = await call("POST", "/auth/challenges", { walletAddress: account.address });
  const signature = await account.signMessage({ message: challenge.json.message });
  const session = await call("POST", "/auth/session", {
    challengeId: challenge.json.challengeId,
    signature,
  });
  const token = session.json.accessToken;
  const me = await call("GET", "/me", undefined, token);
  const operationId = process.argv[5];
  const first = await call(
    "POST",
    "/me/billing/crypto-orders",
    { priceId: process.argv[6], operationId },
    token,
  );
  const replay = await call(
    "POST",
    "/me/billing/crypto-orders",
    { priceId: process.argv[6], operationId },
    token,
  );
  const transfer = await usdSend(
    state.payerKey,
    first.json.payToAddress,
    first.json.expectedAmount,
  );
  writeFileSync(
    stateFile,
    JSON.stringify({ ...state, token, orderId: first.json.orderId }, null, 1),
  );
  console.log(
    JSON.stringify(
      {
        login: session.status,
        userId: me.json?.userId,
        order: { status: first.status, body: first.json },
        replay: { status: replay.status, sameOrder: replay.json?.orderId === first.json.orderId },
        usdSend: transfer,
      },
      null,
      1,
    ),
  );
} else if (mode === "status") {
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
  const res = await fetch(`${base}/api/user/v1/me/billing/crypto-orders/${state.orderId}`, {
    headers: { Authorization: `Bearer ${state.token}` },
  });
  console.log(res.status, JSON.stringify(await res.json()));
  const ledger = await post("info", {
    type: "userNonFundingLedgerUpdates",
    user: state.payTo,
    startTime: 0,
  });
  console.log("payTo ledger", JSON.stringify(ledger));
}
