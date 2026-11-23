// 实测 HL 资产类别元数据：perpDexs / meta / perpCategories / perpConciseAnnotations / perpAnnotation
import { writeFileSync } from "node:fs";

const NETS = {
  mainnet: "https://api.hyperliquid.xyz/info",
  testnet: "https://api.hyperliquid-testnet.xyz/info",
};
async function post(url, body) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) return { __error: r.status, text: await r.text() };
  return r.json();
}
const out = {};
for (const [net, url] of Object.entries(NETS)) {
  const dexs = await post(url, { type: "perpDexs" });
  const cats = await post(url, { type: "perpCategories" });
  const concise = await post(url, { type: "perpConciseAnnotations" });
  const allMetas = await post(url, { type: "allPerpMetas" });
  const spotMeta = await post(url, { type: "spotMeta" });
  const samples = {};
  for (const coin of [
    "BTC",
    "HYPE",
    "xyz:NVDA",
    "xyz:GOLD",
    "vntl:OPENAI",
    "km:US500",
    "xyz:EUR",
    "cash:USA500",
  ]) {
    samples[coin] = await post(url, { type: "perpAnnotation", coin });
  }
  out[net] = {
    dexs,
    cats,
    concise,
    allMetas,
    spotMetaKeys: Object.keys(spotMeta),
    spotTokenKeys: Object.keys(spotMeta.tokens?.[0] ?? {}),
    spotUniverseKeys: Object.keys(spotMeta.universe?.[0] ?? {}),
    samples,
  };
  // 为 dex 顺序对齐拿 meta per dex（allPerpMetas 若失败再逐 dex）
}
writeFileSync(new URL("./raw.json", import.meta.url), JSON.stringify(out, null, 1));
console.log("ok");
