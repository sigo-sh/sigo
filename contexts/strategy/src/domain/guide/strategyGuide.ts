import { SCRIPT_BUILTINS } from "../script/globals";
import { DSL_VERSION } from "../value-objects/versions";
import { STRUCTURED_STRATEGY_GUIDE } from "./structuredStrategyGuide";

// 给 AI 的策略脚本 DSL 指南（SIGLA-1876，spec §8 `get_strategy_guide`）：按需加载进模型上下文，写给模型看，所以用英文。
// 覆盖全部已实现的 API（`strategyGuide.test.ts` 从运行时取 API 清单比对，加了 API 没写进来就红），示例都过静态校验、能跑完
// 回测。DSL 归 strategy context：Bot 经 strategy Worker 取这份文本，保证与线上校验器同一版本。

export interface GuideExample {
  readonly title: string;
  readonly description: string;
  readonly source: string;
}

export const STRATEGY_GUIDE_EXAMPLES: readonly GuideExample[] = [
  {
    title: "RSI dip buyer with stop loss and take profit",
    description:
      "Buys half of equity when RSI crosses below the oversold level, with a fixed stop and target set at entry; exits early when RSI recovers.",
    source: `const length = input.int("RSI length", 14, { minval: 2, maxval: 100 });
const oversold = input.float("Oversold level", 30, { minval: 1, maxval: 50 });
const exitLevel = input.float("Exit level", 55, { minval: 10, maxval: 90 });
const stopPct = input.float("Stop loss %", 3, { minval: 0.1, maxval: 50 });
const targetPct = input.float("Take profit %", 6, { minval: 0.1, maxval: 100 });

const rsi = ta.rsi(close, length);
const price = close.at(0);

if (ta.crossunder(rsi, oversold)) {
  strategy.entry("dip", "long", { qty: 50, qty_type: "percent_of_equity", reason: "RSI crossed below the oversold level" });
  strategy.exit("dip exit", "dip", {
    stop: price * (1 - stopPct / 100),
    limit: price * (1 + targetPct / 100),
    reason: "Stop loss or take profit",
  });
}
if (ta.crossover(rsi, exitLevel)) {
  strategy.close("dip", { reason: "RSI recovered to the exit level" });
}
`,
  },
  {
    title: "EMA crossover, long and short",
    description:
      "Always in the market: long when the fast EMA crosses above the slow EMA, short when it crosses below. An entry in the opposite direction closes the current position first.",
    source: `const fastLength = input.int("Fast EMA length", 12, { minval: 1, maxval: 200 });
const slowLength = input.int("Slow EMA length", 26, { minval: 2, maxval: 400 });
const allowShorts = input.bool("Allow shorts", true);

const fast = ta.ema(close, fastLength);
const slow = ta.ema(close, slowLength);

if (ta.crossover(fast, slow)) {
  strategy.entry("long", "long", { reason: "Fast EMA crossed above slow EMA" });
}
if (ta.crossunder(fast, slow)) {
  if (allowShorts) {
    strategy.entry("short", "short", { reason: "Fast EMA crossed below slow EMA" });
  } else {
    strategy.close("long", { reason: "Fast EMA crossed below slow EMA" });
  }
}
`,
  },
  {
    title: "Channel breakout with a trailing stop",
    description:
      "Compares the close with the highest high of the previous N bars, not counting the bar that just closed, so it loops over high.at(i) (ta.highest counts the current bar). Buys a fixed USDC amount on a breakout and trails the stop by a percentage of the entry price.",
    source: `const lookback = input.int("Channel length", 20, { minval: 2, maxval: 500 });
const trailPct = input.float("Trailing stop %", 4, { minval: 0.1, maxval: 50 });
const size = input.float("Position size (USDC)", 2000, { minval: 10 });

let channelHigh = -Infinity;
for (let i = 1; i <= lookback; i++) {
  channelHigh = Math.max(channelHigh, high.at(i));
}

const price = close.at(0);
if (Number.isFinite(channelHigh) && price > channelHigh) {
  strategy.entry("breakout", "long", { qty: size, qty_type: "cash", reason: "Close broke above the channel high" });
  strategy.exit("trail", "breakout", {
    trail_offset: price * (trailPct / 100),
    reason: "Trailing stop",
  });
}
`,
  },
  {
    title: "Bollinger Band reversion with an ATR stop",
    description:
      "Buys below the lower band and sells short above the upper band, with a stop a few ATRs away; closes when the price gets back to the middle band.",
    source: `const length = input.int("Band length", 20, { minval: 2, maxval: 500 });
const width = input.float("Band width (std devs)", 2, { minval: 0.5, maxval: 5 });
const atrLength = input.int("ATR length", 14, { minval: 1, maxval: 200 });
const atrStop = input.float("Stop distance (ATRs)", 2, { minval: 0.5, maxval: 10 });

const [middle, upper, lower] = ta.bb(close, length, width);
const atr = ta.atr(atrLength);
const price = close.at(0);
const ready = !Number.isNaN(middle) && !Number.isNaN(atr);

if (ready && price < lower) {
  strategy.entry("long", "long", { qty: 50, reason: "Close fell below the lower band" });
  strategy.exit("long stop", "long", { stop: price - atrStop * atr, reason: "ATR stop" });
}
if (ready && price > upper) {
  strategy.entry("short", "short", { qty: 50, reason: "Close rose above the upper band" });
  strategy.exit("short stop", "short", { stop: price + atrStop * atr, reason: "ATR stop" });
}
if (price > middle) strategy.close("long", { reason: "Back to the middle band" });
if (price < middle) strategy.close("short", { reason: "Back to the middle band" });
`,
  },
  {
    title: "Trend pullback with a limit entry and a cooldown",
    description:
      "In an uptrend (close above the SMA), rests a limit buy below the close; cancels it when the trend breaks. Uses state to wait a few bars after each signal before placing a new one.",
    source: `const trendLength = input.int("Trend SMA length", 50, { minval: 2, maxval: 1000 });
const pullbackPct = input.float("Pullback %", 1.5, { minval: 0.1, maxval: 20 });
const cooldownBars = input.int("Cooldown bars", 6, { minval: 0, maxval: 500 });
const stopPct = input.float("Stop loss %", 2.5, { minval: 0.1, maxval: 50 });

const trend = ta.sma(close, trendLength);
const price = close.at(0);

if (typeof state.barsSinceSignal !== "number") state.barsSinceSignal = cooldownBars;
state.barsSinceSignal = state.barsSinceSignal + 1;

const uptrend = !Number.isNaN(trend) && price > trend;
if (uptrend && state.barsSinceSignal > cooldownBars) {
  const entryPrice = price * (1 - pullbackPct / 100);
  strategy.entry("pullback", "long", { qty: 100, limit: entryPrice, reason: "Limit buy on a pullback in an uptrend" });
  strategy.exit("pullback stop", "pullback", { stop: entryPrice * (1 - stopPct / 100), reason: "Stop loss" });
  state.barsSinceSignal = 0;
}
if (!uptrend) {
  strategy.cancel("pullback");
  strategy.close("pullback", { reason: "Close fell below the trend SMA" });
}
`,
  },
];

