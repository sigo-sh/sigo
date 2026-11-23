// 只读探针：拉 userNonFundingLedgerUpdates 全量，统计 delta 类型与形状。
// 用法：node probe-ledger.mjs <testnet|mainnet> <addr...>
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [net, ...addrs] = process.argv.slice(2);
const url =
  net === "mainnet"
    ? "https://api.hyperliquid.xyz/info"
    : "https://api.hyperliquid-testnet.xyz/info";
const rawDir = join(dirname(fileURLToPath(import.meta.url)), "..", "raw");

async function info(body) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
}

for (const user of addrs) {
  let rows;
  try {
    rows = await info({
      type: "userNonFundingLedgerUpdates",
      user: user.toLowerCase(),
      startTime: 0,
    });
  } catch (e) {
    console.log(`\n## ${net} ${user} ERROR ${e.message}`);
    continue;
  }
  writeFileSync(join(rawDir, `${net}-${user.toLowerCase()}.json`), JSON.stringify(rows, null, 1));
  const types = {};
  for (const r of rows) {
    const t = r.delta?.type;
    types[t] ??= { n: 0, sample: r.delta };
    types[t].n++;
  }
  const times = rows.map((r) => r.time);
  console.log(
    `\n## ${net} ${user} rows=${rows.length} first=${times.length ? new Date(Math.min(...times)).toISOString() : "-"} last=${times.length ? new Date(Math.max(...times)).toISOString() : "-"}`,
  );
  for (const [t, v] of Object.entries(types))
    console.log(`  ${t} ×${v.n}  ${JSON.stringify(v.sample)}`);
}
