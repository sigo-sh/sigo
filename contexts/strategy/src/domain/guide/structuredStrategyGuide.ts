import type { StructuredStrategyDefinition } from "../structured/definition";
import { CUSTOM_OBSERVATION_GUIDE } from "./customObservationGuide";
import { EXIT_MANAGEMENT_GUIDE } from "./exitManagementGuide";
import { SCALING_GUIDE } from "./scalingGuide";

export const STRUCTURED_STRATEGY_EXAMPLE = {
  schemaVersion: 1,
  parameters: [
    { id: "period", title: "RSI period", kind: "int", defval: 14 },
    { id: "buy", title: "Buy below", kind: "float", defval: 35 },
    { id: "sell", title: "Exit above", kind: "float", defval: 55 },
  ],
  observations: [
    { id: "close", kind: "price", field: "close" },
    {
      id: "rsi",
      label: "RSI",
      kind: "indicator",
      indicator: "rsi",
      source: { kind: "observation", id: "close" },
      length: { kind: "parameter", id: "period" },
    },
  ],
  rules: {
    entryExit: [
      {
        id: "recover",
        name: "RSI recovered",
        condition: {
          kind: "cross",
          direction: "above",
          left: { kind: "observation", id: "rsi" },
          right: { kind: "parameter", id: "sell" },
        },
        action: { kind: "close", entryId: "dip", reason: "RSI recovered" },
      },
      {
        id: "buy-dip",
        name: "RSI crossed below the buy level",
        condition: {
          kind: "cross",
          direction: "below",
          left: { kind: "observation", id: "rsi" },
          right: { kind: "parameter", id: "buy" },
        },
        action: {
          kind: "open",
          entryId: "dip",
          direction: "long",
          size: { kind: "percent_of_equity", value: 40 },
          exit: {
            id: "dip-exit",
            stopLoss: { kind: "percent", value: 3 },
            takeProfit: { kind: "percent", value: 6 },
          },
        },
      },
    ],
  },
} satisfies StructuredStrategyDefinition;

