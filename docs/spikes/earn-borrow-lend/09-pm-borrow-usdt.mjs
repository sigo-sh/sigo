// SIGLA-1003：Portfolio Margin 账户造一笔 USDT（TZERO）自动借款。
// PM 下手动 borrow 关闭；quote 余额不足的现货买单会按抵押自动借入 quote。
// https://hyperliquid.gitbook.io/hyperliquid-docs/trading/portfolio-margin
// 买 ONLYUP/TZERO（@1283，账户无 TZERO）⇒ 借 TZERO。
import { exAgent, master, post, state } from "./common.mjs";

const PAIR = 1283;
const asset = 10000 + PAIR;
const book = await post({ type: "l2Book", coin: `@${PAIR}` });
const ask = book.levels[1][0];
console.log("abstraction", await post({ type: "userAbstraction", user: master.address }));
console.log("best ask", ask);
const r = await exAgent.order({
  orders: [{ a: asset, b: true, p: ask.px, s: "5", r: false, t: { limit: { tif: "Ioc" } } }],
  grouping: "na",
});
console.log("order", JSON.stringify(r.response.data));
const s = await state();
console.log("borrowLendUserState", JSON.stringify(s));
const spot = await post({ type: "spotClearinghouseState", user: master.address });
console.log(
  "spot non-zero",
  JSON.stringify(spot.balances.filter((b) => +b.total !== 0 || +b.hold !== 0)),
);
console.log(
  "tokenToAvailableAfterMaintenance",
  JSON.stringify(spot.tokenToAvailableAfterMaintenance),
);
