/* eslint-disable no-console -- spike 探针，结果打到 stdout */
// spotState 帧间隔探针（SIGLA-1441）。用法: node spotstate-interval.mjs <wsUrl> <durationSec> <addr1> [addr2...]
const [url, dur, ...addrs] = process.argv.slice(2);
const ws = new WebSocket(url);
const t0 = Date.now();
const last = {};
const log = {};
ws.onopen = () => {
  for (const a of addrs) {
    ws.send(JSON.stringify({ method: "subscribe", subscription: { type: "spotState", user: a } }));
    log[a] = [];
  }
  setInterval(() => ws.send(JSON.stringify({ method: "ping" })), 20000);
  setTimeout(
    () => {
      ws.close();
      report();
    },
    Number(dur) * 1000,
  );
};
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  const now = Date.now() - t0;
  if (m.channel === "subscriptionResponse") {
    console.log(`${now}ms ack`, JSON.stringify(m.data.subscription));
    return;
  }
  if (m.channel === "error") {
    console.log(`${now}ms ERROR`, JSON.stringify(m.data));
    return;
  }
  if (m.channel !== "spotState") return;
  const a = m.data.user.toLowerCase();
  const key = addrs.find((x) => x.toLowerCase() === a);
  const body = JSON.stringify(m.data.spotState);
  log[key].push({
    t: now,
    same: last[key] === body,
    n: m.data.spotState.balances?.length,
    bytes: body.length,
  });
  last[key] = body;
};
ws.onerror = (e) => console.log("wserr", e.message);
function report() {
  for (const a of addrs) {
    const fr = log[a];
    const gaps = fr.slice(1).map((f, i) => f.t - fr[i].t);
    const s = [...gaps].sort((x, y) => x - y);
    console.log(
      `\n${a.slice(0, 10)}… frames=${fr.length} first=${fr[0]?.t}ms balances=${fr[0]?.n} identical=${fr.filter((f) => f.same).length}`,
    );
    console.log(` gaps median=${s[Math.floor(s.length / 2)]} min=${s[0]} max=${s[s.length - 1]}`);
    console.log(` gaps=${gaps.join(",")}`);
  }
  process.exit(0);
}
/* eslint-enable no-console -- 探针结束 */
