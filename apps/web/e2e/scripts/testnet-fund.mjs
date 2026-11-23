/* eslint-disable no-console -- CLI 脚本：stdout 就是产物 */
// 给一次性测试地址转 testnet USDC（从 DEV 钱包）。
//
//   pnpm -C apps/web testnet:fund <地址> [金额，缺省 30]
//
// DEV_WALLET_PK 优先 env，回退 apps/web/.env.local；只在本进程内用于签名，不打印。
// DEV 钱包是 unified 账户，USDC 在 spot 侧（perp withdrawable 读出来是 0），所以走 spot→spot 的 sendAsset，
// 与 e2e/testnet-write 的入金写法一致。新地址首笔转入 HL 会扣约 1 USDC 激活费。只连 testnet。
// 单次上限 MAX_AMOUNT：防手滑把 DEV 钱包转空（DEV 钱包同时是 web 自动登录身份，见 docs/agents/test-resources.md）。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import BigNumber from "bignumber.js";
import { privateKeyToAccount } from "viem/accounts";

const MAX_AMOUNT = "100";

const [destination, amount = "30"] = process.argv.slice(2);
if (!destination || !/^0x[0-9a-fA-F]{40}$/.test(destination) || !/^\d+(\.\d+)?$/.test(amount)) {
  console.error("用法：pnpm -C apps/web testnet:fund <0x 地址> [金额]");
  process.exit(2);
}
if (new BigNumber(amount).gt(MAX_AMOUNT)) {
  console.error(`单次最多 ${MAX_AMOUNT} USDC；要更多分多次转，或找大佬确认`);
  process.exit(2);
}

function resolvePk() {
  const fromEnv = process.env.DEV_WALLET_PK?.trim();
  if (fromEnv) return fromEnv;
  const envFile = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", ".env.local");
  const match = fs.existsSync(envFile)
    ? fs.readFileSync(envFile, "utf8").match(/^DEV_WALLET_PK=["']?([^"'\s]+)/m)
    : null;
  if (!match) throw new Error("缺 DEV_WALLET_PK（env 或 apps/web/.env.local）");
  return match[1];
}

const pk = resolvePk();
const funder = privateKeyToAccount(pk.startsWith("0x") ? pk : `0x${pk}`);
const transport = new HttpTransport({ isTestnet: true });
const info = new InfoClient({ transport });
const exchange = new ExchangeClient({ transport, wallet: funder });

async function spotUsdc(user) {
  const state = await info.spotClearinghouseState({ user });
  return state.balances.find((balance) => balance.coin === "USDC")?.total ?? "0";
}

const before = await spotUsdc(destination);
const usdc = (await info.spotMeta()).tokens.find((token) => token.name === "USDC");
await exchange.sendAsset({
  destination,
  sourceDex: "spot",
  destinationDex: "spot",
  token: `USDC:${usdc.tokenId}`,
  amount,
});
console.log(`已发 ${amount} USDC → ${destination}（转前 spot USDC=${before}）`);

for (let attempt = 0; attempt < 20; attempt += 1) {
  const now = await spotUsdc(destination);
  if (now !== before) {
    console.log(`到账：spot USDC=${now}`);
    process.exit(0);
  }
  await new Promise((resolve) => setTimeout(resolve, 3000));
}
console.error("60 s 内未见余额变化，用 testnet:account 再查");
process.exit(1);

/* eslint-enable no-console -- 与文件头 disable 成对 */
