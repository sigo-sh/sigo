// 规则的白话句子（SIG-210）：只读「How it trades」与编辑页 Then 行共用。条件树按行排：首行「If」，同组后续行写组的连接词（and / or），
// 子组先给一行「any of / all of」再缩进列出；取非写进句子（not）。观察点名与数值单独成段，渲染时加重。
import type { I18n } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import type {
  ActionView,
  ConditionNode,
  ExitView,
  LevelView,
  ObservationOperand,
  SizeView,
} from "@sigla/strategy";

import { observationName } from "./observationCopy";
import { comparisonName, numberText } from "./ruleCopy";

export interface SentencePart {
  readonly kind: "word" | "observation" | "value";
  readonly text: string;
}

export interface SentenceLine {
  /** 行首的连接词（If / and / or）；子组里的首行为 null。 */
  readonly lead: string | null;
  /** 缩进层级：根为 0。 */
  readonly depth: number;
  readonly parts: readonly SentencePart[];
}

const word = (text: string): SentencePart => ({ kind: "word", text });
const value = (text: string): SentencePart => ({ kind: "value", text });

/** 取前几根：「0」/ 空 = 最新一根，不写。 */
export function barsAgoOf(text: string): string | null {
  return text === "" || text === "0" ? null : text;
}

export function operandText(i18n: I18n, operand: ObservationOperand): string {
  const name = observationName(i18n, operand.observation);
  const ago = barsAgoOf(operand.barsAgo);
  return ago === null
    ? name
    : i18n._(msg({ message: `${ph({ name })}, ${ph({ ago })} candles ago` }));
}

function leafParts(i18n: I18n, node: Exclude<ConditionNode, { kind: "group" }>): SentencePart[] {
  const not = node.negated ? [word(i18n._(msg({ message: "not", context: "condition" })))] : [];
  if (node.kind === "truth") {
    return [
      ...not,
      { kind: "observation", text: operandText(i18n, node.observation) },
      word(comparisonName(i18n, "isTrue")),
    ];
  }
  return [
    ...not,
    { kind: "observation", text: operandText(i18n, node.left) },
    word(comparisonName(i18n, node.comparison)),
    node.right.kind === "value"
      ? value(numberText(node.right.value))
      : { kind: "observation", text: operandText(i18n, node.right.operand) },
  ];
}

function joinWord(i18n: I18n, join: "and" | "or"): string {
  return join === "and"
    ? i18n._(msg({ message: "and", context: "condition-join" }))
    : i18n._(msg({ message: "or", context: "condition-join" }));
}

function groupHead(i18n: I18n, node: Extract<ConditionNode, { kind: "group" }>): SentencePart[] {
  const head =
    node.join === "and"
      ? i18n._(msg({ message: "all of", context: "condition-group" }))
      : i18n._(msg({ message: "any of", context: "condition-group" }));
  return node.negated
    ? [word(i18n._(msg({ message: "not", context: "condition" }))), word(head)]
    : [word(head)];
}

function childLines(
  i18n: I18n,
  group: Extract<ConditionNode, { kind: "group" }>,
  firstLead: string | null,
  depth: number,
): SentenceLine[] {
  return group.children.flatMap((child, index) => {
    const lead = index === 0 ? firstLead : joinWord(i18n, group.join);
    if (child.kind !== "group") return [{ lead, depth, parts: leafParts(i18n, child) }];
    return [
      { lead, depth, parts: groupHead(i18n, child) },
      ...childLines(i18n, child, null, depth + 1),
    ];
  });
}

/** 条件树 → 行。根是没取非的组时直接列它的成员（首行 If）；根是叶子时一行。 */
export function conditionLines(i18n: I18n, node: ConditionNode | null): SentenceLine[] {
  const ifWord = i18n._(msg({ message: "If", context: "rule" }));
  if (node === null) return [];
  if (node.kind !== "group") return [{ lead: ifWord, depth: 0, parts: leafParts(i18n, node) }];
  if (!node.negated) return childLines(i18n, node, ifWord, 0);
  return [
    { lead: ifWord, depth: 0, parts: groupHead(i18n, node) },
    ...childLines(i18n, node, null, 1),
  ];
}

function levelParts(i18n: I18n, level: LevelView): SentencePart[] {
  return level.kind === "percent"
    ? [value(`${numberText(level.value)}%`)]
    : [
        word(i18n._(msg({ message: "at", context: "price-level" }))),
        value(numberText(level.value)),
      ];
}

function sizeParts(i18n: I18n, size: SizeView): SentencePart[] {
  const amount = numberText(size.value);
  switch (size.kind) {
    case "percent_of_equity":
      return [value(`${amount}%`), word(i18n._(msg`of equity`))];
    case "cash":
      return [value(amount), word("USDC")];
    case "fixed":
      return [value(amount), word(i18n._(msg`coins`))];
    case "risk":
      return [word(i18n._(msg`risking`)), value(`${amount}%`), word(i18n._(msg`of equity`))];
  }
}

