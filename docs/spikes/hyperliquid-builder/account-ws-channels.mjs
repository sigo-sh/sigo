/**
 * Spike（ADR-0015 #04）：账户 WS channel 选型实测——webData3 聚合 vs 细 channel 组合。
 *
 * 背景：ADR-0015 ①层要把账户三查询（accountSummary / openOrders / userFills）从轮询升级为
 * WS 推送。HL 文档对用户侧 channel 的推送频率/触发条件多数未写明，按「文档没写的边界 → 实测」
 * 规则跑 testnet 真实账户后再定选型。
 *
 * 文档（channel 列表与载荷形状）：
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 *   - 聚合：webData3  { type:"webData3", user }
 *   - 细：clearinghouseState { type, user } / openOrders { type, user }
 *         / orderUpdates { type, user } / userFills { type, user }
 *   - 文档原文：「For the streaming user endpoints such as WsUserFills, the first message
 *     has isSnapshot: true」——其余 channel 的快照语义本脚本实测确认。
 *
 * 测量维度（对照票面 5 维）：
 *   1. 推送频率与触发条件（空闲是否仍推 / 定时 vs 事件）— 看每 channel 的到达时刻序列。
 *   2. 首条消息快照语义（isSnapshot）— 每 channel 首条是否带 isSnapshot:true。
 *   3. 字段覆盖 — 每 channel 载荷 top-level keys（与现 DTO 映射成本人工对照）。
 *   4. 断线重连行为 — --reconnect 在中途主动断连，看重连是否补快照。
 *   5. 下单→推送端到端 — 运行期间在该账户手动下/撤一单，看同一事件在各 channel 的到达先后。
 *
 * 用法：
 *   node account-ws-channels.mjs 0x<40位地址> [durationSec=90] [--testnet|--mainnet] [--reconnect]
 *   运行期间在该账户下/撤一单（dim 5）；Ctrl-C 提前结束并打印汇总。
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// ---- 参数 ----
const argv = process.argv.slice(2);
const addr = argv.find((a) => /^0x[0-9a-fA-F]{40}$/.test(a));
const durationSec = Number(argv.find((a) => /^\d+$/.test(a)) ?? 90);
const isMainnet = argv.includes("--mainnet");
const doReconnect = argv.includes("--reconnect");

if (!addr) {
  console.error("用法：node account-ws-channels.mjs 0x<40位地址> [durationSec=90] [--mainnet] [--reconnect]");
  process.exit(1);
}

const WS_URL = isMainnet ? "wss://api.hyperliquid.xyz/ws" : "wss://api.hyperliquid-testnet.xyz/ws";

// ---- 解析 ws（pnpm store，spike 无直接依赖，版本无关查找）----
const repoRoot = path.resolve(fileURLToPath(import.meta.url), "../../../..");
const pnpmDir = path.join(repoRoot, "node_modules/.pnpm");
const wsDirName = readdirSync(pnpmDir)
  .filter((d) => /^ws@\d/.test(d))
  .sort()
  .at(-1);
if (!wsDirName) {
  console.error("找不到 ws 包（node_modules/.pnpm/ws@*）。先 pnpm install。");
  process.exit(1);
}
const wsMod = await import(path.join(pnpmDir, wsDirName, "node_modules/ws/index.js"));
const WebSocket = wsMod.WebSocket ?? wsMod.default;

// ---- 订阅集 ----
const SUBS = [
  { type: "webData3", user: addr }, // 聚合
  { type: "clearinghouseState", user: addr }, // 细：持仓/保证金
  { type: "openOrders", user: addr }, // 细：挂单
  { type: "orderUpdates", user: addr }, // 细：订单生命周期事件
  { type: "userFills", user: addr }, // 细：成交（文档保证首条 isSnapshot）
];

// ---- 记录器 ----
const t0 = Date.now();
const ms = () => Date.now() - t0;
/** @type {Record<string,{count:number,first:number|null,last:number|null,firstSnapshot:boolean|null,keys:Set<string>,intervals:number[]}>} */
const stat = {};
for (const s of SUBS) stat[s.type] = { count: 0, first: null, last: null, firstSnapshot: null, keys: new Set(), intervals: [] };
const eventLog = []; // 全量到达时间线（dim 5 对照用）

function record(channel, payload) {
  const s = stat[channel];
  if (!s) return;
  const now = ms();
  if (s.first == null) {
    s.first = now;
    s.firstSnapshot = payload && typeof payload === "object" ? payload.isSnapshot ?? null : null;
  }
  if (s.last != null) s.intervals.push(now - s.last);
  s.last = now;
  s.count += 1;
  if (payload && typeof payload === "object") for (const k of Object.keys(payload)) s.keys.add(k);
  // 事件线只记「有领域意义」的摘要，避免刷屏
  const summary = summarize(channel, payload);
  eventLog.push({ t: now, channel, snapshot: payload?.isSnapshot ?? null, summary });
  console.log(`[+${(now / 1000).toFixed(2)}s] ${channel}${payload?.isSnapshot ? " (snapshot)" : ""}  ${summary}`);
}

