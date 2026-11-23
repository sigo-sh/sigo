import {
  MAX_CUSTOM_OBSERVATION_CODE_BYTES,
  MAX_CUSTOM_OBSERVATION_INPUTS,
  type CustomObservationContent,
} from "../structured/customObservation";

// 写法指南的「自定义观察点」一节（SIG-202，spec §14.2 / §14.9）：写给模型看，用英文。示例在 `observationLibrary.test.ts` 里存进库、
// 被结构化策略引用并跑完回测。

/** 存进观察点库的示例（`save_custom_observation` 的内容）。 */
export const CUSTOM_OBSERVATION_EXAMPLE = {
  name: "Volume surge",
  description:
    "True when this candle's volume is more than the chosen multiple of its average volume.",
  output: "boolean",
  inputs: [
    { name: "length", label: "Average length", kind: "number" },
    { name: "multiple", label: "Multiple", kind: "number" },
  ],
  code: `const average = ta.sma(volume, inputs.length);
memory.candles = (typeof memory.candles === "number" ? memory.candles : 0) + 1;
if (!Number.isFinite(average)) return null;
return volume.at(0) > average * inputs.multiple;`,
} satisfies CustomObservationContent;

/** 结构化定义里引用它的观察点（库 ID 换成保存时返回的 `observationId`）。 */
export const CUSTOM_OBSERVATION_REFERENCE_EXAMPLE = {
  id: "surge",
  label: "Volume surge",
  kind: "custom",
  libraryId: "<observationId from save_custom_observation>",
  inputs: { length: { kind: "parameter", id: "volumeLength" }, multiple: 2 },
} as const;

export const CUSTOM_OBSERVATION_GUIDE = `### Custom observations (observation library)

When no built-in observation captures the user's idea, write a custom observation, save it to the user's observation library with \`save_custom_observation\`, and reference it from any structured strategy. Check \`list_custom_observations\` first and reuse a fitting one; read one with \`get_custom_observation\` before changing its code.

- The code is the body of \`function observe(inputs, memory) { ... }\`. It may use the price series (\`close.at(n)\`, ...), \`ta.*\`, the read-only \`strategy.position_size\` and \`strategy.position_avg_price\`, and the same plain-computation built-ins as a code strategy: no network, clock, randomness or modules. It cannot place orders, declare \`input.*\` parameters or touch \`state\`. It is validated like a script when saved and runs only in the strategy sandbox.
- \`inputs\` holds the current-bar values that the strategy binds to the declared inputs. Declare up to ${MAX_CUSTOM_OBSERVATION_INPUTS} inputs as \`{ name, label, kind: "number" | "boolean" }\` (\`name\` is a JavaScript identifier) and read them as \`inputs.<name>\`. Missing values arrive as \`NaN\` (number) or \`null\` (boolean).
- \`memory\` is this observation's own object that persists between bars, like \`state\` in a script: set its properties and do not replace it. Only JSON values survive, and it counts toward the strategy's 64 KB state limit.
- \`return\` a finite number when \`output\` is \`"number"\`, or \`true\` / \`false\` when it is \`"boolean"\`. Anything else (\`NaN\`, \`null\`, \`undefined\`) means missing data, so conditions that use it are unknown.
- Each place a strategy uses the observation runs its own copy, with its own \`memory\` and its own indicator instances: its \`ta.*\` calls never change the strategy's other indicators or other observations. Inside the observation, still call every \`ta.*\` function on every bar, before any early \`return\`, because its own indicators are matched by call order. It shares the strategy's CPU limits (100 ms per bar, 5 s per backtest), so keep loops short.
- If the code fails while a backtest or deployment runs, the error's \`observation\` names the observation (its ID in the definition, \`libraryId\`, \`revision\`, \`name\`) and gives the \`line\` and \`column\` in its own code.
- Write \`name\` and \`description\` in plain language: the user sees the description, not the code. Code is at most ${MAX_CUSTOM_OBSERVATION_CODE_BYTES / 1024} KB. To change one, read it with \`get_custom_observation\` and save with \`observationId\` and \`baseRevision\` set to the revision you read: that adds the next revision (identical content keeps the current one). If a newer revision exists, nothing is saved (\`observation_revision_conflict\`): read it again and apply your change to that code. Saving never changes existing strategy versions. \`usedBy\` lists each strategy's latest version and the versions its running or paused deployments use; \`behind: true\` marks a version that pins an older revision.
- Reference it in \`observations\` as \`{ "id", "kind": "custom", "libraryId", "revision"?, "inputs" }\`. Bind every declared input by name to an observation reference, a parameter reference, or a number (number inputs only). Without \`revision\` the save pins the latest revision. The saved definition records the pinned \`revision\` and a copy of the code in \`customObservations\`; the platform fills that list from the library and replaces anything you send in it.
- Versions, their backtests and running deployments keep the copy they were saved with. To move a strategy to a newer revision, save a new version that references it with the higher \`revision\` (or without one).
- Use \`{ "kind": "true", "observation": <observation reference> }\` for an observation that gives true or false, and \`not\` to negate it. Compare and cross conditions only take observations that give numbers.

Example value for \`save_custom_observation\`:

\`\`\`json
${JSON.stringify(CUSTOM_OBSERVATION_EXAMPLE, null, 2)}
\`\`\`

Referencing it in a definition's \`observations\`:

\`\`\`json
${JSON.stringify(CUSTOM_OBSERVATION_REFERENCE_EXAMPLE, null, 2)}
\`\`\`
`;
