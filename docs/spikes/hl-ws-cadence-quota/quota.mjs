/* eslint-disable no-console -- spike 探针，结果打到 stdout */
/**
 * Spike（SIG-61 / ADR-0324）：HL WS 订阅配额实测（testnet，原生 WebSocket 看原始回包）。
 *
 * 文档（按 IP 计）：「Maximum of 1000 websocket subscriptions」「Maximum of 10 unique users across
 * user-specific websocket subscriptions」「Maximum of 10 websocket connections」
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits
 * 文档没写：超限回包形状、是否断连、哪些 channel 算 user-specific、退订后名额何时释放、多连接是否合并。
 *
 * 用法（仓库根执行，⚠️ 跑之前确认本机没有别的 HL WS 用户订阅在跑——同 IP 共用名额）：
 *   node docs/spikes/hl-ws-cadence-quota/quota.mjs users [N=20] [real]  # A：单连接 N 个 unique user 回包 + 逐 user 是否推帧
 *   node docs/spikes/hl-ws-cadence-quota/quota.mjs channels [N=20]      # B：逐 channel 类型各订 N 个 user，看第几个被拒
 *   （C「退订后名额释放」已删：testnet 不执行限额，前提不成立，见 FINDINGS §2；字母保留以对齐 samples/ 日志前缀）
 *   node docs/spikes/hl-ws-cadence-quota/quota.mjs subs [N=1005]        # D：单连接第 1001…N 个订阅回包
 *   node docs/spikes/hl-ws-cadence-quota/quota.mjs multiconn [N=12]     # E：同 IP N 条连接 × 5 user，是否拒连 / 合并计数
 *   node docs/spikes/hl-ws-cadence-quota/quota.mjs rejects    # F：显式拒收回包样本（重复订阅 / 非法参数）
 */
const WS_URL = "wss://api.hyperliquid-testnet.xyz/ws";
const t0 = Date.now();
const ts = () => `+${((Date.now() - t0) / 1000).toFixed(2)}s`;
const log = (...a) => console.log(ts(), ...a);

/** 确定性的空地址：0x…<n>，不碰真实用户。 */
const fakeUser = (n) => `0x${n.toString(16).padStart(40, "0")}`;

class Conn {
  constructor(name) {
    this.name = name;
    this.frames = []; // 非数据帧（subscriptionResponse / error / 其它控制帧）
    this.closed = null;
    this.ws = new WebSocket(WS_URL);
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      let msg;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        this.frames.push({ t: Date.now(), raw: String(ev.data) });
        return;
      }
      if (
        msg.channel === "subscriptionResponse" ||
        msg.channel === "error" ||
        msg.channel === "pong"
      ) {
        this.frames.push({ t: Date.now(), msg });
        if (msg.channel === "error") log(`[${this.name}] error frame`, JSON.stringify(msg));
      }
    });
    this.ws.addEventListener("close", (ev) => {
      this.closed = { t: Date.now(), code: ev.code, reason: ev.reason };
      log(`[${this.name}] CLOSE code=${ev.code} reason=${JSON.stringify(ev.reason)}`);
    });
    this.ping = setInterval(
      () => this.ws.readyState === 1 && this.ws.send(JSON.stringify({ method: "ping" })),
      30_000,
    );
  }

  /**
   * 发 subscribe / unsubscribe，等对应回包：subscriptionResponse 回显同一订阅 ⇒ ok；
   * 窗口内任何 error 帧 ⇒ error（原文）；超时 ⇒ silent。
   */
  async request(method, subscription, timeoutMs = 12000) {
    const since = this.frames.length;
    const sentAt = Date.now();
    this.ws.send(JSON.stringify({ method, subscription }));
    // 服务端回显会规范化（补 `dex:""` / `ignorePortfolioMargin:false`），按请求字段子集匹配。
    const echoes = (echo) =>
      echo != null &&
      Object.entries(subscription).every(
        ([k, v]) => String(echo[k]).toLowerCase() === String(v).toLowerCase(),
      );
    while (Date.now() - sentAt < timeoutMs) {
      for (const f of this.frames.slice(since)) {
        const m = f.msg;
        if (!m) continue;
        if (
          m.channel === "subscriptionResponse" &&
          echoes(m.data?.subscription) &&
          m.data?.method === method
        )
          return { kind: "ok", ms: f.t - sentAt, raw: m };
        if (m.channel === "error") return { kind: "error", ms: f.t - sentAt, raw: m };
      }
      if (this.closed) return { kind: "closed", ms: this.closed.t - sentAt, raw: this.closed };
      await new Promise((r) => setTimeout(r, 20));
    }
    return { kind: "silent", ms: timeoutMs, raw: null };
  }

  close() {
    clearInterval(this.ping);
    this.ws.close();
  }
}

