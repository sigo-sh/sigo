// SIGLA-894 spike：HL 批量 ctx WS 订阅（allDexsAssetCtxs / fastAssetCtxs）实测 vs 现行 5 路 HTTP 轮询。
// 用法：node probe.mjs [mainnet|testnet] [秒数=60]  —— 零依赖，Node ≥ 22（原生 WebSocket / fetch）。
import { inflateRawSync } from "node:zlib";

const NET = process.argv[2] ?? "mainnet";
const SECS = Number(process.argv[3] ?? 60);
const HOST = NET === "testnet" ? "api.hyperliquid-testnet.xyz" : "api.hyperliquid.xyz";

async function info(body) {
  const t0 = performance.now();
  const res = await fetch(`https://${HOST}/info`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  const t1 = performance.now();
  const json = res.ok ? JSON.parse(text) : null;
  return {
    status: res.status,
    bytes: Buffer.byteLength(text),
    fetchMs: t1 - t0,
    parseMs: performance.now() - t1,
    json,
  };
}

// ---- 1. 基线：现行轮询 = 主 dex metaAndAssetCtxs + 可发现 HIP-3 dex 各一份 ----
const [cats, allMetas, dexs] = await Promise.all([
  info({ type: "perpCategories" }),
  info({ type: "allPerpMetas" }),
  info({ type: "perpDexs" }),
]);
// 可发现 dex = perpCategories 里出现过的 HIP-3 前缀（与 deriveDiscoverablePerpDexes 同口径的近似）
const discoverable = [
  ...new Set(
    (cats.json ?? [])
      .map(([coin]) => coin)
      .filter((c) => c.includes(":"))
      .map((c) => c.split(":")[0]),
  ),
].sort();
const baseline = [await info({ type: "metaAndAssetCtxs" })];
for (const dex of discoverable) baseline.push(await info({ type: "metaAndAssetCtxs", dex }));
const ok = baseline.filter((r) => r.status === 200);
const metaBytes = ok.reduce((s, r) => s + Buffer.byteLength(JSON.stringify(r.json[0])), 0);
const ctxBytes = ok.reduce((s, r) => s + Buffer.byteLength(JSON.stringify(r.json[1])), 0);

const dexNames = (dexs.json ?? []).map((d) => (d === null ? "" : d.name));
const metaLens = new Map(
  (allMetas.json ?? []).map((m, i) => [dexNames[i] ?? `#${i}`, m.universe.length]),
);

console.log(
  JSON.stringify(
    {
      net: NET,
      discoverable,
      baseline: {
        requests: baseline.length,
        statuses: baseline.map((r) => r.status),
        totalBytes: baseline.reduce((s, r) => s + r.bytes, 0),
        perReqBytes: baseline.map((r) => r.bytes),
        metaPartBytes: metaBytes,
        ctxPartBytes: ctxBytes,
        parseMsNode: +baseline.reduce((s, r) => s + r.parseMs, 0).toFixed(1),
      },
      allPerpMetas: {
        bytes: allMetas.bytes,
        dexCount: allMetas.json?.length,
        perpDexsCount: dexNames.length,
      },
    },
    null,
    2,
  ),
);

// ---- 2. WS：同时订阅两路，统计 SECS 秒 ----
const stats = {
  allDexsAssetCtxs: { frames: [], firstShape: null },
  fastAssetCtxs: { frames: [] },
};
const ws = new WebSocket(`wss://${HOST}/ws`);
const t0 = performance.now();
ws.onopen = () => {
  ws.send(JSON.stringify({ method: "subscribe", subscription: { type: "allDexsAssetCtxs" } }));
  ws.send(JSON.stringify({ method: "subscribe", subscription: { type: "fastAssetCtxs" } }));
};
ws.onmessage = async (ev) => {
  const raw =
    typeof ev.data === "string"
      ? ev.data
      : Buffer.from(await ev.data.arrayBuffer()).toString("utf8");
  const tRecv = performance.now();
  const msg = JSON.parse(raw);
  const parseMs = performance.now() - tRecv;
  const at = +((tRecv - t0) / 1000).toFixed(2);
  if (msg.channel === "subscriptionResponse" || msg.channel === "pong") return;
  if (msg.channel === "error") return console.log("WS error", msg.data);
  if (msg.channel === "allDexsAssetCtxs") {
    const ctxs = msg.data.ctxs;
    const s = stats.allDexsAssetCtxs;
    if (!s.firstShape) {
      s.firstShape = {
        dexCount: ctxs.length,
        dexes: ctxs.map(([d, arr]) => `${d || "<main>"}:${arr.length}`).slice(0, 12),
        // 与 allPerpMetas universe 长度逐 dex 比对（下标对齐的前提）
        lenMismatch: ctxs
          .filter(([d, arr]) => metaLens.has(d) && metaLens.get(d) !== arr.length)
          .map(([d, arr]) => [d, arr.length, metaLens.get(d)]),
        missingDiscoverable: discoverable.filter((d) => !ctxs.some(([x]) => x === d)),
        sampleCtx: ctxs[0]?.[1]?.[0],
        totalAssets: ctxs.reduce((n, [, a]) => n + a.length, 0),
      };
    }
    s.frames.push({
      at,
      bytes: Buffer.byteLength(raw),
      dexCount: ctxs.length,
      assets: ctxs.reduce((n, [, a]) => n + a.length, 0),
      parseMs,
    });
  } else if (msg.channel === "fastAssetCtxs") {
    const b64 = typeof msg.data === "string" ? msg.data : null;
    let coins = null,
      inflated = null,
      shape = null;
    if (b64) {
      const buf = inflateRawSync(Buffer.from(b64, "base64"));
      inflated = buf.length;
      const obj = JSON.parse(buf.toString("utf8"));
      coins = Object.keys(obj).length;
      if (stats.fastAssetCtxs.frames.length === 0) shape = Object.entries(obj).slice(0, 3);
    } else {
      shape = typeof msg.data;
    }
    stats.fastAssetCtxs.frames.push({
      at,
      wireBytes: Buffer.byteLength(raw),
      inflated,
      coins,
      ...(shape ? { shape } : {}),
    });
  } else {
    console.log("other channel", msg.channel);
  }
};
setTimeout(() => {
  ws.close();
  const summarize = (frames, key) => {
    if (frames.length === 0) return { frames: 0 };
    const gaps = frames.slice(1).map((f, i) => +(f.at - frames[i].at).toFixed(2));
    const vals = frames.map((f) => f[key]);
    return {
      frames: frames.length,
      medianGapS: gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)],
      minGapS: gaps[0],
      maxGapS: gaps.at(-1),
      firstBytes: frames[0][key],
      medianBytes: [...vals].sort((a, b) => a - b)[Math.floor(vals.length / 2)],
      bytesPer10s: Math.round((vals.reduce((a, b) => a + b, 0) / SECS) * 10),
    };
  };
  const a = stats.allDexsAssetCtxs;
  const f = stats.fastAssetCtxs;
  console.log(
    JSON.stringify(
      {
        windowS: SECS,
        allDexsAssetCtxs: {
          ...summarize(a.frames, "bytes"),
          firstShape: a.firstShape,
          dexCountVaries: new Set(a.frames.map((x) => x.dexCount)).size > 1,
          assetCountRange: [
            Math.min(...a.frames.map((x) => x.assets)),
            Math.max(...a.frames.map((x) => x.assets)),
          ],
          maxParseMsNode: Math.max(...a.frames.map((x) => x.parseMs)).toFixed(1),
        },
        fastAssetCtxs: {
          ...summarize(f.frames, "wireBytes"),
          firstInflated: f.frames[0]?.inflated,
          firstCoins: f.frames[0]?.coins,
          laterCoinsMedian:
            f.frames.length > 1
              ? f.frames
                  .slice(1)
                  .map((x) => x.coins)
                  .sort((x, y) => x - y)[Math.floor((f.frames.length - 1) / 2)]
              : null,
          firstShape: f.frames[0]?.shape,
        },
      },
      null,
      2,
    ),
  );
  process.exit(0);
}, SECS * 1000);
