/**
 * Spike（SIGLA-1700 / ADR-0207 §5）：mainnet 上 HL named agent 的真实上限、valid_until 上限、
 * 到期清理时序、满额时同名顶替、`sigla-<6 位 base32>` 名称格式能否通过。
 *
 * 官方口径（exchange-endpoint「Approve an API wallet」）：
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-an-api-wallet
 *   1 unnamed + 最多 3 named（子账户另各 2 named）；`valid_until {timestamp}` 追加在名字后，最多 180 天。
 * 剪枝口径（nonces-and-api-wallets）：同名 ApproveAgent 顶替 / 到期 / 账户无资金 时 prune。
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets
 * testnet 前情：SIGLA-1473 批到第 5 把都放行（docs/spikes/hl-named-agent-fourth-approve/FINDINGS.md）。
 *
 * 步骤（PHASE=all，默认）：
 *   1. 现状快照 + 资金检查（HL 拒零资产地址的 approveAgent）
 *   2. 上限：依次批 `sigla-<6 位 base32> valid_until <now+2h>`，直到首次被拒或 MAX_NEW 把；记录有无淘汰
 *   3. 满额同名顶替：被拒后对 SACRIFICE_NAME（或第一把 cap 名）换新地址重批，看是否放行、旧地址是否消失
 *   4. valid_until：同一名额依次批 无后缀 / 180d−1h / 180d+1h / 365d，记录接受与否 + 链上实存 validUntil
 *   5. 清理 + 剪枝时序：所有 spike 名字同名顶到新随机地址、valid_until = now+60s，轮询 extraAgents 记录消失时刻
 *   6. 剪枝后再批一把新名字（60s 到期），确认名额已释放
 * PHASE=cleanup：读 OUT 里记下的 spike 名字，只跑第 5 步（中途断了补跑用）。
 *
 * 安全：agent 私钥全部一次性生成、只在内存、不落盘——被批的 agent 无人持有。既有非 spike agent 只记录不碰。
 * master 私钥从 ENV_FILE 的 MASTER_PK_VAR（默认 SPIKE_MAINNET_PK）读，不经 shell；
 * 必须 CONFIRM_MAINNET=<master 地址> 才会发写动作。
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { ExchangeClient, HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const PHASE = process.env.PHASE ?? "all";
const OUT = process.env.OUT ?? "result.json";
const MAX_NEW = Number(process.env.MAX_NEW ?? 8); // 上限探测最多新批几把，防失控
const PRUNE_WAIT_MS = Number(process.env.PRUNE_WAIT_MIN ?? 20) * MINUTE_MS;
const POLL_MS = 15 * 1000;
// 满额时拿来做同名顶替 / valid_until 实验的既有 agent 名（大佬指定可牺牲）；清理后它会到期消失
const SACRIFICE_NAME = process.env.SACRIFICE_NAME || null;

const transport = new HttpTransport({ isTestnet: false });
const info = new InfoClient({ transport });

function loadMasterPk(): Hex {
  const varName = process.env.MASTER_PK_VAR ?? "SPIKE_MAINNET_PK";
  const envFile = process.env.ENV_FILE;
  if (!envFile) throw new Error("ENV_FILE 未设置");
  const line = readFileSync(envFile, "utf8")
    .split("\n")
    .find((l) => l.startsWith(`${varName}=`));
  if (!line) throw new Error(`${varName} not found in ${envFile}`);
  return line.slice(varName.length + 1).trim() as Hex;
}
const master = privateKeyToAccount(loadMasterPk());
// mainnet signatureChainId = Arbitrum One（42161），与 NetworkConfig 一致
const masterEx = new ExchangeClient({ wallet: master, transport, signatureChainId: "0xa4b1" });

// ---------- 日志：每条即时落盘，中途断了也留证据 ----------
type State = { master: string; spikeNames: string[]; log: Array<Record<string, unknown>> };
const state: State =
  (PHASE === "cleanup" || PHASE === "followup") && existsSync(OUT)
    ? (JSON.parse(readFileSync(OUT, "utf8")) as State)
    : { master: master.address, spikeNames: [], log: [] };
const flush = () => writeFileSync(OUT, JSON.stringify(state, null, 2));
const record = (entry: Record<string, unknown>) => {
  state.log.push({ at: new Date().toISOString(), ...entry });
  console.log(JSON.stringify(entry));
  flush();
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const iso = (ms: number | null) => (ms == null ? null : new Date(ms).toISOString());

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
    named: list.filter((a) => a.name !== "").length,
    list: list.map((a) => ({ ...a, validUntilIso: iso(a.validUntil) })),
  });
  return list;
}

/** 新随机地址批一把 agent。validUntil 为 null 时不带后缀。返回是否被接受与新地址（小写）。 */
async function approve(label: string, name: string, validUntil: number | null) {
  const agent = privateKeyToAccount(generatePrivateKey()); // 私钥只在内存
  const agentName = validUntil == null ? name : `${name} valid_until ${validUntil}`;
  if (!state.spikeNames.includes(name)) state.spikeNames.push(name);
  let ok = false;
  try {
    const res = await masterEx.approveAgent({ agentAddress: agent.address, agentName });
    ok = true;
    record({
      step: label,
      agentName,
      agentAddress: agent.address,
      validUntilIso: iso(validUntil),
      ok,
      res,
    });
  } catch (err) {
    record({
      step: label,
      agentName,
      agentAddress: agent.address,
      validUntilIso: iso(validUntil),
      ok,
      err: describe(err),
    });
  }
  await sleep(1100); // 毫秒 nonce 留间隔
  return { ok, address: agent.address.toLowerCase() };
}

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
const deviceName = () => `sigla-${Array.from(randomBytes(6), (b) => BASE32[b % 32]).join("")}`; // ADR-0207 §5 格式

