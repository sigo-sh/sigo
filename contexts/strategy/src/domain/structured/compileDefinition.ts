import type { CandleRead } from "../signal/candleObservation";
import { MAX_SCRIPT_BYTES, utf8ByteLength } from "../value-objects/scriptLimits";
import { archivedCandleRead } from "./candleRead";
import { customObservationCall, customObservationFunction } from "./customObservationSource";
import {
  isObservationBinding,
  type InvalidStructuredStrategy,
  type StructuredAction,
  type StructuredCondition,
  type StructuredLevel,
  type StructuredNumericValue,
  type StructuredObservation,
  type StructuredObservationRef,
  type StructuredStrategyDefinition,
} from "./definition";
import {
  enabledExitManagementRules,
  exitManagementLines,
  GAIN_SINCE_ENTRY_EXPRESSION,
  openOnlyWithoutOwnPosition,
} from "./exitManagement";
import { validateStructuredStrategy } from "./validateDefinition";

const COMPARISONS = { lt: "<", lte: "<=", eq: "===", neq: "!==", gte: ">=", gt: ">" } as const;
const BB_OUTPUTS = { middle: 0, upper: 1, lower: 2 } as const;
const MACD_OUTPUTS = { macd: 0, signal: 1, histogram: 2 } as const;

const POSITION_FIELDS = {
  hasPosition: "has_position",
  direction: "position_direction",
  barsSinceOpen: "bars_since_open",
  barsSinceClose: "bars_since_close",
} as const;

function candleExpression(read: CandleRead): string {
  return `candle(${read.map((part) => JSON.stringify(part)).join(", ")})`;
}

function indicatorExpression(
  observation: Extract<StructuredObservation, { kind: "indicator" }>,
  ref: (value: StructuredObservationRef) => string,
  numeric: (value: StructuredNumericValue) => string,
): string {
  switch (observation.indicator) {
    case "tr":
      return `ta.tr(${String(observation.handleNa ?? false)})`;
    case "atr":
      return `ta.atr(${numeric(observation.length)})`;
    case "bb":
      return `ta.bb(${ref(observation.source)}, ${numeric(observation.length)}, ${numeric(observation.mult)})[${BB_OUTPUTS[observation.output]}]`;
    case "macd":
      return `ta.macd(${ref(observation.source)}, ${numeric(observation.fastLength)}, ${numeric(observation.slowLength)}, ${numeric(observation.signalLength)})[${MACD_OUTPUTS[observation.output]}]`;
    case "stdev":
      return `ta.stdev(${ref(observation.source)}, ${numeric(observation.length)}, ${String(observation.biased ?? true)})`;
    default:
      return `ta.${observation.indicator}(${ref(observation.source)}, ${numeric(observation.length)})`;
  }
}

function options(values: Readonly<Record<string, string | undefined>>): string {
  return `{ ${Object.entries(values)
    .flatMap(([key, value]) => (value === undefined ? [] : [`${key}: ${value}`]))
    .join(", ")} }`;
}

