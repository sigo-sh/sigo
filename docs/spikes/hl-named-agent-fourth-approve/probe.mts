/**
 * Spike（SIGLA-1473）：HL master 已有 3 把 named agent 时，再 approveAgent 第 4 把**不同名** agent 会怎样？
 * 拒绝（报错原文是什么）还是淘汰最旧？顺带验证同名顶替语义（旧地址消失、新地址出现）。
 *
 * HL doc 只写「1 unnamed + 最多 3 named」，没写满额行为：
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-an-api-wallet
 *
 * 做法：master = MASTER_PK（testnet 共享测试账户，须已入金）。
 *   1. extraAgents 原样记录现状（不动任何 sigla* agent）
 *   2. named 不足 3 把则用新随机地址补到 3 把（spike-a/b/c，valid_until = 1 小时后）
 *   3. 批第 4 把不同名 spike-d → 记录响应原文 + 之后的列表
 *   4. 再批一把新地址名 spike-a → 验证同名顶替
 * agent 私钥全部一次性生成、不落盘。
 * 用法：复制到 packages/shared-kernel/ 下（借它的 @nktkas/hyperliquid 与 viem），
 *   `ENV_FILE=../../apps/web/.env.local OUT=path.json pnpm exec tsx .spike-named-agent.mts`（或 `MASTER_PK=0x...`）
 */
import { readFileSync, writeFileSync } from "node:fs";

import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const HOUR_MS = 60 * 60 * 1000;
const transport = new HttpTransport({ isTestnet: true });
const info = new InfoClient({ transport });

/** 私钥来源：MASTER_PK；或 ENV_FILE 指向的 dotenv 里的 MASTER_PK_VAR（默认 DEV_WALLET_PK），避免私钥经过 shell。 */
function loadMasterPk(): Hex {
  if (process.env.MASTER_PK) return process.env.MASTER_PK as Hex;
  const varName = process.env.MASTER_PK_VAR ?? "DEV_WALLET_PK";
  const line = readFileSync(process.env.ENV_FILE!, "utf8")
    .split("\n")
    .find((l) => l.startsWith(`${varName}=`));
  if (!line) throw new Error(`${varName} not found in ${process.env.ENV_FILE}`);
  return line.slice(varName.length + 1).trim() as Hex;
}
const master = privateKeyToAccount(loadMasterPk());
const masterEx = new ExchangeClient({ wallet: master, transport, signatureChainId: "0x66eee" });

const log: Array<Record<string, unknown>> = [];
const record = (entry: Record<string, unknown>) => {
  log.push({ at: new Date().toISOString(), ...entry });
  console.log(JSON.stringify(entry));
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function describe(err: unknown) {
  const e = err as { name?: string; message?: string; response?: unknown };
  return { name: e?.name, message: e?.message, response: e?.response };
}

type Agent = { address: string; name: string; validUntil: number | null };
async function snapshot(label: string): Promise<Agent[]> {
  const list = (await info.extraAgents({ user: master.address })) as Agent[];
  record({
    step: `${label}:extraAgents`,
    count: list.length,
    list: list.map((a) => ({
      ...a,
      validUntilIso: a.validUntil == null ? null : new Date(a.validUntil).toISOString(),
    })),
  });
  return list;
}

/** 新随机地址 + 名字（带 valid_until 后缀）批一把 agent；返回新地址。 */
async function approve(label: string, name: string): Promise<Hex> {
  const agent = privateKeyToAccount(generatePrivateKey()); // 私钥只在内存，不记录
  const agentName = `${name} valid_until ${Date.now() + HOUR_MS}`;
  try {
    const res = await masterEx.approveAgent({ agentAddress: agent.address, agentName });
    record({ step: label, name, agentName, agentAddress: agent.address, ok: true, res });
  } catch (err) {
    record({
      step: label,
      name,
      agentName,
      agentAddress: agent.address,
      ok: false,
      err: describe(err),
    });
  }
  await sleep(1000); // 下一笔 approveAgent 前隔 1s，避免毫秒 nonce 撞
  return agent.address;
}

const isNamed = (a: Agent) => a.name !== "";

record({ step: "master", address: master.address });
record({
  step: "master:state",
  perps: (await info.clearinghouseState({ user: master.address })).marginSummary,
});

// 1. 现状
const before = await snapshot("before");
const namedBefore = before.filter(isNamed);
const foreignNamed = namedBefore.filter((a) => !a.name.startsWith("sigla"));
record({
  step: "before:summary",
  named: namedBefore.length,
  unnamed: before.length - namedBefore.length,
  siglaNamed: namedBefore.filter((a) => a.name.startsWith("sigla")).map((a) => a.name),
  // sigla* 之外已有的 named agent：只记录，不删
  foreignNamed: foreignNamed.map((a) => ({ name: a.name, address: a.address })),
});

// 2. 补到 3 把 named
const fillNames = ["spike-a", "spike-b", "spike-c"];
const spikeAddresses: Record<string, Hex> = {};
let namedCount = namedBefore.length;
for (const name of fillNames) {
  if (namedCount >= 3) break;
  spikeAddresses[name] = await approve(`fill:${name}`, name);
  const list = await snapshot(`fill:${name}`);
  namedCount = list.filter(isNamed).length;
}
const full = await snapshot("full");

// 3. 第 4 把不同名
spikeAddresses["spike-d"] = await approve("fourth:spike-d", "spike-d");
const afterFourth = await snapshot("fourth:spike-d");
const evicted = full.filter((a) => !afterFourth.some((b) => b.address === a.address));
// approve 记的是 viem checksum 地址，extraAgents 返回全小写——比较前小写化（首轮日志里 fourthPresent:false 即此 bug）
record({
  step: "fourth:diff",
  fourthPresent: afterFourth.some((a) => a.address === spikeAddresses["spike-d"].toLowerCase()),
  evicted: evicted.map((a) => ({ name: a.name, address: a.address, validUntil: a.validUntil })),
});

// 4. 同名顶替：spike-a 第二把（现状若本来就有 3 把 named 且没批到 spike-a，这里是首次出现 spike-a，
//    等价于再测一次「第 4 把」——FINDINGS 按日志实际情况解读）
const oldA = afterFourth.find((a) => a.name === "spike-a");
spikeAddresses["spike-a#2"] = await approve("replace:spike-a", "spike-a");
const afterReplace = await snapshot("replace:spike-a");
record({
  step: "replace:diff",
  oldSpikeA: oldA ? { address: oldA.address, validUntil: oldA.validUntil } : null,
  oldGone: oldA ? !afterReplace.some((a) => a.address === oldA.address) : null,
  newPresent: afterReplace.some((a) => a.address === spikeAddresses["spike-a#2"].toLowerCase()),
  evicted:
    afterReplace.length < afterFourth.length
      ? afterFourth.filter((a) => !afterReplace.some((b) => b.address === a.address))
      : [],
});

writeFileSync(
  process.env.OUT ?? "named-agent.json",
  JSON.stringify({ master: master.address, spikeAddresses, log }, null, 2),
);
