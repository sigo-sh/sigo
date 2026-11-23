/**
 * Spike（SIGLA-1394）：撤销 named agent 时，「同名 approveAgent → 零地址」带不带 `valid_until` 后缀能否真正移除、
 * 是否立即释放名额；对照「同名顶到无人持有的随机地址、短效」（computerLogout.ts 现行写法）。
 *
 * 官方口径：exchange-endpoint「Approve an API wallet」只写 `valid_until` 后缀与上限，没写 remove 语义：
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-an-api-wallet
 * 官方前端（ApiPage bundle，SIGLA-1394 票面 wire）Remove = 零地址 + 同名、不带后缀。
 *
 * testnet only。master 私钥从 ENV_FILE 的 DEV_WALLET_PK 读，不经 shell。agent 私钥只在内存。
 * 只碰 `spk1394-*` 名字，既有 agent 只记录不碰。
 */
import { readFileSync, writeFileSync } from "node:fs";

import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const ZERO = "0x0000000000000000000000000000000000000000" as const;
const transport = new HttpTransport({ isTestnet: true });
const info = new InfoClient({ transport });
const envFile = process.env.ENV_FILE ?? "";
const line = readFileSync(envFile, "utf8")
  .split("\n")
  .find((l) => l.startsWith("DEV_WALLET_PK="));
if (!line) throw new Error("DEV_WALLET_PK missing");
const master = privateKeyToAccount(line.slice("DEV_WALLET_PK=".length).trim() as Hex);
// testnet signatureChainId = 0x66eee（与 NetworkConfig 一致）
const ex = new ExchangeClient({ wallet: master, transport, signatureChainId: "0x66eee" });

const log: unknown[] = [];
const record = (step: string, data: unknown) => {
  const entry = { at: new Date().toISOString(), step, data };
  log.push(entry);
  console.log(JSON.stringify(entry));
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const agents = async () => info.extraAgents({ user: master.address });

async function approve(step: string, agentAddress: `0x${string}`, agentName: string) {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const res = await ex.approveAgent({ agentAddress, agentName });
      record(step, { agentAddress, agentName, ok: res });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      record(step, { agentAddress, agentName, error: message, attempt });
      if (!message.includes("pending agent removal")) return false;
      await sleep(4000);
    }
  }
  return false;
}

async function watch(step: string, name: string, seconds: number) {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    const list = await agents();
    const hit = list.filter((a) => a.name === name);
    record(step, { count: list.length, named: hit, zeroRows: list.filter((a) => a.address === ZERO) });
    if (hit.length === 0) return;
    await sleep(5000);
  }
}

const now = () => Date.now();
const fresh = () => privateKeyToAccount(generatePrivateKey()).address;
record("master", master.address);
record("baseline", await agents());

// A：零地址 + 带后缀
await approve("A.approve", fresh(), `spk1394-a valid_until ${now() + 2 * 3600_000}`);
await sleep(3000);
record("A.before", await agents());
await sleep(12000);
await approve("A.remove-zero-suffix", ZERO, `spk1394-a valid_until ${now() + 3600_000}`);
await watch("A.after", "spk1394-a", 40);

// B：零地址 + 不带后缀（官方前端写法，对照）
await sleep(12000);
await approve("B.approve", fresh(), `spk1394-b valid_until ${now() + 2 * 3600_000}`);
await sleep(12000);
await approve("B.remove-zero-bare", ZERO, "spk1394-b");
await watch("B.after", "spk1394-b", 40);

// C：随机地址短效（现行写法，对照）
await sleep(12000);
await approve("C.approve", fresh(), `spk1394-c valid_until ${now() + 2 * 3600_000}`);
await sleep(12000);
await approve("C.remove-burn", fresh(), `spk1394-c valid_until ${now() + 120_000}`);
await watch("C.after", "spk1394-c", 30);

// 清理：仍挂着的 spk1394-* 一律零地址不带后缀移除
await sleep(12000);
for (const a of await agents())
  if (a.name.startsWith("spk1394-")) {
    await approve("cleanup", ZERO, a.name);
    await sleep(12000);
  }
record("final", await agents());
writeFileSync(process.env.OUT ?? "result.json", JSON.stringify(log, null, 2));