// ---------- 第 5 步：同名顶到无人地址 + 60s 到期，测剪枝时序 ----------
async function cleanupAndMeasurePrune() {
  const names = [...state.spikeNames];
  record({ step: "cleanup:start", names });
  const expiresAt = Date.now() + MINUTE_MS + names.length * 1500;
  for (const name of names) await approve(`cleanup:${name}`, name, expiresAt);
  record({ step: "cleanup:expiresAt", expiresAtIso: iso(expiresAt) });

  const goneAt: Record<string, string> = {};
  const deadline = expiresAt + PRUNE_WAIT_MS;
  while (Date.now() < deadline) {
    const list = (await info.extraAgents({ user: master.address })) as Agent[];
    for (const name of names) {
      if (!goneAt[name] && !list.some((a) => a.name === name))
        goneAt[name] = new Date().toISOString();
    }
    if (names.every((n) => goneAt[n])) break;
    await sleep(POLL_MS);
  }
  record({
    step: "cleanup:pruned",
    expiresAtIso: iso(expiresAt),
    goneAt,
    stillListed: names.filter((n) => !goneAt[n]),
    pollIntervalSec: POLL_MS / 1000,
  });
  return names.every((n) => goneAt[n]);
}

// ---------- 主流程 ----------
record({ step: "master", address: master.address, phase: PHASE });
if (process.env.CONFIRM_MAINNET?.toLowerCase() !== master.address.toLowerCase()) {
  record({ step: "abort", reason: "CONFIRM_MAINNET 与 master 地址不符，只做只读快照" });
  await snapshot("readonly");
  process.exit(1);
}

if (PHASE === "followup") {
  // 首轮发现：同名顶替后有 pending agent removal 窗口；已到期 agent 仍挂在 extraAgents。
  // 本阶段：①已到期但仍在列的 agent 是否还占名额 ②量 pending removal 窗口 ③重测 valid_until。
  state.log.push({ at: new Date().toISOString(), step: "followup:start" });
  /** pending removal 时每 2s 重试，最多 90s；记录等待时长。 */
  const approveRetry = async (label: string, name: string, vu: number | null) => {
    const t0 = Date.now();
    for (let attempt = 1; ; attempt++) {
      const before = state.log.length;
      const r = await approve(`${label}#${attempt}`, name, vu);
      const last = state.log[before] as { err?: { message?: string } } | undefined;
      const pending = !r.ok && last?.err?.message?.includes("pending agent removal");
      if (!pending || Date.now() - t0 > 90_000) {
        record({ step: `${label}:result`, ok: r.ok, attempts: attempt, waitedMs: Date.now() - t0 });
        return r;
      }
      await sleep(2000);
    }
  };
  await snapshot("followup:before");
  const fresh = deviceName();
  const slot = await approveRetry("followup:expired-slot", fresh, Date.now() + 30 * MINUTE_MS);
  const name = slot.ok ? fresh : (SACRIFICE_NAME ?? fresh);
  await snapshot("followup:slot");
  const now = Date.now();
  const cases: Array<[string, number | null]> = [
    ["180d-1h", now + 180 * DAY_MS - HOUR_MS],
    ["180d+1h", now + 180 * DAY_MS + HOUR_MS],
    ["365d", now + 365 * DAY_MS],
    ["past-1h", now - HOUR_MS],
    ["none", null],
  ];
  for (const [label, vu] of cases) {
    await approveRetry(`followup:vu:${label}`, name, vu);
    const list = await snapshot(`followup:vu:${label}`);
    const stored = list.find((a) => a.name === name);
    record({ step: `followup:vu:${label}:stored`, name, requestedIso: iso(vu), storedIso: iso(stored?.validUntil ?? null) });
  }
  // 收尾：顶到 60s 到期
  await approveRetry("followup:cleanup", name, Date.now() + MINUTE_MS);
  await snapshot("followup:end");
  process.exit(0);
}

