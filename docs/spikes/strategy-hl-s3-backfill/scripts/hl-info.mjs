// HL 公开 info endpoint 的最小客户端：只做 POST + 按权重节流。零依赖（Node 内置 fetch）。
// 限流口径（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits）：
//   每 IP 每分钟 1200 权重；candleSnapshot 基础 20，另按返回条数每 60 条加权；
//   l2Book/allMids/... 为 2；其余 info 为 20。
// 这里按 600/分钟（官方上限的一半）预算，给同 IP 的其他进程留余量。

export const INFO_URL = "https://api.hyperliquid.xyz/info";
const BUDGET_PER_MIN = Number(process.env.HL_WEIGHT_BUDGET ?? 600);

/** @type {{ at: number, w: number }[]} 最近 60 秒内已花掉的权重 */
const spent = [];

function spentInWindow(now) {
  while (spent.length && now - spent[0].at > 60_000) spent.shift();
  return spent.reduce((s, x) => s + x.w, 0);
}

async function waitFor(weight) {
  for (;;) {
    const now = Date.now();
    if (spentInWindow(now) + weight <= BUDGET_PER_MIN) return;
    const waitMs = 60_000 - (now - spent[0].at) + 50;
    await new Promise((r) => setTimeout(r, waitMs));
  }
}

/** 文档口径的权重估计：candleSnapshot 预估按 5000 条最坏情况记账，返回后按实际条数校正 */
function baseWeight(body) {
  if (
    [
      "l2Book",
      "allMids",
      "clearinghouseState",
      "orderStatus",
      "spotClearinghouseState",
      "exchangeStatus",
    ].includes(body.type)
  )
    return 2;
  return 20;
}

function extraWeight(body, json) {
  if (!Array.isArray(json)) return 0;
  if (body.type === "candleSnapshot") return Math.ceil(json.length / 60);
  if (["recentTrades", "userFills", "userFillsByTime", "fundingHistory"].includes(body.type))
    return Math.ceil(json.length / 20);
  return 0;
}

export async function info(body, { retries = 8 } = {}) {
  const pre = baseWeight(body) + (body.type === "candleSnapshot" ? 84 : 0);
  await waitFor(pre);
  const rec = { at: Date.now(), w: pre };
  spent.push(rec);
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(INFO_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (err) {
      // 网络层抖动（ECONNRESET / TLS 断开）同 5xx 一样退避重试
      if (attempt >= retries) throw err;
      console.warn(`  [hl-info] ${err.cause?.code ?? err.message}，第 ${attempt + 1} 次重试`);
      // 连接层失败多是本地网络 / 代理抖动，不是 HL 限流：短退避即可（429 / 5xx 仍走下方指数退避）
      await new Promise((r) => setTimeout(r, 1_000 * (attempt + 1)));
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      if (attempt >= retries)
        throw new Error(`HL info ${res.status} after ${retries} retries: ${JSON.stringify(body)}`);
      await new Promise((r) => setTimeout(r, Math.min(2_000 * 2 ** attempt, 60_000)));
      continue;
    }
    if (!res.ok) throw new Error(`HL info ${res.status}: ${await res.text()}`);
    const json = await res.json();
    rec.w = baseWeight(body) + extraWeight(body, json); // 按实际返回校正记账
    return json;
  }
}

export const INTERVAL_MS = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
};

/**
 * 拉 [startTime, endTime] 内的全部 candle。单次最多 5000 根，按需分页（向后翻）。
 * 返回原样的 HL candle 对象数组（t 升序、去重）。
 */
export async function candles(coin, interval, startTime, endTime) {
  const out = new Map();
  let from = startTime;
  for (;;) {
    const page = await info({
      type: "candleSnapshot",
      req: { coin, interval, startTime: from, endTime },
    });
    if (!page.length) break;
    for (const c of page) out.set(c.t, c);
    const last = page[page.length - 1].t;
    if (page.length < 5000 || last + INTERVAL_MS[interval] > endTime) break;
    from = last + INTERVAL_MS[interval];
  }
  return [...out.values()].sort((a, b) => a.t - b.t);
}