function exitParts(i18n: I18n, exit: ExitView): SentencePart[][] {
  const groups: SentencePart[][] = [];
  if (exit.stopLoss !== null) {
    groups.push([word(i18n._(msg`Stop loss`)), ...levelParts(i18n, exit.stopLoss)]);
  }
  if (exit.takeProfit.mode === "one") {
    groups.push([word(i18n._(msg`Take profit`)), ...levelParts(i18n, exit.takeProfit.level)]);
  }
  if (exit.takeProfit.mode === "steps") {
    const steps = String(exit.takeProfit.tiers.length);
    groups.push([
      word(i18n._(msg`Take profit in`)),
      value(steps),
      word(i18n._(msg({ message: "steps", context: "take-profit" }))),
    ]);
  }
  if (exit.trailingStop !== null) {
    groups.push([
      word(i18n._(msg`Trailing stop`)),
      ...levelParts(i18n, exit.trailingStop.distance),
    ]);
  }
  return groups;
}

/** 加仓 / 减仓 / 平仓管的是哪笔仓位：只有一笔时不写（「Close position」就够了）。 */
function entryParts(entryId: string, entryIds: readonly string[]): SentencePart[] {
  return entryIds.length > 1 ? [value(entryId)] : [];
}

function openParts(i18n: I18n, action: Extract<ActionView, { kind: "open" }>): SentencePart[][] {
  const head = [
    {
      kind: "observation" as const,
      text: action.direction === "long" ? i18n._(msg`Open long`) : i18n._(msg`Open short`),
    },
  ];
  const groups: SentencePart[][] = [head];
  if (action.entryType === "limit") {
    groups.push([word(i18n._(msg`Limit at`)), value(numberText(action.limitPrice))]);
  }
  if (action.entryType === "stop" || action.entryType === "stopLimit") {
    groups.push([word(i18n._(msg`Breakout at`)), value(numberText(action.triggerPrice))]);
  }
  if (action.entryType === "stopLimit") {
    groups.push([word(i18n._(msg`Limit at`)), value(numberText(action.limitPrice))]);
  }
  if (action.size !== null) groups.push(sizeParts(i18n, action.size));
  if (action.exit !== null) groups.push(...exitParts(i18n, action.exit));
  return groups;
}

function moveStopParts(
  i18n: I18n,
  action: Extract<ActionView, { kind: "moveStop" }>,
): SentencePart[] {
  const head = { kind: "observation" as const, text: i18n._(msg`Move stop`) };
  switch (action.to) {
    case "breakeven":
      return [head, word(i18n._(msg`to breakeven`))];
    case "profit":
      return [
        head,
        word(i18n._(msg`to`)),
        value(`${numberText(action.value)}%`),
        word(i18n._(msg`in profit`)),
      ];
    case "loss":
      return [
        head,
        word(i18n._(msg`to`)),
        value(`${numberText(action.value)}%`),
        word(i18n._(msg`in loss`)),
      ];
  }
}

/** 动作 → 句段；各项之间用「·」隔开。没选动作为空（壳另写「Choose an action」）。 */
export function actionParts(
  i18n: I18n,
  action: ActionView | null,
  entryIds: readonly string[],
): SentencePart[] {
  if (action === null) return [];
  const notify = "notify" in action && action.notify;
  const groups = actionGroups(i18n, action, entryIds);
  const all = notify ? [...groups, [word(i18n._(msg`Notify me`))]] : groups;
  return all.flatMap((group, index) => (index === 0 ? group : [word("·"), ...group]));
}

function actionGroups(
  i18n: I18n,
  action: ActionView,
  entryIds: readonly string[],
): SentencePart[][] {
  const head = (text: string) => ({ kind: "observation" as const, text });
  switch (action.kind) {
    case "open":
      return openParts(i18n, action);
    case "add": {
      const groups: SentencePart[][] = [
        [head(i18n._(msg`Add to position`)), ...entryParts(action.entryId, entryIds)],
        sizeParts(i18n, action.size),
      ];
      if (action.maxAdds !== null) {
        groups.push([
          word(i18n._(msg`up to`)),
          value(numberText(action.maxAdds)),
          word(i18n._(msg`times`)),
        ]);
      }
      return groups;
    }
    case "reduce":
      return [
        [
          head(i18n._(msg`Reduce position`)),
          ...entryParts(action.entryId, entryIds),
          word(i18n._(msg({ message: "by", context: "reduce" }))),
          value(`${numberText(action.percent)}%`),
        ],
      ];
    case "close":
      return [
        [
          head(i18n._(msg({ message: "Close position", context: "strategy-action" }))),
          ...entryParts(action.entryId, entryIds),
        ],
      ];
    case "skip":
      return [[head(i18n._(msg`Skip`))]];
    case "notify":
      return [[head(i18n._(msg`Notify only`))]];
    case "moveStop":
      return [moveStopParts(i18n, action)];
    case "moveTakeProfit":
      return [
        [
          head(i18n._(msg`Move take profit`)),
          word(i18n._(msg`to`)),
          value(`${numberText(action.value)}%`),
          word(i18n._(msg`from entry`)),
        ],
      ];
  }
}
