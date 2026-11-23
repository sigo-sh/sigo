/* eslint-disable no-console -- spike 探针，结果打到 stdout */
/**
 * Spike（SIG-61 / ADR-0324）：HL WS 各 channel 推送节奏实测，喂 kernel `channelCadence` 节奏表。
 *
 * 官方文档未写这些 channel 的推送节奏：
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 *
 * 做法：Node 原生 WebSocket 直连 testnet（不经 SDK，看原始帧），每条订阅记录到达时刻与载荷指纹，
 * 结束时报 p50 / p95 / max 帧间隔、「逐字同上一帧」占比（空闲照推 = 周期快照），并把原始时间戳
 * 样本写到 `samples/cadence-<ISO>.json`。
 *
 * 同一连接上同名 channel 无法按回包区分（如 `allMids` 默认 dex 与 `dex:"test"`），故按 lane 分连接：
 * 每条 lane 内 channel 名唯一。
 *
 * 用法（仓库根执行）：node docs/spikes/hl-ws-cadence-quota/cadence.mjs 0x<user> [durationSec=200]
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WS_URL = "wss://api.hyperliquid-testnet.xyz/ws";
const argv = process.argv.slice(2);
const user = argv.find((a) => /^0x[0-9a-fA-F]{40}$/.test(a));
const durationSec = Number(argv.find((a) => /^\d+$/.test(a)) ?? 200);
if (!user) {
  console.error("用法：node cadence.mjs 0x<user> [durationSec=200]");
  process.exit(1);
}

/** lane = 一条连接；label 唯一。回包 channel 名由 labelFor 映射回 label。 */
const LANES = [
  [
    { label: "allDexsClearinghouseState", sub: { type: "allDexsClearinghouseState", user } },
    { label: "allMids", sub: { type: "allMids" } },
    { label: "activeAssetCtx(BTC)", sub: { type: "activeAssetCtx", coin: "BTC" } },
    { label: "activeAssetData(user,BTC)", sub: { type: "activeAssetData", user, coin: "BTC" } },
    { label: "twapStates", sub: { type: "twapStates", user } },
    { label: "clearinghouseState", sub: { type: "clearinghouseState", user } },
    { label: "openOrders", sub: { type: "openOrders", user } },
    { label: "spotState", sub: { type: "spotState", user } },
  ],
  [
    { label: "allMids(dex=test)", sub: { type: "allMids", dex: "test" } },
    { label: "activeAssetCtx(@1 spot)", sub: { type: "activeAssetCtx", coin: "@1" } },
  ],
];

const t0 = Date.now();
/** @type {Record<string,{channel:string|null,ts:number[],same:number,lastHash:string|null,firstKeys:string[]|null,snapshotFlags:unknown[]}>} */
const stat = {};
for (const lane of LANES)
  for (const s of lane)
    stat[s.label] = {
      channel: null,
      ts: [],
      same: 0,
      lastHash: null,
      firstKeys: null,
      snapshotFlags: [],
    };

/** 回包 channel 名 → label。 */
function labelFor(lane, channel) {
  // 同名 channel 只有 allMids（两条 lane 各一条）；spot 的 activeAssetCtx 回包名是 activeSpotAssetCtx。
  if (channel === "allMids") return lane === 0 ? "allMids" : "allMids(dex=test)";
  const byChannel = {
    allDexsClearinghouseState: "allDexsClearinghouseState",
    activeAssetCtx: "activeAssetCtx(BTC)",
    activeSpotAssetCtx: "activeAssetCtx(@1 spot)",
    activeAssetData: "activeAssetData(user,BTC)",
    twapStates: "twapStates",
    clearinghouseState: "clearinghouseState",
    openOrders: "openOrders",
    spotState: "spotState",
  };
  return byChannel[channel] ?? null;
}

const unknown = [];
const subAcks = [];
const sockets = [];

