/* eslint-disable no-console -- spike 探针，结果打到 stdout */
// 测重连后批量重订的 ack 延迟：模拟 App 一屏的订阅组合，reconnect N 次，记每条 channel 的 ack 用时。
// 用法: node resubscribe-ack-latency.mjs <wsUrl> <rounds>
const [url, rounds] = process.argv.slice(2);
const user = "0x0000000000000000000000000000000000000001";
const subs = [
  { type: "allMids" },
  { type: "l2Book", coin: "BTC" },
  { type: "trades", coin: "BTC" },
  { type: "bbo", coin: "BTC" },
  { type: "activeAssetCtx", coin: "BTC" },
  { type: "spotAssetCtxs" },
  { type: "spotState", user },
  { type: "clearinghouseState", user },
  { type: "openOrders", user },
  { type: "userFills", user },
  { type: "webData3", user },
  { type: "twapStates", user },
  { type: "userFundings", user },
  { type: "userNonFundingLedgerUpdates", user },
  { type: "notification", user },
];
const all = {};
for (let r = 0; r < Number(rounds); r++) {
  await new Promise((resolve) => {
    const ws = new WebSocket(url);
    const sent = {};
    let acked = 0;
    ws.onopen = () => {
      for (const s of subs) {
        sent[s.type] = Date.now();
        ws.send(JSON.stringify({ method: "subscribe", subscription: s }));
      }
    };
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.channel !== "subscriptionResponse") return;
      const t = m.data.subscription.type;
      (all[t] ??= []).push(Date.now() - sent[t]);
      if (++acked === subs.length) {
        ws.close();
        resolve();
      }
    };
    setTimeout(() => {
      ws.close();
      resolve();
    }, 20000);
  });
}
for (const [t, v] of Object.entries(all)) console.log(t.padEnd(28), "ms:", v.join(","));
/* eslint-enable no-console -- 探针结束 */
