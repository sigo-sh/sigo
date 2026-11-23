import { readFileSync } from "node:fs";

const d = JSON.parse(readFileSync(new URL("./raw.json", import.meta.url)));
for (const net of ["mainnet", "testnet"]) {
  const x = d[net];
  const cat = new Map(x.cats);
  const conc = new Map(x.concise);
  // cats 与 concise 的 category 是否一致
  let mismatch = 0;
  for (const [c, v] of cat) if (conc.get(c)?.category !== v) mismatch++;
  console.log(
    `\n==== ${net}: perpCategories=${cat.size} concise=${conc.size} mismatch=${mismatch} onlyInConcise=${[...conc.keys()].filter((k) => !cat.has(k)).length}`,
  );
  const valueCount = {};
  for (const v of cat.values())
    valueCount[JSON.stringify(v)] = (valueCount[JSON.stringify(v)] ?? 0) + 1;
  console.log("category 值域:", JSON.stringify(valueCount));
  // 按 dex 覆盖率
  const rows = [];
  let totLive = 0,
    totCat = 0;
  x.allMetas.forEach((m, i) => {
    const dexName = i === 0 ? "" : x.dexs[i]?.name;
    const live = m.universe.filter((a) => !a.isDelisted);
    const withCat = live.filter((a) => cat.has(a.name));
    const withDn = live.filter((a) => conc.get(a.name)?.displayName);
    const withKw = live.filter((a) => conc.get(a.name)?.keywords?.length);
    const vals = {};
    for (const a of withCat) vals[cat.get(a.name)] = (vals[cat.get(a.name)] ?? 0) + 1;
    totLive += live.length;
    totCat += withCat.length;
    if (net === "mainnet" || withCat.length > 0)
      rows.push([
        dexName || "(validator)",
        live.length,
        m.universe.length,
        withCat.length,
        withDn.length,
        withKw.length,
        JSON.stringify(vals),
      ]);
  });
  console.log("dex | live | total(含delisted) | 有category | 有displayName | 有keywords | 值分布");
  for (const r of rows) console.log(r.join(" | "));
  console.log(`合计 live=${totLive} 有category=${totCat}; dex 数=${x.allMetas.length}`);
  // category 挂在已 delisted 或不存在的 coin 上
  const liveNames = new Set(
    x.allMetas.flatMap((m) => m.universe.filter((a) => !a.isDelisted).map((a) => a.name)),
  );
  const allNames = new Set(x.allMetas.flatMap((m) => m.universe.map((a) => a.name)));
  const orphan = [...cat.keys()].filter((k) => !liveNames.has(k));
  console.log(
    "category 挂在非 live coin 上:",
    orphan.length,
    orphan.map((k) => k + (allNames.has(k) ? "(delisted)" : "(不存在)")).join(" "),
  );
  x.liveNames = liveNames;
  x.cat = cat;
}
// 与名单对比（mainnet 为主，testnet 也算）
const src = readFileSync(process.argv[2], "utf8");
function list(key) {
  const re = new RegExp(key + ':\\s*\\n?\\s*"([^"]*)"');
  const m = src.match(re);
  return m ? m[1].split(" ") : null;
}
const tradfi = {
  stocks: list("stocks"),
  indices: list("indices"),
  commodities: list("commodities"),
  fx: ["xyz:JPY", "xyz:EUR"],
  preipo: ["vntl:ANTHROPIC", "vntl:OPENAI", "vntl:SPACEX"],
  all: ["km:USBOND"],
};
const crypto = {
  ai: list("ai"),
  layer1: list("layer1"),
  layer2: list("layer2"),
  defi: list("defi"),
  gaming: list("gaming"),
  meme: list("meme"),
};
for (const net of ["mainnet", "testnet"]) {
  const { cat, liveNames } = d[net];
  console.log(`\n==== 名单 vs API (${net})`);
  const listed = new Set();
  for (const [tab, coins] of Object.entries(tradfi)) {
    const present = coins.filter((c) => liveNames.has(c));
    const agree = present.filter((c) => cat.get(c) === tab);
    const differ = present
      .filter((c) => cat.has(c) && cat.get(c) !== tab)
      .map((c) => `${c}=${cat.get(c)}`);
    const noCat = present.filter((c) => !cat.has(c));
    const absent = coins.filter((c) => !liveNames.has(c));
    coins.forEach((c) => listed.add(c));
    console.log(
      `tradfi.${tab}: 名单${coins.length} 本网live${present.length} API一致${agree.length} API不同[${differ.join(" ")}] API无类别[${noCat.join(" ")}] 本网不存在/已下架[${absent.join(" ")}]`,
    );
  }
  const tradKeys = ["stocks", "indices", "commodities", "fx", "preipo"];
  for (const k of tradKeys) {
    const extra = [...cat]
      .filter(([c, v]) => v === k && !listed.has(c) && liveNames.has(c))
      .map(([c]) => c);
    console.log(`API 有 ${k} 但名单没有 (${extra.length}): ${extra.join(" ")}`);
  }
  // crypto 子类：API 有没有 ai/defi/meme/layer1/layer2 值
  const cryptoVals = [...cat].filter(([, v]) =>
    ["ai", "defi", "meme", "layer1", "layer2", "gaming", "l1", "l2", "crypto", "Crypto"].includes(
      v,
    ),
  );
  console.log("API 中 crypto 系类别:", JSON.stringify(cryptoVals));
  // 名单 crypto 币是否有任何 API 类别（validator dex coin 名无前缀）
  const cryptoCoins = new Set(Object.values(crypto).flat());
  const hit = [...cryptoCoins].filter((c) => cat.has(c));
  console.log(`crypto 名单 ${cryptoCoins.size} 个 coin，API 有类别的: ${hit.length}`);
}
