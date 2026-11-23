// fixture 漂移探针（ADR-0050）——防 mock 静默腐烂。
//
//   pnpm -C apps/web e2e:check-fixtures
//
// 重拉 HL testnet 的 /info 响应，与已录制的 recordings 对比**键结构**（忽略值/数组长度）。
// HL 改 shape（增删字段）时报警并 exit 1；键结构不变则通过。用于 nightly（需出网到 testnet）。
// 完整刷新（含 WS 帧）走 `pnpm e2e:record` 后 review git diff。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { privateKeyToAccount } from "viem/accounts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REC = path.join(HERE, "..", "mocks", "recordings");
const INFO = "https://api.hyperliquid-testnet.xyz/info";

// PK 优先 env（CI secret），回退 .env.local（本地）。**仅用于派生 user 地址**查用户级 /info。
function resolvePk() {
  const fromEnv = process.env.DEV_WALLET_PK?.trim();
  if (fromEnv) return fromEnv;
  const envPath = path.join(HERE, "..", "..", ".env.local");
  if (!fs.existsSync(envPath)) return null;
  return (
    fs
      .readFileSync(envPath, "utf-8")
      .match(/^DEV_WALLET_PK=(.+)$/m)?.[1]
      ?.trim() ?? null
  );
}

// 无 key 时的降级地址：本探针只要一个**地址**（私钥仅是派生手段），故无 key 不必编一把假私钥
// 塞进 CI——直接用一个无活动地址，用户级 /info 会返空，下面的空数组分支自会跳过对比，公共口
// （meta / metaAndAssetCtxs / outcomeMeta）照常查。降级是合法档位，但**必须出声**。
const NO_ACTIVITY_ADDRESS = "0x0000000000000000000000000000000000000001";

const pk = resolvePk();
if (!pk) {
  console.warn(
    "⚠ 无 DEV_WALLET_PK（env 或 apps/web/.env.local）→ 降级：只查公共口 shape，" +
      "用户级（clearinghouseState / frontendOpenOrders / userFills）本轮不做漂移对比。",
  );
}
const USER = pk ? privateKeyToAccount(pk).address : NO_ACTIVITY_ADDRESS;

/** 递归收集对象的键路径集合（数组降进首元素、标 []，忽略长度与值）。 */
function keyPaths(value, prefix = "", out = new Set()) {
  if (Array.isArray(value)) {
    if (value.length > 0) keyPaths(value[0], `${prefix}[]`, out);
    return out;
  }
  if (value && typeof value === "object") {
    for (const k of Object.keys(value)) {
      const p = prefix ? `${prefix}.${k}` : k;
      out.add(p);
      keyPaths(value[k], p, out);
    }
  }
  return out;
}

async function fetchInfo(type, extra = {}) {
  const res = await fetch(INFO, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type, ...extra }),
  });
  if (!res.ok) throw new Error(`/info ${type} → ${res.status}`);
  return res.json();
}

// 录制文件 → (type, 用户级 extra)
const CHECKS = [
  ["info-meta.json", "meta", {}],
  ["info-metaAndAssetCtxs.json", "metaAndAssetCtxs", {}],
  ["info-outcomeMeta.json", "outcomeMeta", {}],
  ["info-clearinghouseState.json", "clearinghouseState", { user: USER }],
  ["info-frontendOpenOrders.json", "frontendOpenOrders", { user: USER }],
  ["info-userFills.json", "userFills", { user: USER }],
];

let drift = false;
for (const [file, type, extra] of CHECKS) {
  const p = path.join(REC, file);
  if (!fs.existsSync(p)) {
    console.warn(`  ⚠ ${file} 未录制，跳过`);
    continue;
  }
  const recordedRaw = JSON.parse(fs.readFileSync(p, "utf-8"));
  const liveRaw = await fetchInfo(type, extra);
  // 用户级数组（orders/fills）任一侧为空则无 shape 可比，跳过（防账户变动误报）
  const emptyArr = (v) => Array.isArray(v) && v.length === 0;
  if (emptyArr(recordedRaw) || emptyArr(liveRaw)) {
    console.log(`~ ${type} 数据为空，跳过 shape 对比`);
    continue;
  }
  const recorded = keyPaths(recordedRaw);
  const live = keyPaths(liveRaw);
  const added = [...live].filter((k) => !recorded.has(k));
  const removed = [...recorded].filter((k) => !live.has(k));
  if (added.length || removed.length) {
    drift = true;
    console.error(`✗ ${type} 键结构漂移：`);
    if (added.length) console.error(`    + 新增: ${added.join(", ")}`);
    if (removed.length) console.error(`    - 消失: ${removed.join(", ")}`);
  } else {
    console.log(`✓ ${type} 键结构一致`);
  }
}

if (drift) {
  console.error("\nfixture 与 HL testnet shape 漂移 → 跑 `pnpm e2e:record` 刷新并 review。");
  process.exit(1);
}
console.log("\n所有 /info fixture 键结构与 HL testnet 一致。");
