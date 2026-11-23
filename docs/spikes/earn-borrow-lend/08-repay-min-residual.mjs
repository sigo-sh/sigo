// SIGLA-1004：`Minimum amount supplied is $1` 的触发条件——残债 < $1 还是单笔 < $1。
import { act, exAgent, sleep, spot, state } from "./common.mjs";

const GAP = 65000; // Too many operations 冷却
const show = async (l) => {
  await sleep(1500);
  console.log(l, JSON.stringify(await state()), JSON.stringify(await spot()));
};

await sleep(GAP);
await act("supply HYPE 1", exAgent, { operation: "supply", token: 1105, amount: "1" });
await sleep(GAP);
await act("borrow USDC 3", exAgent, { operation: "borrow", token: 0, amount: "3" });
await show("after borrow");
await sleep(GAP);
await act("repay 2.5（残债 ≈ 0.5）", exAgent, { operation: "repay", token: 0, amount: "2.5" });
await show("after repay 2.5");
await sleep(GAP);
await act("repay 0.5（单笔 < $1，残债 ≈ 2.5）", exAgent, {
  operation: "repay",
  token: 0,
  amount: "0.5",
});
await show("after repay 0.5");
await sleep(GAP);
await act("borrow USDC 0.5（单笔 < $1）", exAgent, {
  operation: "borrow",
  token: 0,
  amount: "0.5",
});
await show("after borrow 0.5");
await sleep(GAP);
await act("repay null (cleanup)", exAgent, { operation: "repay", token: 0, amount: null });
await sleep(GAP);
await act("withdraw HYPE null", exAgent, { operation: "withdraw", token: 1105, amount: null });
await show("final");