const fmt = (r) => `${r.kind} (${r.ms}ms)${r.raw ? ` ${JSON.stringify(r.raw)}` : ""}`;

/** 把连接塞满 N 个 unique user（clearinghouseState），返回 { okCount, rejected }（首个非 ok 回包，未触发为 null）。 */
async function fillUsers(conn, from, count) {
  let okCount = 0;
  for (let i = from; i < from + count; i++) {
    const r = await conn.request("subscribe", { type: "clearinghouseState", user: userAt(i) });
    log(`[${conn.name}] user#${i - from + 1} clearinghouseState ${userAt(i)} → ${fmt(r)}`);
    if (r.kind !== "ok") return { okCount, rejected: r };
    okCount += 1;
  }
  return { okCount, rejected: null };
}

/** users / channels 模式塞多少个 unique user（argv[3]，默认 20；subs / multiconn 各自另读 argv[3]）。 */
const USER_COUNT = Number(process.argv[3] ?? 20);

/**
 * `real` 参数：改用 testnet 近期真实成交的地址（recentTrades.users），排除「服务端只给有账户的地址记名额」。
 * 否则用确定性空地址 0x…<n>。
 */
let userAt = fakeUser;
if (process.argv.includes("real")) {
  const coins = [
    "BTC",
    "ETH",
    "SOL",
    "HYPE",
    "DOGE",
    "AVAX",
    "ARB",
    "LINK",
    "OP",
    "SUI",
    "APT",
    "kPEPE",
  ];
  const set = new Set();
  for (const coin of coins) {
    const res = await fetch("https://api.hyperliquid-testnet.xyz/info", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "recentTrades", coin }),
    });
    const trades = await res.json(); // 不存在的 coin 回 null
    for (const t of Array.isArray(trades) ? trades : [])
      for (const u of t.users ?? []) set.add(u.toLowerCase());
  }
  const real = [...set];
  console.log(`real 模式：拿到 ${real.length} 个真实 testnet 地址`);
  userAt = (n) => real[(n - 1) % real.length];
}

async function testUsers() {
  const c = new Conn("A");
  await c.ready;
  // 逐 user 计帧：ack 了但不推帧（静默丢弃）也要看得见
  const perUser = new Map();
  c.ws.addEventListener("message", (ev) => {
    const m = JSON.parse(String(ev.data));
    if (m.channel === "clearinghouseState")
      perUser.set(m.data.user, (perUser.get(m.data.user) ?? 0) + 1);
  });
  const { okCount, rejected } = await fillUsers(c, 1, USER_COUNT);
  log(
    `A 结论：接受 ${okCount} 个 unique user；第 ${okCount + 1} 个 → ${rejected ? fmt(rejected) : "未触发"}`,
  );
  const probe = await c.request("subscribe", { type: "trades", coin: "BTC" });
  log(`A 之后同连接订行情 trades(BTC) → ${fmt(probe)} | closed=${JSON.stringify(c.closed)}`);
  perUser.clear();
  await new Promise((r) => setTimeout(r, 12_000));
  const counts = [];
  for (let i = 1; i <= okCount; i++) counts.push(perUser.get(userAt(i)) ?? 0);
  log(`A 之后 12s 内逐 user clearinghouseState 帧数（按订阅顺序）=${JSON.stringify(counts)}`);
  log(`A 不推帧的 user 序号=${JSON.stringify(counts.flatMap((n, i) => (n === 0 ? [i + 1] : [])))}`);
  c.close();
}

