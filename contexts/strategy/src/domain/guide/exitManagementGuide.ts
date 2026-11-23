// 写法指南的「离场单管理规则」一节（SIG-199）：拼进结构化策略指南，写给模型看，所以用英文。示例由
// `structuredExitManagement.test.ts` 并进结构化示例后保存并回测，保证照抄能过校验。

/** 并进 `STRUCTURED_STRATEGY_EXAMPLE` 的增量：两个参数、一个观察点、两条离场单管理规则。 */
export const EXIT_MANAGEMENT_EXAMPLE = {
  parameters: [
    { id: "lockTrigger", title: "Lock-in trigger %", kind: "float", defval: 6 },
    { id: "breakevenTrigger", title: "Breakeven trigger %", kind: "float", defval: 2 },
  ],
  observations: [{ id: "gain", label: "Gain since entry", kind: "gainSinceEntry" }],
  exitManagement: [
    {
      id: "lock-in",
      name: "Lock in 3% after a 6% run",
      condition: {
        kind: "compare",
        op: "gte",
        left: { kind: "observation", id: "gain" },
        right: { kind: "parameter", id: "lockTrigger" },
      },
      action: { kind: "moveStop", to: { kind: "percent", side: "profit", value: 3 } },
    },
    {
      id: "breakeven",
      name: "Stop to breakeven after a 2% gain",
      condition: {
        kind: "compare",
        op: "gte",
        left: { kind: "observation", id: "gain" },
        right: { kind: "parameter", id: "breakevenTrigger" },
      },
      action: { kind: "moveStop", to: { kind: "breakeven" } },
    },
  ],
} as const;

export const EXIT_MANAGEMENT_GUIDE = `### Stop and target rules

- Put rules that move the open position's exit orders in the optional \`rules.exitManagement\` list. Each rule has the same \`id\`, \`name\`, \`enabled\` and \`condition\` fields as an entry or exit rule. Rule IDs are unique across both lists. The first enabled rule whose condition is true runs. The two lists are independent: on the same bar one entry or exit rule and one stop and target rule can both run. Stop and target rules run after the entry and exit rules.
- \`{ "kind": "moveStop", "to": { "kind": "breakeven" } }\` moves the stop to the position's average entry price. \`{ "kind": "moveStop", "to": { "kind": "percent", "side": "profit", "value": 3 } }\` moves it 3% from the average entry price on the profitable side: above the average for a long, below it for a short. \`"side": "loss"\` uses the losing side. \`{ "kind": "moveTakeProfit", "to": { "kind": "percent", "value": 10 } }\` moves the take profit 10% from the average entry price on the profitable side. Percent values accept a number or a parameter reference. They must be greater than 0 and less than 100, because a rule can also move a short position's levels. A parameter must be from 0.01 to 99.99.
- These actions change the exit orders that the open position already has from its opening action's \`exit\`. The other levels and trailing stops stay unchanged. \`moveStop\` adds a stop to an exit that has none, and \`moveTakeProfit\` adds a take profit. Nothing changes without a position or without exit orders. Give the opening action an \`exit\` when you plan to move it.
- A stop only tightens. A move that puts the stop further from the price is ignored. Put the larger move first, as in the example. A level that the bar's close has already reached is ignored. This applies to stops and take profits.
- When \`rules.exitManagement\` has an enabled rule, an opening action does nothing while the position it opened in the same direction is open. This prevents it from restoring the original exit levels. An opening action in the other direction still reverses the position, even when it shares the entry ID.
- \`{ "id": "gain", "kind": "gainSinceEntry" }\` is an observation of the open position's gain in percent from its average entry price. It is positive when the price moved in your favor, for longs and shorts. Without a position it is unknown, so conditions that use it are not true. \`barsAgo\` and crosses follow bars, not positions: after a reversal, the previous bar still holds the previous position's gain.

Add these to the example definition below to move its stop as the position gains:

\`\`\`json
${JSON.stringify(EXIT_MANAGEMENT_EXAMPLE, null, 2)}
\`\`\`

Append \`parameters\` and \`observations\` to those lists, and put \`exitManagement\` in \`rules\` next to \`entryExit\`.
`;