export const STRUCTURED_STRATEGY_GUIDE = `## Structured strategy definitions

Use \`definition\` by default when creating a strategy with \`save_strategy_version\`. Send exactly one of \`definition\` or \`source\`. Use \`source\` when the owner explicitly wants a code strategy or chooses to keep behavior that cannot be expressed as rules.
When editing an existing code version, keep it in \`source\` unless the owner explicitly requests conversion.

### Converting an existing code version

1. Convert only when the owner asks. Call \`get_strategy\` with the strategy ID and the requested version ID, or use the current version if they did not specify one. Read its source, parameters and saved run configs. If the tool truncates the source, tell the owner that the available text is incomplete.
2. Preserve parameter titles and defaults, observation offsets and warmup, order IDs, sizing, and exit behavior. Check for independent code branches that can act on the same bar, since each rule group executes only its first matching rule. If the code replaces an attached stop on repeated signals, check whether enabled exit-management or add rules suppress that open action while holding. If a behavior cannot be expressed faithfully, explain the difference before saving and ask whether to proceed with the proposed change.
3. Call \`save_strategy_version\` with the existing \`strategyId\` and the translated \`definition\`. This appends a version. Keep running deployments on their pinned versions.
4. Call \`run_backtest\` for the original and translated version IDs using the same explicit \`from\` and \`to\` and the same complete run config, including parameter overrides, leverage, capital and costs. Verify the actual data range, data revision and engine version match, then compare the trade counts, returns, drawdowns, fees and open position. Share both reports and explain observed differences or why a comparison was unavailable. Matching summaries describe the tested range and configuration.

### Definition fields

- Send \`schemaVersion: 1\` and the three fields in the example. Give each parameter, observation, and rule a unique ID within its list. Use rule \`name\` and observation \`label\` for user-facing names.
- A parameter has \`id\`, \`title\`, \`kind\` (\`int\` or \`float\`), \`defval\`, and optional \`minval\` and \`maxval\`. Run config \`params\` overrides values by title. Use \`{ "kind": "parameter", "id": "..." }\` to reference a parameter. Indicator lengths, the Bollinger multiplier, size values, and order level values accept a number or a parameter reference. Indicator lengths must be integers from 1 to 5000. The Bollinger multiplier must be positive.
- A price observation uses \`kind: "price"\` and \`field\` (\`open\`, \`high\`, \`low\`, \`close\`, or \`volume\`). An indicator uses \`kind: "indicator"\`, the \`indicator\` name and the named arguments from the \`ta.*\` section below. Its \`source\`, when needed, is an observation reference. Give \`length\` even for \`change\`. Select one \`output\` for \`bb\` or \`macd\` using the tuple names below. An observation reference is \`{ "kind": "observation", "id": "..." }\`, with optional integer \`barsAgo\` (0 for the current closed bar). Look back up to 5000 bars in prices and archived observations. Indicators, UTC time parts, and position observations share a history budget of 200 values, counting the largest offset per observation. This limits the per-bar serialization cost for long backtests.
- A price observation can set \`coin\` (an archived Hyperliquid main-DEX perpetual symbol) and \`interval\` (\`15m\`, \`1h\`, \`4h\`, or \`1d\`). Each omitted field defaults to the run config. For example, \`{ "id": "btc-trend", "kind": "price", "field": "close", "coin": "BTC", "interval": "4h" }\` reads the latest closed BTC 4h candle at each decision. Compare it with its \`barsAgo: 1\` reference to compare adjacent 4h closes. Indicators and crossings sample at the run's decision interval.
- Use \`{ "id": "trades", "kind": "candle", "field": "tradeCount" }\` for the number of trades in the closed bar. It accepts the same optional \`coin\` and \`interval\` as a price observation. A zero-trade bar has value 0. Old data may lack this field.
- Use \`kind: "candle"\` with \`field: "utcHour"\` (0–23), \`"utcMinute"\` (0–59), or \`"utcWeekday"\` (0 = Sunday, 6 = Saturday) for the decision bar's **opening time in UTC**. Use the run's bar without a coin or interval override. Combine parameter comparisons to express a time window.
- Use \`kind: "funding"\` with \`field: "rate"\` or \`"premium"\` to read the settlement for the hour containing the referenced decision bar’s last millisecond. A bar closing exactly on the hour uses the previous hour’s settlement. Only \`coin\` is selectable and it defaults to the run coin. Values are decimal ratios: 0.0001 means 0.01%. A missing settlement or a missing premium is unknown.
- Use \`{ "id": "oi", "kind": "market", "field": "openInterest" }\` for a minute market observation. See **Minute market observations** for all fields and units. Set \`coin\` to observe another archived main-DEX perpetual, or omit it for the run coin. Each reference uses the last UTC minute of its closed decision bar. Missing minutes, unavailable venues and dates before collection started leave dependent conditions unknown.
- Use \`kind: "position"\` with \`field: "hasPosition"\` (1 when holding, 0 when flat), \`"direction"\` (1 long, -1 short, 0 flat), \`"barsSinceOpen"\` or \`"barsSinceClose"\`. The fill's decision interval counts as 0. The count is unknown until the ledger has a relevant fill. For a cooldown, combine flat with a comparison on \`barsSinceClose\`. Live deployments use their own ledger.
- Conditions use \`kind: "compare"\` with \`op: "lt" | "lte" | "eq" | "neq" | "gte" | "gt"\`, or \`kind: "cross"\` with \`direction: "above" | "below"\`. Both take \`left\` as an observation reference and \`right\` as an observation reference or a tunable parameter reference. Use \`kind: "and"\` or \`"or"\` with a nonempty \`conditions\` array, or \`kind: "not"\` with one \`condition\`. Missing data leaves a condition unknown, even under \`not\`. An independent true branch can make an \`or\` condition true.
- \`rules.entryExit\` runs the first enabled rule whose condition is true. Enable at least one rule to save the definition. Put any exceptions above the actions they should suppress. \`{ "kind": "skip" }\` ends that bar's rule selection without placing orders. \`enabled: false\` disables a rule.
- \`open\` takes \`entryId\` and \`direction\` (\`long\` or \`short\`). Optionally give \`size: { kind, value }\` with \`percent_of_equity\` (default 100), \`cash\`, \`fixed\`, or \`risk\`. \`size: { kind: "risk", value: 1 }\` budgets 1% of equity from entry to stop and requires \`exit.stopLoss\`. The value must be greater than 0 and at most 100, and can reference a parameter. \`limitPrice: { kind: "percent", value }\` sets a pullback limit relative to the signal close. \`triggerPrice: { kind: "percent", value }\` sets a breakout price above the signal close for a long or below it for a short. Give both fields for a stop-limit order: the breakout activates the pullback limit. \`close\` takes the ID of the entry to close. Both can give a \`reason\`.
- Set \`notify: true\` on an action to send a notification when its rule wins. Use \`{ "kind": "notify" }\` to notify without placing any orders and suppress all lower-priority entry/exit rules for that bar. For this action, omit the flag or set it to true. Backtests and deployments record the rule ID and bar-close time. Muting a deployment suppresses the pushes.
- An opening action's optional \`exit\` takes an \`id\`, optional \`reason\`, and at least one of \`stopLoss\`, \`takeProfit\`, \`takeProfitTiers\`, or \`trailingStop\`. Stop and target levels are \`{ kind: "price" | "percent", value }\`. Trailing uses \`{ distance: { kind: "price" | "percent", value }, activationPrice?: { kind: "percent", value } }\`. A price distance is in price units. Percent stop, target, trailing distance and activation use the position average when already holding the same direction. Otherwise use the entry limit, the breakout trigger, or the signal close, in that order. Activation is a favorable move from that reference. All order level values must be positive. Percent level parameters start at 0.01 and are capped at 99.99 when subtracted from a reference price. Literal percentages subtracted from a reference price must be below 100.
- A percent \`open.exit.stopLoss\` can set \`reference: "signalClose"\` on market entries. Leave out both \`limitPrice\` and \`triggerPrice\`. Each execution of the open action recalculates the stop from the signal bar's close. With an enabled \`exitManagement\` rule or an enabled \`add\` action, a repeat signal for an open position with the same \`entryId\` and direction skips the open action and its attached stop update.
- For partial targets use \`takeProfitTiers: [{ level: { kind: "percent", value: 3 }, qtyPercent: 40 }, { level: { kind: "percent", value: 6 }, qtyPercent: 60 }]\` on the opening action's \`exit\`. Use one to ten positive allocations with a total of at most 100%, and choose either \`takeProfit\` or \`takeProfitTiers\`. The engine rounds each size down from the actual filled size and gives any rounding remainder to the farthest target when the total is 100%. Targets below $10 at the rounded trigger price are skipped. Stops cover the remaining position. An add or reduction resizes pending targets; filled targets stay filled. Strategies with tiers can use \`moveStop\`; the definition rejects \`moveTakeProfit\`.
- Invalid definitions return all detected issues with a JSON \`path\` and, for rule issues, the rule ID when available. Read the saved \`definition\` from \`get_strategy\` before editing it.

${EXIT_MANAGEMENT_GUIDE}
${SCALING_GUIDE}
Example value for \`definition\`:

\`\`\`json
${JSON.stringify(STRUCTURED_STRATEGY_EXAMPLE, null, 2)}
\`\`\`

${CUSTOM_OBSERVATION_GUIDE}`;