function actionLines(
  action: StructuredAction,
  numeric: (value: StructuredNumericValue) => string,
): string[] {
  if (action.kind === "skip" || action.kind === "notify") return [];
  const entryId = JSON.stringify(action.entryId);
  const reason = JSON.stringify(action.reason);
  if (action.kind === "close") return [`strategy.close(${entryId}, ${options({ reason })});`];
  if (action.kind === "reduce") {
    const qtyPercent = numeric(action.percent);
    return [`strategy.close(${entryId}, ${options({ qty_percent: qtyPercent, reason })});`];
  }
  if (action.kind === "add") {
    const addOptions = options({
      qty: numeric(action.size.value),
      qty_type: JSON.stringify(action.size.kind),
      reason,
    });
    return [`strategy.add(${entryId}, ${addOptions});`];
  }

  const long = action.direction === "long";
  const signalPrice = "close.at(0)";
  function price(
    level: StructuredLevel | undefined,
    base: string,
    up: boolean,
  ): string | undefined {
    if (level === undefined) return undefined;
    const value = numeric(level.value);
    return level.kind === "price" ? value : `${base} * (1 ${up ? "+" : "-"} ${value} / 100)`;
  }
  const limit = price(action.limitPrice, signalPrice, !long);
  const stop = price(action.triggerPrice, signalPrice, long);
  const entryOptions = options({
    qty: action.size === undefined ? undefined : numeric(action.size.value),
    qty_type: JSON.stringify(action.size?.kind),
    limit,
    stop,
    reason,
  });
  const entry = `strategy.entry(${entryId}, "${action.direction}", ${entryOptions});`;

  const exit = action.exit;
  if (exit === undefined) return [entry];
  const sameDirection = `strategy.position_size ${long ? ">" : "<"} 0`;
  const exitDistance = exit.trailingStop?.distance;
  const stopBase =
    exit.stopLoss?.kind === "percent" && exit.stopLoss.reference === "signalClose"
      ? signalPrice
      : "exitBase";
  const exitOptions = options({
    stop: price(exit.stopLoss, stopBase, !long),
    limit: price(exit.takeProfit, "exitBase", long),
    take_profit_tiers:
      exit.takeProfitTiers === undefined
        ? undefined
        : `[${exit.takeProfitTiers
            .map((tier) =>
              options({
                limit: price(tier.level, "exitBase", long),
                qty_percent: String(tier.qtyPercent),
              }),
            )
            .join(", ")}]`,
    trail_offset:
      exitDistance?.kind === "percent"
        ? `exitBase * (${numeric(exitDistance.value)} / 100)`
        : exitDistance === undefined
          ? undefined
          : numeric(exitDistance.value),
    trail_price: price(exit.trailingStop?.activationPrice, "exitBase", long),
    reason: JSON.stringify(exit.reason),
  });
  const exitLines = [
    `const exitBase = ${sameDirection} ? strategy.position_avg_price : ${limit ?? stop ?? signalPrice};`,
    `strategy.exit(${JSON.stringify(exit.id)}, ${entryId}, ${exitOptions});`,
  ];
  return [entry, ...exitLines];
}

/** 加仓动作缺省的每笔仓位加仓次数上限（SIG-205，2026-11-20 大佬定）。 */
const DEFAULT_MAX_ADDS = 3;

/**
 * 规则在条件之外还要满足的仓位前提（SIG-205）；不满足时这条规则不算成立，下面的规则照常判断：
 * - 加仓 / 减仓：它指向的仓位还开着（空仓时不把排在下面的开仓压住）；加仓另要这笔仓位加仓次数没到上限。
 * - 组里有加仓动作时的开仓：自己开出的同方向仓位还在就不算成立，免得压住排在下面的加仓规则。没有加仓动作的组照旧只看条件
 *   （V1 与 SIG-199 的语义不变）。
 */
function positionGuard(
  action: StructuredAction,
  groupAdds: boolean,
  numeric: (value: StructuredNumericValue) => string,
): string {
  const entryId = "entryId" in action ? JSON.stringify(action.entryId) : null;
  if (action.kind === "reduce") return ` && strategy.position_entry_id === ${entryId}`;
  if (action.kind === "add") {
    const maxAdds = numeric(action.maxAdds ?? DEFAULT_MAX_ADDS);
    return ` && strategy.position_entry_id === ${entryId} && strategy.position_adds < ${maxAdds}`;
  }
  if (action.kind !== "open" || !groupAdds) return "";
  const sameDirection = `strategy.position_size ${action.direction === "long" ? ">" : "<"} 0`;
  return ` && !(strategy.position_entry_id === ${entryId} && ${sameDirection})`;
}

type GeneratedDefinition =
  | {
      readonly ok: true;
      readonly definition: StructuredStrategyDefinition;
      readonly source: string;
    }
  | InvalidStructuredStrategy;

