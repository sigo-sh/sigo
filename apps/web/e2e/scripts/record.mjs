// e2e fixture recorder（ADR-0050）——抓 HL testnet 真帧为确定性层 ground truth。
//
//   pnpm -C apps/web e2e:record
//
// 用户级 /info 与 WS channel 需地址：从 apps/web/.env.local 的 DEV_WALLET_PK 派生 master 地址。
// 输出落 e2e/mocks/recordings/：info-<type>.json 与 ws-<channel>.json。
// 帧漂移时重跑刷新；review diff 确认 shape 没崩。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { privateKeyToAccount } from "viem/accounts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, "..", "mocks", "recordings");
const INFO = "https://api.hyperliquid-testnet.xyz/info";
const WS = "wss://api.hyperliquid-testnet.xyz/ws";

fs.mkdirSync(OUT, { recursive: true });

// ── 解析 master 地址 ──
const envPath = path.join(HERE, "..", "..", ".env.local");
const env = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf-8") : "";
const pk = env.match(/^DEV_WALLET_PK=(.+)$/m)?.[1]?.trim();
if (!pk) throw new Error("apps/web/.env.local 缺 DEV_WALLET_PK，无法录用户级帧");
const USER = privateKeyToAccount(pk).address;
console.log("[record] master =", USER);

const write = (name, data) => {
  fs.writeFileSync(path.join(OUT, name), `${JSON.stringify(data, null, 2)}\n`);
  console.log(`  ✓ ${name} (${JSON.stringify(data).length}B)`);
};

// ── 公共 + 用户级 /info ──
async function info(type, extra = {}) {
  const res = await fetch(INFO, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type, ...extra }),
  });
  if (!res.ok) throw new Error(`/info ${type} → ${res.status}`);
  return res.json();
}

console.log("[record] /info …");
const infoJobs = [
  ["info-meta.json", () => info("meta")],
  ["info-metaAndAssetCtxs.json", () => info("metaAndAssetCtxs")],
  ["info-spotMetaAndAssetCtxs.json", () => info("spotMetaAndAssetCtxs")],
  ["info-outcomeMeta.json", () => info("outcomeMeta")],
  ["info-clearinghouseState.json", () => info("clearinghouseState", { user: USER })],
  ["info-spotClearinghouseState.json", () => info("spotClearinghouseState", { user: USER })],
  ["info-frontendOpenOrders.json", () => info("frontendOpenOrders", { user: USER })],
  ["info-userFills.json", () => info("userFills", { user: USER })],
];
for (const [name, fn] of infoJobs) {
  try {
    write(name, await fn());
  } catch (e) {
    console.warn(`  ! ${name} 跳过: ${String(e.message || e)}`);
  }
}

// ── WS 帧（公共 + 用户级）──
// key = 落盘文件名后缀；sub = 订阅 payload；match = 命中哪个 channel 即捕获。
const wsTargets = [
  { key: "allMids", sub: { type: "allMids" }, match: "allMids" },
  { key: "l2-BTC", sub: { type: "l2", c: "BTC" }, match: "l2" },
  { key: "l2Book-BTC", sub: { type: "l2Book", coin: "BTC" }, match: "l2Book" },
  {
    key: "activeAssetCtx-BTC",
    sub: { type: "activeAssetCtx", coin: "BTC" },
    match: "activeAssetCtx",
  },
  {
    key: "clearinghouseState",
    sub: { type: "clearinghouseState", user: USER },
    match: "clearinghouseState",
  },
  { key: "userFills", sub: { type: "userFills", user: USER }, match: "userFills" },
  { key: "orderUpdates", sub: { type: "orderUpdates", user: USER }, match: "orderUpdates" },
];

console.log("[record] WS …");
await new Promise((resolve) => {
  const ws = new WebSocket(WS);
  const captured = new Set();
  const wantByMatch = new Map(wsTargets.map((t) => [t.match, t]));
  const timer = setTimeout(() => {
    console.log("[record] WS 超时结束（部分 channel 可能无推送）");
    try {
      ws.close();
    } catch {
      /* noop */
    }
    resolve();
  }, 20_000);

  ws.addEventListener("open", () => {
    for (const t of wsTargets)
      ws.send(JSON.stringify({ method: "subscribe", subscription: t.sub }));
  });
  ws.addEventListener("message", (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg.channel === "subscriptionResponse" || msg.channel === "pong") return;
    const t = wantByMatch.get(msg.channel);
    if (t && !captured.has(t.key)) {
      captured.add(t.key);
      write(`ws-${t.key}.json`, msg);
      if (captured.size === wsTargets.length) {
        clearTimeout(timer);
        try {
          ws.close();
        } catch {
          /* noop */
        }
        resolve();
      }
    }
  });
  ws.addEventListener("error", () => {
    /* HL 关流时 node 抛 ErrorEvent，无害 */
  });
});

console.log("[record] done →", OUT);
