// SIGLA-1004：ADR-0165 A2——Spot available < borrowed 时 Repay MAX 的协议行为。
// 造场景：供 1 HYPE 抵押 → 借 20 USDC → 把 Spot USDC 供进 Earn 只留约 8 → repay null / exact。
import { act, exAgent, sleep, spot, state } from "./common.mjs";

const GAP = 65000; // Too many operations 冷却
const show = async (l) => {
  await sleep(1500);
  console.log(l, JSON.stringify(await state()), JSON.stringify(await spot()));
};
const usdcAvailable = async () => {
  const row = (await spot()).find(([coin]) => coin === "USDC");
  // 8 位 weiDecimals 截断（字符串算，避免浮点）
  const [i, f = ""] = (Number(row[1]) - Number(row[2])).toFixed(10).split(".");
  return `${i}.${f.slice(0, 8)}`;
};

await show("start");
await act("supply HYPE 1", exAgent, { operation: "supply", token: 1105, amount: "1" });
await sleep(GAP);
await act("borrow USDC 20", exAgent, { operation: "borrow", token: 0, amount: "20" });
await show("after borrow");
await sleep(GAP);
const avail = await usdcAvailable();
const parkAmount = (Number(avail) - 8).toFixed(8);
await act(`supply USDC ${parkAmount} (park spot)`, exAgent, {
  operation: "supply",
  token: 0,
  amount: parkAmount,
});
await show("after park");
await sleep(GAP);
await act("repay null (spot < borrowed)", exAgent, { operation: "repay", token: 0, amount: null });
await show("after repay null");
await sleep(GAP);
const exact = await usdcAvailable();
await act(`repay exact spot ${exact}`, exAgent, { operation: "repay", token: 0, amount: exact });
await show("after repay exact");
// 复原
await sleep(GAP);
await act(`withdraw USDC ${parkAmount}`, exAgent, {
  operation: "withdraw",
  token: 0,
  amount: parkAmount,
});
await sleep(GAP);
await act("repay null (cleanup)", exAgent, { operation: "repay", token: 0, amount: null });
await sleep(GAP);
await act("withdraw HYPE null", exAgent, { operation: "withdraw", token: 1105, amount: null });
await show("final");
