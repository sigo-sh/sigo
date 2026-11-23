// SIGLA-1004：手输 exact 的两条边界——exact == Spot available（< 债务）、exact = borrowed + 10^-8（超付一个 wei）。
import { act, exAgent, sleep, spot, state } from "./common.mjs";

const GAP = 65000; // Too many operations 冷却
const show = async (l) => {
  await sleep(1500);
  console.log(l, JSON.stringify(await state()), JSON.stringify(await spot()));
};
const usdcAvailable = async () => {
  const row = (await spot()).find(([coin]) => coin === "USDC");
  const [i, f = ""] = (Number(row[1]) - Number(row[2])).toFixed(10).split(".");
  return `${i}.${f.slice(0, 8)}`;
};
const usdcBorrowed = async () =>
  (await state()).tokenToState.find(([token]) => token === 0)[1].borrow.value;

await show("start");
await act("supply HYPE 1", exAgent, { operation: "supply", token: 1105, amount: "1" });
await sleep(GAP);
await act("borrow USDC 20", exAgent, { operation: "borrow", token: 0, amount: "20" });
await sleep(GAP);
const parkAmount = (Number(await usdcAvailable()) - 8).toFixed(8);
await act(`supply USDC ${parkAmount} (park spot)`, exAgent, {
  operation: "supply",
  token: 0,
  amount: parkAmount,
});
await show("after park");
await sleep(GAP);
const exact = await usdcAvailable();
await act(`repay exact == spot available ${exact}`, exAgent, {
  operation: "repay",
  token: 0,
  amount: exact,
});
await show("after repay exact == spot");
await sleep(GAP);
await act(`withdraw USDC ${parkAmount}`, exAgent, {
  operation: "withdraw",
  token: 0,
  amount: parkAmount,
});
await sleep(GAP);
// 债务按 8 位截断后 + 1 wei（官方 MAX 口径），手输提交
const owed = (await usdcBorrowed()).split(".");
const frac = (owed[1] ?? "").padEnd(8, "0").slice(0, 8);
const over = (BigInt(owed[0] + frac) + 1n).toString().padStart(9, "0");
const overpay = `${over.slice(0, -8)}.${over.slice(-8)}`;
await act(`repay exact borrowed+1wei ${overpay}`, exAgent, {
  operation: "repay",
  token: 0,
  amount: overpay,
});
await show("after overpay");
await sleep(GAP);
await act("repay null (cleanup)", exAgent, { operation: "repay", token: 0, amount: null });
await sleep(GAP);
await act("withdraw HYPE null", exAgent, { operation: "withdraw", token: 1105, amount: null });
await show("final");