/**
 * 逐 channel：每种带 user 参数的 channel 独立开一条连接，用 USER_COUNT 个不同 user 订同一 channel，
 * 看第几个被拒 —— 只用 clearinghouseState 实测上限不触发（见 users），故逐类型排查「user-specific」的口径。
 */
async function testChannels() {
  const candidates = [
    (u) => ({ type: "clearinghouseState", user: u }),
    (u) => ({ type: "openOrders", user: u }),
    (u) => ({ type: "spotState", user: u }),
    (u) => ({ type: "allDexsClearinghouseState", user: u }),
    (u) => ({ type: "activeAssetData", user: u, coin: "BTC" }),
    (u) => ({ type: "twapStates", user: u }),
    (u) => ({ type: "webData3", user: u }),
    (u) => ({ type: "webData2", user: u }),
    (u) => ({ type: "orderUpdates", user: u }),
    (u) => ({ type: "userFills", user: u }),
    (u) => ({ type: "userFundings", user: u }),
    (u) => ({ type: "userEvents", user: u }),
    (u) => ({ type: "notification", user: u }),
    (u) => ({ type: "userNonFundingLedgerUpdates", user: u }),
    (u) => ({ type: "userTwapSliceFills", user: u }),
    (u) => ({ type: "userTwapHistory", user: u }),
  ];
  const results = [];
  for (const mk of candidates) {
    const type = mk(fakeUser(1)).type;
    const c = new Conn(`B:${type}`);
    await c.ready;
    let ok = 0;
    let first = null;
    for (let i = 1; i <= USER_COUNT; i++) {
      const r = await c.request("subscribe", mk(fakeUser(0x100 + i)));
      if (r.kind === "ok") ok += 1;
      else {
        first = { n: i, ...r };
        break;
      }
    }
    results.push({
      type,
      accepted: ok,
      firstReject: first ? `#${first.n} ${first.kind} ${JSON.stringify(first.raw)}` : "-",
    });
    log(
      `B ${type.padEnd(28)} 接受 ${ok}/${USER_COUNT}${first ? `，#${first.n} → ${fmt(first)}` : ""}`,
    );
    c.close();
    await new Promise((r) => setTimeout(r, 300));
  }
  console.table(results);
}

async function testSubs() {
  const c = new Conn("D");
  await c.ready;
  const meta = await (
    await fetch("https://api.hyperliquid-testnet.xyz/info", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "meta" }),
    })
  ).json();
  const coins = meta.universe.filter((a) => !a.isDelisted).map((a) => a.name);
  const intervals = [
    "1m",
    "3m",
    "5m",
    "15m",
    "30m",
    "1h",
    "2h",
    "4h",
    "8h",
    "12h",
    "1d",
    "3d",
    "1w",
    "1M",
  ];
  const subs = [];
  for (const coin of coins)
    for (const interval of intervals) subs.push({ type: "candle", coin, interval });
  log(
    `D 可用 candle 组合 ${subs.length} 个（${coins.length} coin × ${intervals.length} interval）`,
  );
  // 目标总数 argv[3]（默认 1005）：前 total-10 个批量发、不逐个等，最后 10 个逐个等回包
  const total = Math.min(Number(process.argv[3] ?? 1005), subs.length);
  const bulk = total - 10;
  let acked = 0;
  let errors = 0;
  c.ws.addEventListener("message", (ev) => {
    const raw = String(ev.data);
    if (raw.startsWith('{"channel":"subscriptionResponse"')) acked++;
    if (raw.startsWith('{"channel":"error"')) errors++;
  });
  for (const s of subs.slice(0, bulk))
    c.ws.send(JSON.stringify({ method: "subscribe", subscription: s }));
  for (let i = 0; i < 300 && acked + errors < bulk && !c.closed; i++)
    await new Promise((r) => setTimeout(r, 200));
  log(`D 批量 ${bulk} 个 → ack ${acked} / error ${errors} | closed=${JSON.stringify(c.closed)}`);
  for (let n = bulk + 1; n <= total && !c.closed; n++) {
    const r = await c.request("subscribe", subs[n - 1]);
    log(`D 第 ${n} 个订阅 ${JSON.stringify(subs[n - 1])} → ${fmt(r)}`);
  }
  const probe = await c.request("subscribe", {
    type: "clearinghouseState",
    user: fakeUser(0x3000),
  });
  log(`D 超限后订 user channel → ${fmt(probe)} | closed=${JSON.stringify(c.closed)}`);
  c.close();
}