/** 校验器白名单里除 `Math` 外的内建（`Math` 只能写成 `Math.<name>`，单独说）。从白名单生成，不手抄。 */
const OTHER_BUILTINS = SCRIPT_BUILTINS.filter((name) => name !== "Math")
  .map((name) => `\`${name}\``)
  .join(", ");

const exampleSections = STRATEGY_GUIDE_EXAMPLES.map(
  (example, index) => `### Example ${index + 1}: ${example.title}

${example.description}

\`\`\`ts
${example.source}\`\`\``,
).join("\n\n");

const GUIDE_TEXT = `# Sigla strategy script guide (DSL version ${DSL_VERSION})

A strategy decides when to trade one Hyperliquid main-DEX perp. Author new strategies as structured observations and rules. The platform compiles them into the Pine-style strategy script language described below. Backtests and deployments run the resulting script without a model.

${STRUCTURED_STRATEGY_GUIDE}

## How a script runs

- The whole script runs once per **closed** bar, top to bottom. Supported bar intervals: \`1m\`, \`5m\`, \`15m\`, \`1h\`, \`4h\`, \`1d\`.
- \`1m\` and \`5m\` bars come from the continuous 1m archive (a \`5m\` bar is five complete 1m bars). Their history is short, so their backtests usually carry the small-sample warning, and one backtest covers at most the latest 30 days (\`1m\`) or 90 days (\`5m\`). A \`1m\` deployment evaluates every minute; since a bar is one minute, its stops and targets are checked at that bar's close.
- The traded market, decision interval, leverage and starting capital come from the run config. Additional candle observations can explicitly select a coin or interval for signals.
- Orders placed at a bar's close fill at the **next bar's open** plus slippage (market orders). A limit entry fills only when a later bar's high/low crosses the limit price, at the limit price.
- Stop / take-profit / trailing stops trigger on bar highs and lows and fill at the trigger price plus slippage. If a stop and a target are both hit in the same bar, the stop counts first.
- Backtests charge the Hyperliquid taker fee and the Sigla builder fee (reported separately), settle funding every hour, and use Hyperliquid **isolated margin**: a position's margin is its notional ÷ leverage (entry fees and funding come out of it), and a liquidation by Hyperliquid maintenance-margin rules loses only that position's margin; the rest of the capital keeps trading.
- **Leverage sets how close liquidation is.** The liquidation price sits roughly (1 ÷ leverage − maintenance margin rate) away from the entry, so high leverage gets liquidated by small moves. Pick leverage for the stop distance you can survive, not only for position size.

## Rules the validator enforces

- Plain TypeScript/JavaScript statements only: \`const\`, \`let\`, \`if\`, loops, functions, arrays, objects. Type annotations are fine; \`enum\`, \`namespace\` and decorators are not.
- No \`import\` / \`export\`, no network (\`fetch\`), no clock (\`Date\`), no randomness (\`Math.random\`), no \`eval\` / \`Function\`, no \`async\` / \`await\`, no \`console\`, no \`globalThis\`.
- Allowed built-ins: \`Math.<name>\` (except \`random\`), ${OTHER_BUILTINS}.
- The platform names (\`input\`, \`ta\`, \`strategy\`, \`open\`, \`high\`, \`low\`, \`close\`, \`volume\`, \`state\`, \`candle\`) cannot be redeclared or reassigned.
- Limits: script at most 64 KB; \`state\` at most 64 KB as JSON; about 100 ms CPU per bar.
- Saving returns every problem with its line and column; fix them all and save again. A backtest that fails reports the bar and the source line; fix the script and save a new version.

## Parameters: \`input.*\`

Declare tunable parameters at the top level only, as \`const name = input.<kind>(...)\` with literal arguments:

- \`input.int(title, default, { minval, maxval })\` – an integer.
- \`input.float(title, default, { minval, maxval })\` – a number.
- \`input.bool(title, default)\` – \`true\` / \`false\`.

The title is the parameter's key: a run config's \`params\` (for example \`{ "RSI length": 21 }\`) overrides the default without saving a new version. \`minval\` / \`maxval\` are optional. Note the order: title first, then the default (Pine puts the default first).

## Price series

\`open\`, \`high\`, \`low\`, \`close\` and \`volume\` are series of closed bars. Read them with \`.at(n)\`: \`close.at(0)\` is the bar that just closed, \`close.at(1)\` the one before (Pine's \`close[1]\`). \`open.at(0)\`, \`high.at(0)\`, \`low.at(0)\` and \`volume.at(0)\` work the same way. Before enough bars exist the value is \`NaN\`; you can look back at most 5000 bars.

\`candle(field, coin, interval, barsAgo)\` reads an archived candle at the decision's close. Give all four arguments as literals. Use \`null\` for the run coin or interval. \`candle("close", "BTC", "4h", 0)\` on a 1h run sees the prior 4h candle until the next 4h candle closes. Offsets from 0 to 5000 count bars of the selected interval. Saving, backtesting, or starting a deployment returns \`unknown_market\` if the archive has no market record for a referenced coin. A missing expected candle yields \`NaN\`. Guard comparisons, especially negated ones, with \`Number.isFinite\`. Deployments give late data up to two minutes after the observed candle closes and treat delisted reference markets as missing immediately. Use at most four coin/interval selectors and 16 distinct reads (selector, field and offset). Backtests exceeding 50,000 decision bars or 600,000 projected values return \`observation_data_limit\` without using daily quota. Shorten the range or reduce the number of reads.

### Built-in observations (DSL 7)

- \`candle("tradeCount", null, null, 0)\` reads the archived number of trades. Zero means a known zero-trade bar; legacy bars may return \`NaN\`.
- \`candle("fundingRate", null, null, 0)\` and \`candle("premium", null, null, 0)\` read the settlement for the hour containing the referenced decision bar’s last millisecond. A bar closing exactly on the hour uses the previous hour’s settlement. The row must have settled by the bar close. You can select a coin, and the interval argument must be \`null\`. Both values are decimal ratios. A missing settlement or a missing premium yields \`NaN\`.
- \`candle("utcHour", null, null, 0)\`, \`candle("utcMinute", null, null, 0)\`, and \`candle("utcWeekday", null, null, 0)\` give the just-closed decision bar's **opening hour, minute and weekday in UTC** (0–23, 0–59, and Sunday = 0 through Saturday = 6). These fields take the literal selector \`null, null, 0\`.

### Minute market observations (DSL 10)

Use \`candle("openInterest", "BTC", null, 0)\` or replace the coin with \`null\` for the run coin. The interval must be \`null\`. For each decision bar, including 1m and 5m, read the snapshot from the last UTC minute before its close. Offsets count decision bars. A missing minute yields \`NaN\`. Guard comparisons with \`Number.isFinite\`.

- \`openInterest\` is in base-coin units. \`openInterestChange\` subtracts the previous decision bar's OI in the same units and requires both samples.
- \`markOracleBasis\` is \`(markPx - oraclePx) / oraclePx\` as a decimal ratio. \`volume24h\` is 24-hour notional volume in USD.
- \`predictedFundingRate\`, \`binancePredictedFundingRate\`, and \`bybitPredictedFundingRate\` are the hourly equivalents of the venues' next predicted rates. HL settles hourly. Binance and Bybit rates are divided by the settlement interval in the snapshot. A missing venue or unknown external interval yields \`NaN\`.
- \`binanceFundingSpread\` and \`bybitFundingSpread\` give the external hourly rate minus the HL hourly rate from the same snapshot. Both rates must be available. For basis, rates and spreads, 0.0001 means 0.01%.

These data sources accumulate history once collection starts. Bot backtests include each referenced coin and source's first archived sample as a UTC timestamp in \`marketObservationCoverage\`, or \`null\` when no sample is archived. Conditions depending on unavailable data stay unknown. If the minute market data and minute candles together need more than 8,000 hourly chunks, shorten the backtest or reduce the number of referenced markets and sources.

At deployment startup, resume, or version switch, warmup reads minute market data for the newest decision bars that fit within 192 hourly chunks across all referenced markets and sources. Earlier minute market observations are unknown during warmup, so state may differ from a backtest across the same history. Staging only reads sealed hourly chunks, which typically arrive after its two-minute wait. Expect minute market observations to be unknown during testnet deployment QA.

## Indicators: \`ta.*\`

- \`ta.sma(source, length)\` – simple moving average.
- \`ta.ema(source, length)\` – exponential moving average.
- \`ta.rsi(source, length)\` – relative strength index (0–100).
- \`ta.crossover(a, b)\` – \`true\` on the bar where \`a\` moves above \`b\` (\`a > b\` now and \`a <= b\` on the previous bar).
- \`ta.crossunder(a, b)\` – \`true\` on the bar where \`a\` moves below \`b\`.
- \`ta.highest(source, length)\` / \`ta.lowest(source, length)\` – highest / lowest value of the last \`length\` bars, **including the bar that just closed**. To compare with the previous bars only, loop over \`high.at(i)\` from \`i = 1\`.
- \`ta.change(source, length)\` – this bar's value minus the value \`length\` bars ago (\`length\` defaults to 1).
- \`ta.stdev(source, length, biased)\` – standard deviation of the last \`length\` values; \`biased\` defaults to \`true\` (population, divides by \`length\`), \`false\` divides by \`length - 1\`.
- \`ta.rma(source, length)\` – Wilder's moving average (the smoothing RSI and ATR use).
- \`ta.tr(handleNa)\` – true range: the largest of \`high - low\`, \`|high - previous close|\` and \`|low - previous close|\`. On the first bar there is no previous close: \`ta.tr(true)\` returns \`high - low\`, \`ta.tr()\` returns \`NaN\`.
- \`ta.atr(length)\` – average true range, \`ta.rma(ta.tr(true), length)\`.
- \`ta.bb(source, length, mult)\` – Bollinger Bands: returns \`[middle, upper, lower]\`, where \`middle\` is the SMA and the bands are \`mult\` population standard deviations away. Destructure it: \`const [middle, upper, lower] = ta.bb(close, 20, 2);\`.
- \`ta.macd(source, fastLength, slowLength, signalLength)\` – returns \`[macd, signal, histogram]\`: the fast EMA minus the slow EMA, its EMA, and their difference. \`const [macdLine, signalLine, histogram] = ta.macd(close, 12, 26, 9);\`.

\`source\`, \`a\` and \`b\` can be a series (\`close\`) or a number computed this bar (\`(high.at(0) + low.at(0)) / 2\`, another indicator's value). \`length\` is an integer from 1 to 5000. Indicators return \`NaN\` until they have enough data; check with \`Number.isNaN(x)\`. A windowed indicator (sma, highest, lowest, change, stdev, bb) also returns \`NaN\` while its window still contains a \`NaN\` input, for example the first bars of another indicator.

**Call every \`ta.*\` function on every bar, unconditionally, in the same order.** Like Pine, each call is its own indicator instance identified by call order. Compute the value first, then use it inside \`if\` blocks.

Other indicators (WMA, stochastic, CCI…) are not built in: compute them from \`.at(n)\` in a loop, from the built-ins above, or keep running values in \`state\`. An indicator's value cannot be indexed (there is no Pine \`ta.highest(high, 20)[1]\`): keep the previous value in \`state\` if you need it.

## Orders: \`strategy.*\`

- \`strategy.entry(id, direction, { qty, qty_type, limit, stop, reason })\` – open a position. \`direction\` is \`"long"\` or \`"short"\`. An entry in the same direction as the open position is ignored (use \`strategy.add\` to add to it); an entry in the opposite direction closes the position first, then opens the new one.
  - \`qty_type\`: \`"percent_of_equity"\` (default; notional = equity × qty / 100, so \`qty: 100\` uses all equity and more than 100 uses leverage up to equity × leverage), \`"cash"\` (notional in USDC) or \`"fixed"\` (contracts of the coin, e.g. \`0.01\` BTC). Default \`qty\` is 100 percent of equity.
  - \`limit\`: makes it a limit order that rests until filled, replaced by a new entry with the same id, or cancelled.
  - \`qty_type: "risk"\` uses \`qty\` as a percentage of equity greater than 0 and at most 100. Declare a fixed stop for the same entry ID in the same evaluation, before or after \`strategy.entry\`. Use the signal close for market entries, the rounded limit for limit entries, and the trigger price for breakout entries. Backtest, paper and live use that decision price for sizing and the buying-power cap. Actual fills, slippage and fees can change the realized loss. A missing or invalid stop skips the new entry. A reversal still closes the old position.
  - \`stop\`: a positive breakout price. A long triggers on a high at or above it, a short on a low at or below it. With \`stop\` alone, the backtest and paper engine uses the trigger price, or the open if the bar gaps past it, plus configured slippage. With \`stop\` and \`limit\`, only the trigger activates the limit. If an intrabar trigger cannot fill at the trigger price within the limit, the limit is eligible from the next bar. The live exchange triggers on mark. If mark has crossed the trigger before submission, it sends a protected market IOC or a regular limit order. A resting breakout in the opposite direction reverses on fill, using one live order for the existing size plus the new size.
  - To arm both sides of a channel, submit the long and short stops with different IDs in the same evaluation. The first breakout fill cancels the other order in simulation and on live reconciliation. If both orders fill before live reconciliation, the deployment can detect position drift.
- \`strategy.exit(id, from_entry, { stop, limit, take_profit_tiers, trail_offset, trail_price, reason })\` – attach an exit to the position opened by entry \`from_entry\`; its stop and ordinary target cover the whole position. Give at least one of \`stop\` (stop-loss price), \`limit\` (whole-position take-profit price), \`take_profit_tiers\` or \`trail_offset\` (trailing-stop distance in **price units**, not ticks). \`trail_price\` is an optional activation price for the trailing stop. The exit waits if the position is not open yet. An exit without tiers re-arms at the same prices when that entry opens again unless replaced or cancelled. Call it once when you enter (as in the examples), not on every bar, unless you mean to move the levels.
- \`take_profit_tiers: [{ limit: 110, qty_percent: 40 }, { limit: 120, qty_percent: 60 }]\` (DSL 11) attaches sized targets when entering. Give one group per entry, with 1–10 positive target prices and quantities totaling at most 100%. A group excludes the whole-position \`limit\`. Targets are sized from the filled position, rounded down to its size step. At 100% the farthest target takes the rounding remainder. A tier with less than $10 at its rounded trigger price is skipped and that amount stays in the position. Stop-loss and trailing stop still cover the remaining position. A target fill never resizes other targets; adding or reducing separately redistributes the remaining quantities. A position keeps its first tier prices and allocations. Closing discards this exit, including its stop and trailing stop. Declare it again for the next position. If you reverse with the same entry ID and declare new tiers for the reverse entry, they arm when that entry fills. Use \`strategy.adjust_exits({ stop })\` to move its stop. The adjustment's \`limit\` leaves the group unchanged.
- \`strategy.close(id, { qty_percent, reason })\` – close the position opened by entry \`id\` at the next open. Ignored if there is none. \`qty_percent\` (DSL 9) closes only that percentage of the position: greater than 0 and at most 100, default 100. Versions saved before DSL 9 ignore it and close the whole position. The size rounds down to the coin's size step, and a reduction that rounds to 0 is skipped (\`size_below_lot\`). Each partial close is its own trade with a share of the entry fees and funding. Whole-position exits continue to protect the remainder. Sized take-profit targets reallocate after the reduction. In live trading Hyperliquid rejects a partial close below $10 of notional, so it is skipped; closing the whole position has no minimum.
- \`strategy.add(id, { qty, qty_type, reason })\` (DSL 9) – add to the position opened by entry \`id\`, in its direction, at the next open. Ignored unless that position is open at this bar's close, or if it has closed or reversed by the next open. \`qty\` is required; \`qty_type\` works as in \`strategy.entry\`, with equity including the position's unrealized PnL. Buying power is the cash outside this position's isolated margin times leverage: an isolated position's unrealized PnL cannot fund new orders. \`qty_type: "risk"\` budgets against the position's nearest stop after this evaluation's exits and \`strategy.adjust_exits\` calls, and is skipped (\`invalid_risk_stop\`) without one. The average entry price becomes the size-weighted average, and the isolated margin and liquidation price are recomputed. Exit prices stay fixed. Sized take-profit targets reallocate after the add. A script that adds on every bar while a condition holds keeps adding until buying power runs out, so add on a cross or cap it with \`strategy.position_adds\`.
- \`strategy.cancel(id)\` – cancel a resting limit or breakout entry, or an exit, by id. Ignored if there is none.
- \`strategy.adjust_exits({ stop, limit })\` (DSL 6) – move the stop-loss price (\`stop\`) and/or the take-profit price (\`limit\`) of every exit order on the open position, including exits placed earlier on this bar. Their other levels, trailing stops and reasons stay unchanged. Give at least one of the two. The stop only tightens: a long's stop only moves up and a short's only moves down. An exit without a stop gets this one. A level that this bar's close has already reached is ignored. Nothing changes without a position or without exit orders. Call it only while \`strategy.position_size !== 0\`, because prices must be positive. A later \`strategy.exit\` with the same id replaces the levels again. Adjusted levels belong to the open position: when it closes they are discarded, so call \`strategy.exit\` again before the same entry opens again (a plain \`strategy.exit\` comes back when its entry reopens).

- \`strategy.notify(id)\` – record a rule notification at bar close. The ID and bar-close time are visible in backtest details and deployment events. An unmuted deployment sends at most one rule notification per bar, with the strategy name and coin.

Every order accepts an optional \`reason\` (up to 200 characters). It appears in the backtest's trade list, so write what triggered the trade. Order ids are strings up to 64 characters.

Read-only position fields (DSL 3):

- \`strategy.position_size\` – the open position in coin units: positive when long, negative when short, \`0\` when flat.
- \`strategy.position_avg_price\` – the position's average entry price, \`0\` when flat.
- \`strategy.position_entry_id\` (DSL 6) – the id of the entry that opened the position, \`""\` when flat.
- \`strategy.position_adds\` (DSL 9) – how many \`strategy.add\` orders filled on the open position, \`0\` when flat. Use it to cap adds.
- \`strategy.has_position\` and \`strategy.position_direction\` (DSL 7) give 1 / 0 for holding / flat and 1 / -1 / 0 for long / short / flat.
- \`strategy.bars_since_open\` and \`strategy.bars_since_close\` (DSL 7) count decision intervals since the deployment ledger last opened a position or fully closed one. The interval containing the fill is 0. Partial fills that only increase or reduce an existing position leave both clocks unchanged. If there is no recorded open or close, its value is \`NaN\`.

Use these fields to gate entry or implement a cooldown. Keep any other history in \`state\`.

## Script state: \`state\`

\`state\` is a plain object that persists between bars (Pine's \`var\`). Set and read its properties (\`state.count = (state.count ?? 0) + 1\`); do not replace the object itself. Only JSON values survive between bars (\`NaN\` and \`Infinity\` become \`null\`); initialize properties with a type check on the first bar.

## Converting from Pine

- \`//@version\`, \`strategy(...)\`, \`plot\`, \`plotshape\`, \`alertcondition\`: drop them.
- \`close[1]\` → \`close.at(1)\`; \`var x = 0\` → \`state.x\`; \`na(x)\` → \`Number.isNaN(x)\`; \`nz(x)\` → \`Number.isNaN(x) ? 0 : x\`.
- \`[middle, upper, lower] = ta.bb(close, 20, 2)\` → \`const [middle, upper, lower] = ta.bb(close, 20, 2);\` (the same for \`ta.macd\`); the \`ta.tr\` variable → \`ta.tr()\`.
- \`input.int(14, "Length")\` → \`input.int("Length", 14)\`.
- \`strategy.entry("L", strategy.long)\` → \`strategy.entry("L", "long")\`; \`strategy.exit("X", "L", stop=s, limit=t)\` → \`strategy.exit("X", "L", { stop: s, limit: t })\`.
- \`ta.highest(high, n)[1]\` (previous bars only) → a loop over \`high.at(i)\` from \`i = 1\` (see Example 3); other missing built-ins: compute them yourself.

## Run config (for backtests)

\`coin\` (a main-DEX perp such as \`BTC\`, \`ETH\` or \`kPEPE\`), \`interval\` (\`15m\` / \`1h\` / \`4h\` / \`1d\`), \`leverage\` (integer, at most the coin's max leverage), \`initialCapital\` (USDC, default 10000), \`params\` (parameter title → value; missing ones use the defaults; unknown titles fail the backtest) and \`costs\` (\`slippageBps\`, default 5; \`hlFeeRate\`, default the base taker tier).

## Examples

${exampleSections}
`;

export interface StrategyGuide {
  readonly dslVersion: number;
  readonly text: string;
}

export const STRATEGY_GUIDE: StrategyGuide = { dslVersion: DSL_VERSION, text: GUIDE_TEXT };
