/**
 * Spike 01: InfoClient testnet 连通性 + PerpMarket 数据结构验证
 *
 * 验证什么：
 * - SDK 能连 HL testnet
 * - perpetuals universe 结构与 PRD §D2 假设对齐
 * - 取到 5 sig figs / MAX_PERP_DECIMALS=6 规则所需的 szDecimals
 * - mids 数据形状
 */
import * as hl from "@nktkas/hyperliquid";

async function main() {
  const transport = new hl.HttpTransport({ isTestnet: true });
  const info = new hl.InfoClient({ transport });

  console.log("=== 1. meta() / universe ===");
  const meta = await info.meta();
  console.log("universe size:", meta.universe.length);
  console.log("first 10 markets:");
  for (const m of meta.universe.slice(0, 10)) {
    console.log(
      `  ${m.name.padEnd(8)} szDecimals=${m.szDecimals} maxLeverage=${m.maxLeverage} onlyIsolated=${m.onlyIsolated ?? false} isDelisted=${m.isDelisted ?? false}`,
    );
  }

  // PRD §D2 关键断言：name 是 PK，可作 PerpMarket.coin
  const hasNameField = meta.universe.every((m) => typeof m.name === "string" && m.name.length > 0);
  console.log("\n[assert] every market has stable string name (PRD §D2 PK):", hasNameField);

  // PRD §D2 HIP-3 边界：v1 过滤带 `dex:asset` 前缀的市场（如 `xyz:XYZ100`）
  const hip3Like = meta.universe.filter((m) => m.name.includes(":"));
  console.log(
    `\n[info] HIP-3-prefixed assets (will be filtered in v1):`,
    hip3Like.length,
    hip3Like.map((m) => m.name),
  );

  console.log("\n=== 2. allMids() ===");
  const mids = await info.allMids();
  const sampleKeys = Object.keys(mids).slice(0, 5);
  console.log("sample mids:");
  for (const k of sampleKeys) {
    console.log(`  ${k.padEnd(8)} = ${mids[k]}`);
  }

  console.log(
    "\n=== 3. PRD §D2 价格规则验证（依据 HL doc 5 sig fig + MAX_PERP_DECIMALS - szDecimals）===",
  );
  // 取一个常见币（BTC / ETH）做 sanity check
  const btc = meta.universe.find((m) => m.name === "BTC");
  if (btc) {
    const allowedDecimals = 6 - btc.szDecimals;
    console.log(
      `BTC: szDecimals=${btc.szDecimals}, MAX_PERP_DECIMALS=6, allowed price decimals=${allowedDecimals}`,
    );
    console.log(`  → BTC 价格 max 5 sig figs 且 max ${allowedDecimals} 位小数`);
    console.log(`  → 例: 50000 ✅ / 50000.1 ❌（6 sig figs）/ 49999.5 ❌（6 sig figs）`);
  }

  console.log("\n=== spike 01 OK ===");
}

main().catch((e) => {
  console.error("spike 01 FAILED:", e);
  process.exit(1);
});
