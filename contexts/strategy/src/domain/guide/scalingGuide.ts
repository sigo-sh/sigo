// 写法指南的「加仓 / 减仓」一节（SIG-205）：拼进结构化策略指南，写给模型看，所以用英文。示例由 `positionScaling.test.ts`
// 并进结构化示例后保存并回测，保证照抄能过校验。

/** 并进 `STRUCTURED_STRATEGY_EXAMPLE` 的增量：两个参数、两条插在开仓规则 `buy-dip` 前面的进出场规则。 */
export const SCALING_EXAMPLE = {
  parameters: [
    { id: "trim", title: "Trim above", kind: "float", defval: 45 },
    { id: "deeper", title: "Add below", kind: "float", defval: 30 },
  ],
  entryExit: [
    {
      id: "trim",
      name: "Take half off as RSI recovers",
      condition: {
        kind: "cross",
        direction: "above",
        left: { kind: "observation", id: "rsi" },
        right: { kind: "parameter", id: "trim" },
      },
      action: { kind: "reduce", entryId: "dip", percent: 50, reason: "Take half off" },
    },
    {
      id: "average-down",
      name: "Add on a deeper dip",
      condition: {
        kind: "cross",
        direction: "below",
        left: { kind: "observation", id: "rsi" },
        right: { kind: "parameter", id: "deeper" },
      },
      action: {
        kind: "add",
        entryId: "dip",
        size: { kind: "percent_of_equity", value: 20 },
        reason: "Average down",
      },
    },
  ],
} as const;

export const SCALING_GUIDE = `### Adding to and reducing a position

- \`{ "kind": "add", "entryId": "dip", "size": { "kind": "percent_of_equity", "value": 20 } }\` adds to the open position from the opening action with that entry ID, in the same direction, at the next open. \`size\` is required and takes the same kinds as \`open\`. The position's average entry price becomes the size-weighted average, and its isolated margin and liquidation price are recomputed. \`percent_of_equity\` and \`risk\` use equity including the position's unrealized PnL. Buying power is the cash outside this position's margin times leverage, because an isolated position's unrealized PnL cannot fund new orders. \`risk\` budgets against the position's current stop and requires \`exit.stopLoss\` on the opening action with that entry ID. An add is skipped and recorded when there is no stop at that bar.
- \`{ "kind": "reduce", "entryId": "dip", "percent": 50 }\` closes that percentage of the position at the next open. \`percent\` is greater than 0 and at most 100, or a parameter from 0.01 to 100. 100 closes the whole position. The size rounds down to the coin's size step. A reduction that rounds to zero is skipped and recorded. Each reduction is its own trade in the backtest, with a share of the entry fees and funding.
- \`maxAdds\` caps how many adds one position takes: an integer from 1 to 100 or an int parameter, default 3. At the cap the add rule does not count, and lower rules are evaluated.
- \`entryId\` must match an \`open\` action. Both actions accept an optional \`reason\` and \`notify\`.
- An add or reduce rule only takes part while the position from its entry ID is open. Without that position, the rule is skipped and lower rules are evaluated. When the list has an add action, an opening action does not count while the position it opened in the same direction is open, so it never blocks an add below it. Without an add action, opening actions keep their usual behavior. A comparison stays true on consecutive bars, so a rule with it adds or reduces on every bar until the cap. Use a cross to act once per move.
- Adding and reducing keep the position's exit orders at their prices, and the exits cover the whole new size. Stop and target rules measure from the new average entry price. A stop still only tightens, so averaging down does not move a stop down.
- The position's \`strategy.position_adds\` counts its filled adds. Trade MAE and MFE count each stretch with the size and average held then. Deployments push an add or a reduction as its own notification, at most one per bar.
- In live trading an add is a same-direction order and a reduce is a reduce-only order. Hyperliquid rejects a partial reduction below $10 of notional, so live trading skips it; closing the whole position has no minimum.

Add these to the example definition below to scale in and out:

\`\`\`json
${JSON.stringify(SCALING_EXAMPLE, null, 2)}
\`\`\`

Append \`parameters\` to that list, and put the two \`entryExit\` rules before \`buy-dip\`.
`;
