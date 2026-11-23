// SIGLA-1829 spike：HL `User has pending agent removal` 的时长、nonce 是否被吃掉、`userRole(旧地址) = missing` 能否当「已清」信号。
// 用法（仓根）：DEV_WALLET_PK=<资金钱包私钥> node docs/spikes/bot-delegation-pending-removal/spike.mjs
// 每次现生成一次性 master，由资金钱包 Core sendAsset 打 2 USDC；私钥只按变量名读，不打印。
// 一次性 spike 脚本，不进任何包：viem 从工作区根 node_modules 解析（contexts/bot 的依赖）。
// eslint-disable-next-line import-x/no-extraneous-dependencies -- 同上
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const API = "https://api.hyperliquid-testnet.xyz";
const CHAIN = 0x66eee;
const DOMAIN = {
  name: "HyperliquidSignTransaction",
  version: "1",
  chainId: CHAIN,
  verifyingContract: "0x0000000000000000000000000000000000000000",
};
const funder = privateKeyToAccount(process.env.DEV_WALLET_PK);
const master = privateKeyToAccount(generatePrivateKey());
const t0 = Date.now();
const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(1)}s`, ...a);
const post = async (path, body) =>
  (
    await fetch(`${API}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  ).json();
const split = (sig) => ({
  r: `0x${sig.slice(2, 66)}`,
  s: `0x${sig.slice(66, 130)}`,
  v: parseInt(sig.slice(130, 132), 16),
});

async function sendAsset() {
  const action = {
    type: "sendAsset",
    signatureChainId: "0x66eee",
    hyperliquidChain: "Testnet",
    destination: master.address.toLowerCase(),
    sourceDex: "spot",
    destinationDex: "spot",
    token: "USDC:0xeb62eee3685fc4c43992febcd9e75443",
    amount: "2",
    fromSubAccount: "",
    nonce: Date.now(),
  };
  const { type, signatureChainId, ...message } = action;
  const sig = await funder.signTypedData({
    domain: DOMAIN,
    primaryType: "HyperliquidTransaction:SendAsset",
    types: {
      "HyperliquidTransaction:SendAsset": [
        { name: "hyperliquidChain", type: "string" },
        { name: "destination", type: "string" },
        { name: "sourceDex", type: "string" },
        { name: "destinationDex", type: "string" },
        { name: "token", type: "string" },
        { name: "amount", type: "string" },
        { name: "fromSubAccount", type: "string" },
        { name: "nonce", type: "uint64" },
      ],
    },
    message: { ...message, nonce: BigInt(action.nonce) },
  });
  return post("exchange", { action, nonce: action.nonce, signature: split(sig) });
}

let lastNonce = 0;
async function approve(agentAddress, validUntil, nonce) {
  lastNonce = nonce ?? Math.max(Date.now(), lastNonce + 1);
  const action = {
    type: "approveAgent",
    signatureChainId: "0x66eee",
    hyperliquidChain: "Testnet",
    agentAddress,
    agentName: `sigla-bot valid_until ${validUntil}`,
    nonce: lastNonce,
  };
  const sig = await master.signTypedData({
    domain: DOMAIN,
    primaryType: "HyperliquidTransaction:ApproveAgent",
    types: {
      "HyperliquidTransaction:ApproveAgent": [
        { name: "hyperliquidChain", type: "string" },
        { name: "agentAddress", type: "address" },
        { name: "agentName", type: "string" },
        { name: "nonce", type: "uint64" },
      ],
    },
    message: {
      hyperliquidChain: "Testnet",
      agentAddress,
      agentName: action.agentName,
      nonce: BigInt(lastNonce),
    },
  });
  const body = { action, nonce: lastNonce, signature: split(sig) };
  return { body, answer: await post("exchange", body) };
}
const addr = () => privateKeyToAccount(generatePrivateKey()).address.toLowerCase();
const role = async (user) => (await post("info", { type: "userRole", user })).role;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

log("fund", JSON.stringify(await sendAsset()));
const day = 86_400_000;
const [A, B, C] = [addr(), addr(), addr()];
log("approve A", JSON.stringify((await approve(A, Date.now() + 90 * day)).answer));
log("approve B (replaces A)", JSON.stringify((await approve(B, Date.now() + 90 * day)).answer));
const tReplace = Date.now();
const first = await approve(C, Date.now() + 90 * day);
log("approve C immediately", JSON.stringify(first.answer));
log("resubmit same C payload", JSON.stringify(await post("exchange", first.body)));
let missingAt = null;
let clearedAt = null;
for (let i = 0; i < 90 && clearedAt === null; i += 1) {
  await sleep(2_000);
  const roleA = await role(A);
  if (roleA === "missing" && missingAt === null) {
    missingAt = Date.now();
    log("userRole(A) -> missing");
  }
  if (i % 5 === 4 || missingAt !== null) {
    const attempt = await approve(C, Date.now() + 90 * day);
    log(`retry C (new nonce), userRole(A)=${roleA}`, JSON.stringify(attempt.answer));
    if (attempt.answer.status === "ok") clearedAt = Date.now();
  }
}
log(
  "summary",
  JSON.stringify({
    missingAfterMs: missingAt && missingAt - tReplace,
    clearedAfterMs: clearedAt && clearedAt - tReplace,
  }),
);
log(
  "extraAgents",
  JSON.stringify(await post("info", { type: "extraAgents", user: master.address.toLowerCase() })),
);
