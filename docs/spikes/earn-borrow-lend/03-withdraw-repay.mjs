import { act, exAgent, sleep, spot, state } from "./common.mjs";

const HYPE = 1105,
  USDC = 0;
const show = async (l) => {
  await sleep(1500);
  console.log(l, JSON.stringify(await state()), JSON.stringify(await spot()));
};
// 抵押被锁：available = min(1, (47.372-10)/(72.88*0.65)) ≈ 0.789
await act("withdraw HYPE full(null) while borrowed", exAgent, {
  operation: "withdraw",
  token: HYPE,
  amount: null,
});
await act("withdraw HYPE 0.85 (> available)", exAgent, {
  operation: "withdraw",
  token: HYPE,
  amount: "0.85",
});
await act("withdraw HYPE 0.5 (< available)", exAgent, {
  operation: "withdraw",
  token: HYPE,
  amount: "0.5",
});
await show("after withdraw 0.5");
await act("supply HYPE 0.5 back", exAgent, { operation: "supply", token: HYPE, amount: "0.5" });
await act("repay 3 USDC partial", exAgent, { operation: "repay", token: USDC, amount: "3" });
await show("after partial repay");
await act("repay USDC null (full?)", exAgent, { operation: "repay", token: USDC, amount: null });
await show("after repay null");
await act("repay when no debt", exAgent, { operation: "repay", token: USDC, amount: "1" });
await act("borrow USDC null (max?)", exAgent, { operation: "borrow", token: USDC, amount: null });
await show("after borrow null");