/** 结构化规则只生成 DSL；运行与纯代码版本共用同一套静态校验、转译和沙箱。 */
export function compileStructuredStrategy(input: unknown): GeneratedDefinition {
  const validated = validateStructuredStrategy(input);
  if (!validated.ok) return validated;

  const { definition, observations, histories, parameterRanges, customCopies } = validated;
  const lines: string[] = [];
  const parameters = new Map(definition.parameters.map(({ id }, index) => [id, `p${index}`]));
  const observationVars = new Map(observations.map(({ id }, index) => [id, `o${index}`]));
  const byId = new Map(observations.map((observation) => [observation.id, observation]));
  const historyVars = new Map([...histories.keys()].map((id, index) => [id, `h${index}`]));
  // 真 / 假型的自定义观察点：历史缺值按未知（null）补，数值型按 NaN 补。
  const booleanObservations = new Set(
    [...customCopies].flatMap(([id, copy]) => (copy.output === "boolean" ? [id] : [])),
  );

  // 用户提供的 ID 只作索引。生成源码中的变量名、方法名和操作符由编译器选择。
  const numeric = (value: StructuredNumericValue) =>
    typeof value === "number" ? String(value) : parameters.get(value.id)!;
  const ref = ({ id, barsAgo = 0 }: StructuredObservationRef) => {
    const observation = byId.get(id)!;
    const read = archivedCandleRead(observation, barsAgo);
    if (read !== undefined) return candleExpression(read);
    if (barsAgo === 0) return observationVars.get(id)!;
    const missing = booleanObservations.has(id) ? "null" : "NaN";
    return observation.kind === "price"
      ? `${observation.field}.at(${barsAgo})`
      : `(${historyVars.get(id)!}[${barsAgo - 1}] ?? ${missing})`;
  };

  for (const param of definition.parameters) {
    const range = parameterRanges.get(param.id)!;
    const bounds = options({
      minval: Number.isFinite(range.minimum) ? String(range.minimum) : undefined,
      maxval: Number.isFinite(range.maximum) ? String(range.maximum) : undefined,
    });
    lines.push(
      `const ${parameters.get(param.id)!} = input.${param.kind}(${JSON.stringify(param.title)}, ${param.defval}, ${bounds});`,
    );
  }

  // 自定义观察点（SIG-202）：每处引用一个函数，钉住的代码原样作函数体；`memory` 按引用各自存在策略 `state` 里，跨 K 线保留。
  for (const [index, observation] of observations.entries()) {
    const copy = customCopies.get(observation.id);
    if (copy !== undefined)
      lines.push(...customObservationFunction(`f${index}`, observation.id, copy));
  }
  if (customCopies.size > 0) {
    lines.push("const cm = state.customMemory ?? (state.customMemory = {});");
  }

  for (const [index, name] of [...historyVars.values()].entries()) {
    lines.push(`const ${name} = state.observationHistory?.[${index}] ?? [];`);
  }
  for (const [index, observation] of observations.entries()) {
    if (archivedCandleRead(observation, 0) !== undefined) continue;
    const variable = observationVars.get(observation.id)!;
    if (observation.kind === "custom") {
      const copy = customCopies.get(observation.id);
      if (copy === undefined)
        throw new Error(`custom observation ${observation.id} was not pinned`);
      // 校验保证每个声明的输入都绑了值
      const bindings = copy.inputs.map(({ name }) => {
        const binding = observation.inputs?.[name] ?? NaN;
        return `${name}: ${isObservationBinding(binding) ? ref(binding) : numeric(binding)}`;
      });
      const result = `r${index}`;
      const memory = `cm.${variable} ?? (cm.${variable} = {})`;
      lines.push(
        `const ${result} = ${customObservationCall(variable, `f${index}`, bindings, memory)};`,
        copy.output === "boolean"
          ? `const ${variable} = typeof ${result} === "boolean" ? ${result} : null;`
          : `const ${variable} = typeof ${result} === "number" && Number.isFinite(${result}) ? ${result} : NaN;`,
      );
      continue;
    }
    let expression: string;
    switch (observation.kind) {
      case "price":
        expression = `${observation.field}.at(0)`;
        break;
      case "indicator":
        expression = indicatorExpression(observation, ref, numeric);
        break;
      case "position":
        expression = `strategy.${POSITION_FIELDS[observation.field]}`;
        break;
      case "candle":
        expression = candleExpression([observation.field, null, null, 0]);
        break;
      case "gainSinceEntry":
        expression = GAIN_SINCE_ENTRY_EXPRESSION;
        break;
      case "funding":
      case "market":
        continue;
    }
    lines.push(`const ${variable} = ${expression};`);
  }
  if (histories.size > 0) {
    const snapshots = [...histories].map(
      ([id, length]) =>
        `[${observationVars.get(id)!}, ...${historyVars.get(id)!}].slice(0, ${length})`,
    );
    lines.push(`state.observationHistory = [${snapshots.join(", ")}];`);
  }

  let nextCondition = 0;
  function condition(node: StructuredCondition): string {
    const name = `c${nextCondition++}`;
    if (node.kind === "not") {
      const child = condition(node.condition);
      lines.push(`const ${name} = ${child} === null ? null : !${child};`);
      return name;
    }
    if ("conditions" in node) {
      const children = node.conditions.map(condition);
      const definitive = String(node.kind === "or");
      const known = children.map((child) => `${child} === ${definitive}`).join(" || ");
      const unknown = children.map((child) => `${child} === null`).join(" || ");
      lines.push(
        `const ${name} = ${known} ? ${definitive} : ${unknown} ? null : ${String(node.kind === "and")};`,
      );
      return name;
    }
    if (node.kind === "true") {
      const value = ref(node.observation);
      lines.push(`const ${name} = typeof ${value} === "boolean" ? ${value} : null;`);
      return name;
    }
    const left = ref(node.left);
    const right = node.right.kind === "observation" ? ref(node.right) : numeric(node.right);
    const ready = `Number.isFinite(${left}) && Number.isFinite(${right})`;
    if (node.kind === "compare") {
      lines.push(`const ${name} = ${ready} ? ${left} ${COMPARISONS[node.op]} ${right} : null;`);
    } else {
      const method = node.direction === "above" ? "crossover" : "crossunder";
      lines.push(
        `const ${name}Ready = ${ready};`,
        `const ${name}Crossed = ta.${method}(${left}, ${right});`,
        `const ${name} = ${name}Ready && state.${name}Ready === true ? ${name}Crossed : null;`,
        `state.${name}Ready = ${name}Ready;`,
      );
    }
    return name;
  }

  const enabledRules = definition.rules.entryExit.filter(({ enabled }) => enabled !== false);
  const conditions = enabledRules.map((rule) => condition(rule.condition));
  const managementRules = enabledExitManagementRules(definition);
  const managementConditions = managementRules.map((rule) => condition(rule.condition));
  const groupAdds = enabledRules.some((rule) => rule.action.kind === "add");
  enabledRules.forEach((rule, index) => {
    const guard = positionGuard(rule.action, groupAdds, numeric);
    lines.push(`${index === 0 ? "if" : "else if"} (${conditions[index]!} === true${guard}) {`);
    if (rule.action.kind === "notify" || rule.action.notify === true)
      lines.push(`  strategy.notify(${JSON.stringify(rule.id)});`);
    const action = actionLines(rule.action, numeric);
    const exit = rule.action.kind === "open" ? rule.action.exit : undefined;
    const stop = exit?.stopLoss;
    // signalClose 显式要求每次更新止损；同仓已经定量的档位仍沿用首次计划。
    const fixedExit =
      exit?.takeProfitTiers !== undefined &&
      !(stop?.kind === "percent" && stop.reference === "signalClose");
    const guarded =
      // 组里有加仓时开仓的守卫已在条件里（`positionGuard`）
      !groupAdds && (managementRules.length > 0 || fixedExit)
        ? openOnlyWithoutOwnPosition(rule.action, action)
        : action;
    lines.push(...guarded.map((line) => `  ${line}`));
    lines.push("}");
  });
  // 离场单管理组另起一条 if 链（两组各取第一条、互不影响），排在进出场之后：同一根刚重挂的离场单也会被调整。
  managementRules.forEach((rule, index) => {
    lines.push(`${index === 0 ? "if" : "else if"} (${managementConditions[index]!} === true) {`);
    lines.push(...exitManagementLines(rule.action, numeric).map((line) => `  ${line}`));
    lines.push("}");
  });

  const source = lines.join("\n");
  if (utf8ByteLength(source) > MAX_SCRIPT_BYTES) {
    return {
      ok: false,
      error: "invalid_definition",
      issues: [
        {
          code: "script_too_large",
          path: [],
          message: `The generated script exceeds ${MAX_SCRIPT_BYTES} bytes. Reduce the number of observations or rules.`,
        },
      ],
    };
  }
  return { ok: true, definition, source };
}
