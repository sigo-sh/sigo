import { act, exAgent, post, reserves, sleep, spot, state } from "./common.mjs";

const meta = await post({ type: "spotMeta" });
for (const n of ["USDC", "HYPE"]) {
  const t = meta.tokens.find((x) => x.name === n);
  console.log("meta", n, t.index, "wei", t.weiDecimals, "sz", t.szDecimals);
}
const rs = Object.fromEntries((await reserves()).map(([i, r]) => [i, r]));
console.log("reserve HYPE", JSON.stringify(rs[1105]), "USDC", JSON.stringify(rs[0]));
const HYPE = 1105,
  USDC = 0;
await act("supply HYPE 1 (agent)", exAgent, { operation: "supply", token: HYPE, amount: "1" });
await sleep(1500);
let s = await state();
console.log("state", JSON.stringify(s));
const px = +rs[HYPE].oraclePx;
const avail = 1 * px * 0.65;
console.log("expected availableToBorrow ~", avail);
await act("borrow over limit", exAgent, {
  operation: "borrow",
  token: USDC,
  amount: String(Math.floor(avail + 20)),
});
await act("borrow HYPE (collateral)", exAgent, { operation: "borrow", token: HYPE, amount: "0.1" });
await act("borrow 9dp", exAgent, { operation: "borrow", token: USDC, amount: "1.123456789" });
await sleep(1000);
s = await state();
console.log("state after 9dp", JSON.stringify(s));
await act("borrow 10 USDC", exAgent, { operation: "borrow", token: USDC, amount: "10" });
await sleep(1500);
s = await state();
console.log("state after borrow", JSON.stringify(s));
console.log("spot", JSON.stringify(await spot()));
