import type { OfficialSkillVersion } from "./officialSkills";

// 四份首发官方 skill 的已发布版本（ADR-0307 §10，SIGLA-2494）：模型侧只写英文；只收只读的分析与写作方法，不收任何下单、调仓、转账类方法。
// 🔒 已发布版本不可变：改方法 = 在对应数组末尾追加 `version + 1`，旧版本一字不动（`officialSkills.test.ts` 的快照钉住每版 hash）。
//
// 金融口径以 HL 官方文档为准：
// - funding 每小时结算，按 oracle 价折名义价值：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/funding
// - 清算看 mark 价、账户权益低于维持保证金即清算，维持保证金 = 最大杠杆下初始保证金的一半：
//   https://hyperliquid.gitbook.io/hyperliquid-docs/trading/liquidations
// - 全仓 / 逐仓的保证金口径（全仓账户价值含未实现盈亏；逐仓只看该仓保证金与名义价值）：
//   https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margining
// - 手续费按成交计、maker / taker 分档：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees
// 正文里不放 URL（扫描的提示档，且 URL 对模型没用）；数字一律取 tool 返回的值，正文只规定读什么、按什么顺序、怎样写。

export const MORNING_BRIEF_V1: OfficialSkillVersion = {
  key: "morning-brief",
  version: 1,
  description:
    "Write a short morning market brief for Hyperliquid: prices, funding, open interest, the liquidation distance of each open position and a few sourced headlines. Use when asked for a morning brief, a daily market summary or what changed overnight.",
  body: `# Morning Brief

Write one brief the owner can read in under two minutes. Lead with what changed since yesterday.

## Read, in this order

1. Market data for the coins in scope (default: BTC, ETH, SOL and every coin the owner holds): mark price, 24h change, funding and open interest.
2. The owner's open positions: size, side, entry price, mark price, liquidation price and margin mode.
3. If a web search tool is available, search the past 24 hours for up to 3 headlines about Hyperliquid or the crypto market.

## How to state the numbers

- Funding on Hyperliquid is settled every hour. Show the hourly rate as given by the tool, and its annualized rate (hourly rate x 24 x 365). Say which side pays: positive funding means longs pay shorts.
- Open interest: give the current value and the change over 24h when the tool provides it; never estimate a missing number.
- Liquidation distance per position = |mark price - liquidation price| / mark price, as a percentage. Liquidation is triggered on the mark price, not the last trade. If the tool gives no liquidation price (for example a well-collateralized cross position), say so instead of computing one.
- Use the precision the tool returns. Do not round prices to fewer significant figures than shown.

## Write

- One line per coin: price, 24h change, funding (hourly / annualized), OI change.
- A "Positions" section: one line per position with its liquidation distance. Flag any position within 10% of liquidation first.
- A "Headlines" section with at most 3 items, each with its source name. Skip the section if nothing relevant was found.
- Keep the whole brief under 300 words. No trading advice beyond pointing at risk; never promise returns.`,
  references: [],
};

export const RISK_CHECK_V1: OfficialSkillVersion = {
  key: "risk-check",
  version: 1,
  description:
    "Check account risk on Hyperliquid in a fixed order: liquidation distance, margin usage and funding on held positions, then open orders. Use when a risk alert fires or when asked how risky the account is right now.",
  body: `# Risk Check

Answer one question first: how close is the account to liquidation, and why. Then explain the rest. Stay calm and specific.

## Read, in this order

1. Account state: account value, total margin used, withdrawable amount, and for each position the size, side, entry price, mark price, liquidation price, leverage and margin mode (cross or isolated).
2. Funding for every held coin.
3. Open orders, including trigger (take profit / stop loss) orders.
4. If this run was started by a condition check, the conditions that fired.

## Check

- Liquidation distance per position = |mark price - liquidation price| / mark price. Liquidation uses the mark price and happens when account equity falls below the maintenance margin; maintenance margin is half of the initial margin at the coin's maximum leverage.
- Cross positions share one account value (it includes unrealized PnL), so a loss on one cross position moves every cross liquidation price. Isolated positions only use their own margin; say which mode each position is in.
- Margin ratio: report it as the tool gives it. Above 80% is high.
- Funding: flag held positions paying adverse funding (longs paying when funding is positive, shorts paying when it is negative). Funding is settled every hour; give the hourly rate as shown.
- Open orders: flag orders that would increase a position already close to liquidation, and positions with no stop loss.

## Write

- First line: the single most urgent item, with the number.
- Then one short line per position, nearest to liquidation first.
- If conditions fired, say what was crossed and by how much, and what changed since the last check if that is known.
- Never place, change or cancel orders as part of this check. If action seems needed, say what the owner could consider and let them decide.`,
  references: [],
};

export const TRADE_REVIEW_V1: OfficialSkillVersion = {
  key: "trade-review",
  version: 1,
  description:
    "Review the owner's Hyperliquid trading over a period from actual fills: realized PnL by coin, fees, funding and the equity curve, with at most 3 actionable observations. Use for weekly or monthly reviews, or when asked how trading went.",
  body: `# Trade Review

Base every number on the owner's actual fills and account history for the period in scope (default: the past 7 days). Never invent or extrapolate a number.

## Read

1. Fills in the period: coin, side, size, price, fee and the realized (closed) PnL of each fill.
2. Funding payments in the period, per coin.
3. Account value history for the equity curve, if available.

## Aggregate

- Realized PnL by coin = sum of the closed PnL of that coin's fills. Fees are charged per fill; report them separately and do not net them silently into PnL.
- Funding by coin = sum of funding paid or received. Funding is settled hourly on the position's notional value at the oracle price.
- Net result for the period = realized PnL - fees + funding received - funding paid. Show the parts, then the total.
- Win rate only if there are at least 5 closed trades; otherwise say the sample is too small.
- Equity curve: start value, end value, the largest drawdown inside the period if the history allows it.

## Write

- A table or list by coin: fills, realized PnL, fees, funding.
- The net result and the equity change.
- At most 3 observations, each tied to a number above and phrased as something the owner can do differently (for example position sizing, holding through adverse funding, fee tier from taker-heavy trading).
- No promise of returns and no advice beyond the owner's own trading.`,
  references: [],
};

export const TRADE_JOURNAL_V1: OfficialSkillVersion = {
  key: "trade-journal",
  version: 1,
  description:
    "Keep a trade journal entry for a trade: thesis, plan, what actually happened and the lesson. Use when the owner wants to log, journal or write up a trade, before or after it.",
  body: `# Trade Journal

Write one journal entry per trade. Ask the owner for what only they know; read the rest from their account.

## Entry sections

1. **Trade**: coin, side, size, entry price and time. Read them from the owner's fills or open position when they exist; otherwise ask.
2. **Thesis**: why the owner took the trade, in their words. Ask if they have not said it. Do not invent a thesis.
3. **Plan**: target, invalidation (stop) level, intended holding time and planned size as a share of account value. If a stop is missing, note it.
4. **Result** (only once the trade is closed or partly closed): exit price, realized PnL and fees from the fills, funding paid or received while it was open, and how long it was held.
5. **Review**: did the trade follow the plan? Compare the actual exit with the planned target and stop.
6. **Lesson**: one or two sentences the owner agrees with. Offer a draft and let them change it.

## Rules

- Use the numbers the tools return, at their precision. Mark any number the owner gave you as "owner-reported".
- Keep each entry under 200 words.
- Journaling never places, changes or cancels orders.`,
  references: [],
};