if (PHASE === "cleanup") {
  await cleanupAndMeasurePrune();
  await snapshot("after-cleanup");
  process.exit(0);
}

// 1. 现状 + 资金
const perps = (await info.clearinghouseState({ user: master.address })).marginSummary;
const spot = (await info.spotClearinghouseState({ user: master.address })).balances;
record({ step: "master:funds", perps, spot });
const before = await snapshot("before");
record({
  step: "before:summary",
  foreign: before.map((a) => ({
    name: a.name,
    address: a.address,
    validUntilIso: iso(a.validUntil),
  })),
});

// 2. 上限：sigla-<6 位 base32> 依次新批，直到首次被拒；顺带记录是否淘汰了既有 agent
const capNames: string[] = [];
let rejectedAt: number | null = null;
let prev = before;
for (let i = 1; i <= MAX_NEW; i++) {
  const name = deviceName();
  const { ok } = await approve(`cap:${i}`, name, Date.now() + 2 * HOUR_MS);
  const list = await snapshot(`cap:${i}`);
  record({
    step: `cap:${i}:evicted`,
    evicted: prev.filter((a) => !list.some((b) => b.address === a.address)),
  });
  prev = list;
  if (!ok) {
    rejectedAt = i;
    record({
      step: "cap:rejected",
      attempt: i,
      namedOnChain: list.filter((a) => a.name !== "").length,
    });
    break;
  }
  capNames.push(name);
}
record({ step: "cap:summary", rejectedAt, accepted: capNames.length, maxNew: MAX_NEW });

// 3. 满额同名顶替（模拟「选一台旧设备顶掉」）：优先用大佬指定的牺牲名 SACRIFICE_NAME
const slotName = SACRIFICE_NAME ?? capNames[0] ?? null;
if (rejectedAt != null && slotName) {
  const beforeReplace = await snapshot("replace:before");
  const oldAddr = beforeReplace.find((a) => a.name === slotName)?.address ?? null;
  const { ok, address } = await approve("replace:when-full", slotName, Date.now() + 2 * HOUR_MS);
  const after = await snapshot("replace:after");
  record({
    step: "replace:diff",
    ok,
    name: slotName,
    oldGone: oldAddr ? !after.some((a) => a.address === oldAddr) : null,
    newPresent: after.some((a) => a.address === address),
  });
}

// 4. valid_until 上限：在同一个名额上反复同名顶替（满额时用 slotName，否则新开 spk-vu）
const vuName = rejectedAt != null ? slotName : "spk-vu";
if (vuName) {
  const now = Date.now();
  const vuCases: Array<[string, number | null]> = [
    ["none", null],
    ["180d-1h", now + 180 * DAY_MS - HOUR_MS],
    ["180d+1h", now + 180 * DAY_MS + HOUR_MS],
    ["365d", now + 365 * DAY_MS],
  ];
  for (const [label, vu] of vuCases) {
    await approve(`vu:${label}`, vuName, vu);
    const list = await snapshot(`vu:${label}`);
    const stored = list.find((a) => a.name === vuName);
    record({
      step: `vu:${label}:stored`,
      name: vuName,
      requestedIso: iso(vu),
      storedIso: iso(stored?.validUntil ?? null),
      clamped: vu != null && stored?.validUntil != null && stored.validUntil !== vu,
    });
  }
}

// 5. 清理 + 剪枝时序
const allPruned = await cleanupAndMeasurePrune();

// 6. 名额是否随剪枝释放
if (allPruned && rejectedAt != null) {
  const { ok } = await approve("post-prune:new", deviceName(), Date.now() + MINUTE_MS);
  record({ step: "post-prune:slotFreed", ok });
}
await snapshot("end");
