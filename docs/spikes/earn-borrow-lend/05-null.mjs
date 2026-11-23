import { act, exAgent, sleep, spot, state } from "./common.mjs";

const show = async (l) => {
  await sleep(1500);
  console.log(l, JSON.stringify(await state()), JSON.stringify(await spot()));
};
await sleep(65000);
await act("repay when no debt", exAgent, { operation: "repay", token: 0, amount: "1" });
await sleep(65000);
await act("borrow USDC null", exAgent, { operation: "borrow", token: 0, amount: null });
await show("after borrow null");
await sleep(65000);
await act("repay null", exAgent, { operation: "repay", token: 0, amount: null });
await show("after repay null");
await sleep(65000);
await act("withdraw HYPE null (no debt)", exAgent, {
  operation: "withdraw",
  token: 1105,
  amount: null,
});
await show("final");