LANES.forEach((lane, laneIdx) => {
  const ws = new WebSocket(WS_URL);
  sockets.push(ws);
  ws.addEventListener("open", () => {
    for (const { sub } of lane) ws.send(JSON.stringify({ method: "subscribe", subscription: sub }));
  });
  ws.addEventListener("message", (ev) => {
    const now = Date.now() - t0;
    let msg;
    try {
      msg = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (msg.channel === "pong") return;
    if (msg.channel === "subscriptionResponse") {
      subAcks.push({ t: now, lane: laneIdx, data: msg.data });
      return;
    }
    if (msg.channel === "error") {
      console.log(`[+${(now / 1000).toFixed(2)}s] lane${laneIdx} ERROR`, JSON.stringify(msg.data));
      unknown.push({ t: now, lane: laneIdx, raw: msg });
      return;
    }
    const label = labelFor(laneIdx, msg.channel);
    if (!label || !stat[label]) {
      unknown.push({ t: now, lane: laneIdx, channel: msg.channel });
      return;
    }
    const s = stat[label];
    s.channel = msg.channel;
    const hash = createHash("sha1").update(JSON.stringify(msg.data)).digest("hex");
    if (s.lastHash === hash) s.same += 1;
    s.lastHash = hash;
    if (s.firstKeys == null && msg.data && typeof msg.data === "object")
      s.firstKeys = Object.keys(msg.data);
    if (s.snapshotFlags.length < 3) s.snapshotFlags.push(msg.data?.isSnapshot ?? null);
    s.ts.push(now);
  });
  ws.addEventListener("close", (ev) =>
    console.log(`lane${laneIdx} close code=${ev.code} reason=${ev.reason}`),
  );
  // HL 60s 无消息断连；周期 channel 本身就够，保险起见 30s ping。
  setInterval(() => ws.readyState === 1 && ws.send(JSON.stringify({ method: "ping" })), 30_000);
});

const pct = (sorted, p) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))] : null;

function finish() {
  const startedAt = new Date(t0).toISOString();
  const rows = [];
  for (const [label, s] of Object.entries(stat)) {
    // 首帧（订阅快照）后的间隔才代表稳态节奏；首间隔单列。
    const iv = s.ts.slice(1).map((t, i) => t - s.ts[i]);
    const steady = iv.slice(1).sort((a, b) => a - b);
    rows.push({
      label,
      channel: s.channel,
      frames: s.ts.length,
      firstFrameMs: s.ts[0] ?? null,
      firstIntervalMs: iv[0] ?? null,
      p50: pct(steady, 0.5),
      p95: pct(steady, 0.95),
      min: steady[0] ?? null,
      max: steady.at(-1) ?? null,
      sameAsPrev: `${s.same}/${Math.max(0, s.ts.length - 1)}`,
      firstIsSnapshot: s.snapshotFlags,
      firstKeys: s.firstKeys,
    });
  }
  console.log(
    `\n=== testnet ${WS_URL} | user ${user} | 起 ${startedAt} | 时长 ${((Date.now() - t0) / 1000).toFixed(1)}s ===`,
  );
  console.table(rows.map(({ firstKeys: _k, firstIsSnapshot: _f, ...r }) => r));
  for (const r of rows)
    console.log(
      `${r.label}: isSnapshot(前3帧)=${JSON.stringify(r.firstIsSnapshot)} keys=${JSON.stringify(r.firstKeys)}`,
    );
  if (unknown.length) console.log("未映射回包：", JSON.stringify(unknown.slice(0, 10)));

  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "samples");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `cadence-${startedAt.replace(/[:.]/g, "-")}.json`);
  writeFileSync(
    file,
    `${JSON.stringify(
      {
        network: "testnet",
        url: WS_URL,
        user,
        startedAt,
        durationMs: Date.now() - t0,
        note: "ts = 相对 startedAt 的到达毫秒（本机时钟）；subAcks = subscriptionResponse 到达时刻",
        subAcks: subAcks.map(({ t, lane, data }) => ({
          t,
          lane,
          subscription: data?.subscription,
        })),
        summary: rows,
        samples: Object.fromEntries(Object.entries(stat).map(([k, s]) => [k, s.ts])),
      },
      null,
      1,
    )}\n`,
  );
  console.log(`样本已写：${path.relative(process.cwd(), file)}`);
  for (const ws of sockets) ws.close();
  process.exit(0);
}

setTimeout(finish, durationSec * 1000);
process.on("SIGINT", finish);
/* eslint-enable no-console -- 探针结束 */
