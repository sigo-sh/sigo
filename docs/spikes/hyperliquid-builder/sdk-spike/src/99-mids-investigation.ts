/**
 * 调查 allMids 返回的 #NNNNN 形状 key（PRD 假设是 asset name）
 */
import * as hl from "@nktkas/hyperliquid";

async function main() {
  const transport = new hl.HttpTransport({ isTestnet: true });
  const info = new hl.InfoClient({ transport });

  const mids = await info.allMids();
  const allKeys = Object.keys(mids);
  console.log("total mids keys:", allKeys.length);

  const named = allKeys.filter((k) => /^[A-Z0-9]+$/.test(k));
  const atPrefixed = allKeys.filter((k) => k.startsWith("@"));
  const hashPrefixed = allKeys.filter((k) => k.startsWith("#"));
  const colonNotation = allKeys.filter((k) => k.includes(":"));
  const other = allKeys.filter(
    (k) => !/^[A-Z0-9]+$/.test(k) && !k.startsWith("@") && !k.startsWith("#") && !k.includes(":"),
  );

  console.log("\n=== key 类型分布 ===");
  console.log(`  asset name (e.g. BTC):       ${named.length}`);
  console.log(`  @prefix (spot):              ${atPrefixed.length}`);
  console.log(`  #prefix (?):                 ${hashPrefixed.length}`);
  console.log(`  contains ':' (HIP-3 dex):    ${colonNotation.length}`);
  console.log(`  other:                       ${other.length}`);

  console.log("\n=== 各类型样例 5 个 ===");
  console.log("named:", named.slice(0, 5));
  console.log("@spot:", atPrefixed.slice(0, 5));
  console.log("#:    ", hashPrefixed.slice(0, 5));
  console.log("colon:", colonNotation.slice(0, 5));
  console.log("other:", other.slice(0, 5));

  console.log("\n=== BTC / ETH / SOL 在不在 mids ===");
  console.log("BTC:", mids["BTC"]);
  console.log("ETH:", mids["ETH"]);
  console.log("SOL:", mids["SOL"]);

  console.log("\n=== meta universe vs mids 名称对账 ===");
  const meta = await info.meta();
  const universeNames = new Set(meta.universe.map((m) => m.name));
  const namedInMids = new Set(named);
  const missingInMids = [...universeNames].filter((n) => !namedInMids.has(n)).slice(0, 10);
  const extraInMids = [...namedInMids].filter((n) => !universeNames.has(n)).slice(0, 10);
  console.log(`  universe 有 ${universeNames.size} 个 perp，mids 命名 key ${namedInMids.size} 个`);
  console.log(`  universe 在 mids 中缺失（前 10）:`, missingInMids);
  console.log(`  mids 中 universe 无对应（前 10）:`, extraInMids);

  console.log("\n=== 抽 1 个 # 前缀 key 看相关上下文 ===");
  if (hashPrefixed.length > 0) {
    const k = hashPrefixed[0];
    console.log(`  ${k} = ${mids[k]}`);
    console.log(
      "  → 可能是 HL spotMeta 或某种 internal index，PRD §D2 mid 查询逻辑应该按 asset name 索引，忽略其他",
    );
  }
}

main().catch((e) => {
  console.error("FAILED:", e);
  process.exit(1);
});