/**
 * 多标签页模拟：同 IP 开 N 条连接（argv[3]，默认 12；文档上限 10），每条订 5 个不同 user 的
 * clearinghouseState。看第几条连接被拒 / 被断，以及各连接是否都在推帧（同 IP user 是否合并计数）。
 */
async function testMultiConn() {
  const n = Number(process.argv[3] ?? 12);
  const conns = [];
  for (let i = 1; i <= n; i++) {
    const c = new Conn(`E${i}`);
    const opened = await c.ready.then(
      () => "open",
      (e) => `open 失败 ${e?.message ?? e?.type ?? e}`,
    );
    log(`E${i} 连接 → ${opened}`);
    conns.push(c);
  }
  const frames = new Map(conns.map((c) => [c.name, 0]));
  for (const [i, c] of conns.entries()) {
    if (c.closed || c.ws.readyState !== 1) continue;
    c.ws.addEventListener("message", (ev) => {
      if (String(ev.data).startsWith('{"channel":"clearinghouseState"'))
        frames.set(c.name, frames.get(c.name) + 1);
    });
    const res = [];
    for (let k = 1; k <= 5; k++) {
      const r = await c.request("subscribe", {
        type: "clearinghouseState",
        user: fakeUser(0x4000 + i * 16 + k),
      });
      res.push(r.kind);
    }
    log(`${c.name} 订 5 个新 user → ${res.join(",")}（同 IP 累计 user ≈ ${(i + 1) * 5}）`);
  }
  for (const c of conns) frames.set(c.name, 0);
  await new Promise((r) => setTimeout(r, 12_000));
  log(`E 12s 内各连接 clearinghouseState 帧数 = ${JSON.stringify(Object.fromEntries(frames))}`);
  log(`E 各连接 closed = ${JSON.stringify(conns.map((c) => [c.name, c.closed?.code ?? null]))}`);
  for (const c of conns) c.close();
}

async function testRejects() {
  // 每个 case 独立连接：实测非法参数会让服务端直接断连（1006），共用连接会把后续 case 全污染。
  const cases = [
    ["重复订阅（第二次）", { type: "trades", coin: "BTC" }, 2],
    ["不存在的 coin", { type: "l2Book", coin: "NOPE_COIN" }, 1],
    ["不存在的 type", { type: "nopeChannel" }, 1],
    ["非法 user 地址", { type: "clearinghouseState", user: "0x123" }, 1],
    ["未订阅就退订", { type: "bbo", coin: "ETH" }, 0],
  ];
  for (const [i, [label, sub, times]] of cases.entries()) {
    const c = new Conn(`F${i + 1}`);
    await c.ready;
    if (times === 0) {
      log(`F ${label} → ${fmt(await c.request("unsubscribe", sub))}`);
    } else {
      for (let n = 1; n <= times; n++)
        log(`F ${label} #${n} → ${fmt(await c.request("subscribe", sub))}`);
    }
    // 连接是否还能用：再订一条合法行情
    await new Promise((r) => setTimeout(r, 1000));
    const probe = c.closed ? null : await c.request("subscribe", { type: "allMids" });
    log(
      `F ${label} 之后：closed=${JSON.stringify(c.closed)} 合法订阅探针 → ${probe ? fmt(probe) : "连接已断"}`,
    );
    c.close();
  }
}

const tests = {
  users: testUsers,
  channels: testChannels,
  subs: testSubs,
  multiconn: testMultiConn,
  rejects: testRejects,
};
const which = process.argv[2];
if (!tests[which]) {
  console.error(`用法：node quota.mjs <${Object.keys(tests).join("|")}>`);
  process.exit(1);
}
log(`=== ${which} @ testnet ${WS_URL} 起 ${new Date(t0).toISOString()} ===`);
await tests[which]();
await new Promise((r) => setTimeout(r, 500));
process.exit(0);
/* eslint-enable no-console -- 探针结束 */