function summarize(channel, p) {
  try {
    if (channel === "orderUpdates" && Array.isArray(p)) return `${p.length} order(s): ` + p.map((o) => `${o.order?.coin} ${o.order?.side} ${o.status}`).join(", ");
    if (channel === "userFills") return `${(p.fills ?? []).length} fill(s)` + (p.fills?.[0] ? ` latest ${p.fills[0].coin} ${p.fills[0].dir}` : "");
    if (channel === "openOrders") return `${(p.orders ?? []).length} open order(s)`;
    if (channel === "clearinghouseState") {
      const pos = (p.assetPositions ?? []).filter((x) => Number(x.position?.szi || 0) !== 0);
      return `accountValue=${p.marginSummary?.accountValue} pos=${pos.length}`;
    }
    if (channel === "webData3") {
      const ch = p.clearinghouseState ?? p.userState ?? {};
      const oo = p.openOrders ?? p.orders ?? "?";
      return `keys=[${Object.keys(p).join(",")}] accountValue=${ch.marginSummary?.accountValue ?? "?"} openOrders=${Array.isArray(oo) ? oo.length : oo}`;
    }
    return "";
  } catch {
    return "(summarize err)";
  }
}

// ---- 连接 ----
let ws;
let reconnectedAt = null;
function connect(tag) {
  ws = new WebSocket(WS_URL);
  ws.on("open", () => {
    console.log(`\n=== WS open (${tag}) → ${WS_URL} ===`);
    for (const sub of SUBS) ws.send(JSON.stringify({ method: "subscribe", subscription: sub }));
  });
  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (msg.channel === "subscriptionResponse") return; // 订阅确认
    if (msg.channel === "pong") return;
    // channel 名映射：userEvents→"user"，其余多数与 sub.type 同名；webData3 channel 名实测确认
    const ch = msg.channel;
    const data = msg.data;
    if (stat[ch]) record(ch, data);
    else {
      // 未预期 channel 名（如 webData3 实际 channel 名不同）→ 原样记一条，便于校正
      console.log(`[+${(ms() / 1000).toFixed(2)}s] <other channel="${ch}"> keys=${data && typeof data === "object" ? Object.keys(data).join(",") : typeof data}`);
    }
  });
  ws.on("error", (e) => console.error("WS error:", e.message));
  ws.on("close", () => console.log(`=== WS close (${tag}) ===`));
  // 心跳：HL 要求 50s 内有活动，60s 无 pong 断连
  const ping = setInterval(() => ws.readyState === 1 && ws.send(JSON.stringify({ method: "ping" })), 30000);
  ws.on("close", () => clearInterval(ping));
}

connect("initial");

// dim 4：中途主动断连重连，看重连是否补快照
if (doReconnect) {
  const at = Math.floor(durationSec * 0.5) * 1000;
  setTimeout(() => {
    console.log(`\n*** [+${(at / 1000).toFixed(0)}s] 主动断连，2s 后重连（dim4 重连补快照实测）***`);
    reconnectedAt = ms();
    ws.terminate();
    setTimeout(() => connect("reconnect"), 2000);
  }, at);
}

// ---- 汇总 ----
function summaryAndExit() {
  console.log("\n\n========================= 汇总 =========================");
  console.log(`地址 ${addr} | ${isMainnet ? "mainnet" : "testnet"} | 时长 ${(ms() / 1000).toFixed(1)}s | reconnect=${doReconnect}`);
  console.log("\nchannel              | 条数 | 首达(s) | 首条isSnapshot | 间隔(min/median/max ms) | top-level keys");
  console.log("-".repeat(140));
  for (const s of SUBS) {
    const st = stat[s.type];
    const iv = st.intervals.slice().sort((a, b) => a - b);
    const med = iv.length ? iv[Math.floor(iv.length / 2)] : "-";
    const mn = iv.length ? iv[0] : "-";
    const mx = iv.length ? iv.at(-1) : "-";
    console.log(
      `${s.type.padEnd(20)} | ${String(st.count).padStart(4)} | ${st.first == null ? "  -  " : (st.first / 1000).toFixed(2).padStart(5)} | ${String(st.firstSnapshot).padEnd(14)} | ${String(mn).padStart(4)}/${String(med).padStart(4)}/${String(mx).padStart(4)}        | [${[...st.keys].join(", ")}]`,
    );
  }
  if (reconnectedAt != null) {
    console.log(`\n重连发生在 +${(reconnectedAt / 1000).toFixed(1)}s；其后各 channel 是否再现 isSnapshot 见上方时间线。`);
  }
  console.log("\n提示：dim5（下单→推送延迟）看上方时间线里下单时刻附近，同一订单/成交在 orderUpdates / userFills / webData3 / clearinghouseState / openOrders 各 channel 的到达先后。");
  process.exit(0);
}

setTimeout(summaryAndExit, durationSec * 1000);
process.on("SIGINT", summaryAndExit);
