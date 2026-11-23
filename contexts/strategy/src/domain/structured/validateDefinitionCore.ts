import type { z } from "zod";

import { CandleReadBudget } from "../signal/candleObservation";
import { MAX_SCRIPT_BYTES, utf8ByteLength } from "../value-objects/scriptLimits";
import { archivedCandleRead } from "./candleRead";
import type { CustomObservationOutput } from "./customObservationContent";
import {
  NumericValue,
  ObservationSchema,
  ParameterSchema,
  StructuredStrategyDefinitionSchema,
  type InvalidStructuredStrategy,
  type PinnedCustomObservation,
  type StructuredObservation,
  type StructuredObservationRef,
  type StructuredParameter,
  type StructuredStrategyDefinition,
  type StructuredStrategyIssue,
} from "./definition";
import {
  checkObservationRows,
  collectPinnedCopies,
  observationOrder,
  pinnedCopyOf,
  type CustomCodeChecker,
} from "./validateObservations";
import { checkRuleRows } from "./validateRules";
import {
  array,
  inRange,
  rangeMessage,
  record,
  type NumericRange,
  type Path,
  type ReportIssue,
  type ValidationScope,
} from "./validationScope";

// 结构化定义的校验主体：形状（zod）、参数，再交给观察点（`validateObservations.ts`）与规则（`validateRules.ts`）两块检查；
// 跨两块的状态（参数的有效区间、指标历史回看、跨币读数预算）在这里。钉住副本的代码检查由调用方注入：服务端入口
// `validateDefinition.ts` 接上 `checkCustomObservationCode`，两壳的规则编辑器（SIG-210 / SIG-212）不接，本文件的依赖链里不得出现
// `@babel/parser` 与脚本编译器（`clientImports.test.ts` 守）。

const MAX_DEPTH = 64;
// 指标历史每根都要序列化，给一年 15m 回测留足 5 s CPU 预算。
const MAX_INDICATOR_HISTORY = 200;

function withinDepthAndNodeLimit(value: unknown): boolean {
  let visited = 0;
  function visit(node: unknown, depth: number): boolean {
    if (++visited > MAX_SCRIPT_BYTES || depth > MAX_DEPTH) return false;
    return (
      node === null ||
      typeof node !== "object" ||
      Object.values(node).every((child) => visit(child, depth + 1))
    );
  }
  return visit(value, 0);
}

function identified<T extends { id: string }>(
  rows: readonly unknown[],
  schema: z.ZodType<T>,
  path: Path,
  report: ReportIssue,
): Map<string, { readonly value: T | undefined; readonly index: number }> {
  const entries = new Map<string, { value: T | undefined; index: number }>();
  rows.forEach((row, index) => {
    const id = record(row)["id"];
    if (typeof id !== "string") return;
    if (entries.has(id)) {
      report("duplicate_id", [...path, index, "id"], `ID "${id}" is already used in this list`);
    } else {
      const parsed = schema.safeParse(row);
      entries.set(id, { value: parsed.data, index });
    }
  });
  return entries;
}

function reportShapeIssues(issues: readonly z.core.$ZodIssue[], report: ReportIssue): void {
  for (const issue of issues) {
    const path = issue.path.map((part) => (typeof part === "number" ? part : String(part)));
    if (issue.code === "unrecognized_keys") {
      for (const key of issue.keys) {
        report("unknown_field", [...path, key], `Unknown field "${key}"`);
      }
    } else {
      report(issue.code, path, issue.message);
    }
  }
}

function checkParameter(param: StructuredParameter, path: Path, report: ReportIssue): void {
  if (Object.hasOwn(Object.prototype, param.title)) {
    report("reserved_title", [...path, "title"], `Parameter title "${param.title}" is reserved`);
  }
  if (param.kind === "int" && !Number.isInteger(param.defval)) {
    report("invalid_default", [...path, "defval"], "An int parameter needs an integer default");
  }
  if (
    (param.minval !== undefined && param.defval < param.minval) ||
    (param.maxval !== undefined && param.defval > param.maxval)
  ) {
    report("invalid_default", [...path, "defval"], "The default must be between minval and maxval");
  }
}

export type StructuredValidation =
  | {
      readonly ok: true;
      readonly definition: StructuredStrategyDefinition;
      readonly observations: readonly StructuredObservation[];
      readonly parameterRanges: ReadonlyMap<string, NumericRange>;
      readonly histories: ReadonlyMap<string, number>;
      /** 每个 `custom` 观察点（按观察点 ID）用的钉住副本。 */
      readonly customCopies: ReadonlyMap<string, PinnedCustomObservation>;
    }
  | InvalidStructuredStrategy;

/**
 * 先记录形状问题，再独立检查仍可定位的引用和范围，让模型能一次修完同一份定义。`checkCustomCode` 缺省时不查钉住副本的代码
 *（两壳草稿校验用）；服务端一律经 `validateStructuredStrategy`。
 */
export function validateStructuredStrategyCore(
  input: unknown,
  checkCustomCode?: CustomCodeChecker,
): StructuredValidation {
  const issues: StructuredStrategyIssue[] = [];
  const invalid = (): InvalidStructuredStrategy => ({
    ok: false,
    error: "invalid_definition",
    issues,
  });
  if (!withinDepthAndNodeLimit(input)) {
    issues.push({
      code: "definition_too_large",
      path: [],
      message: "Definition is too large or nested too deeply",
    });
    return invalid();
  }

  const root = record(input);
  const rules = record(root["rules"]);
  const entryExit = rules["entryExit"];
  const rawRules = array(entryExit);
  const report: ReportIssue = (code, path, message) => {
    const ruleId =
      path[0] === "rules" && typeof path[2] === "number"
        ? record(array(rules[String(path[1])])[path[2]])["id"]
        : undefined;
    issues.push({ code, path, message, ...(typeof ruleId === "string" ? { ruleId } : {}) });
  };
  const parsed = StructuredStrategyDefinitionSchema.safeParse(input);
  if (!parsed.success) reportShapeIssues(parsed.error.issues, report);
  // 钉住的副本由平台从库里抄进来，体积由编译出的脚本上限兜住，不计入定义本身的上限。
  const { customObservations: _pinned, ...authored } = parsed.data ?? {};
  if (parsed.success && utf8ByteLength(JSON.stringify(authored)) > MAX_SCRIPT_BYTES) {
    report("definition_too_large", [], `Definition must fit in ${MAX_SCRIPT_BYTES} UTF-8 bytes`);
    return invalid();
  }
  if (Array.isArray(entryExit) && rawRules.every((rule) => record(rule)["enabled"] === false)) {
    report("no_enabled_rules", ["rules", "entryExit"], "Enable at least one entry or exit rule");
  }

  const parameterRows = array(root["parameters"]);
  const parameters = identified(parameterRows, ParameterSchema, ["parameters"], report);
  const observationRows = array(root["observations"]);
  const observations = identified(observationRows, ObservationSchema, ["observations"], report);
  const parameterRanges = new Map<string, NumericRange>();
  const histories = new Map<string, number>();
  const candleReads = new CandleReadBudget();
  const titles = new Set<string>();

  const pinnedCopies = collectPinnedCopies(array(root["customObservations"]), report);
  /** 观察点给出数值还是真 / 假；引用的副本找不到时不知道（不再叠加类型错误）。 */
  const outputOf = (observation: StructuredObservation | undefined) =>
    observation === undefined
      ? undefined
      : observation.kind === "custom"
        ? pinnedCopyOf(pinnedCopies, observation)?.value.output
        : "number";
  for (const { value, index } of parameters.values()) {
    if (value === undefined) continue;
    const path = ["parameters", index];
    if (titles.has(value.title)) {
      report(
        "duplicate_title",
        [...path, "title"],
        `Parameter title "${value.title}" is already used`,
      );
    }
    titles.add(value.title);
    checkParameter(value, path, report);
    parameterRanges.set(value.id, {
      minimum: value.minval ?? -Infinity,
      maximum: value.maxval ?? Infinity,
    });
  }

  function observationRef(
    ref: StructuredObservationRef,
    path: Path,
    expected?: CustomObservationOutput,
    used = true,
  ): void {
    const entry = observations.get(ref.id);
    if (entry === undefined) {
      report("unknown_observation", [...path, "id"], `Unknown observation "${ref.id}"`);
    }
    const observation = entry?.value;
    if (observation === undefined) return;
    const barsAgo = ref.barsAgo ?? 0;
    const read = archivedCandleRead(observation, barsAgo);
    if (read !== undefined && used) {
      const error = candleReads.add(read);
      if (error !== null) report("candle_read_limit", path, error);
    }
    if (read === undefined && observation.kind !== "price" && barsAgo > 0) {
      histories.set(ref.id, Math.max(histories.get(ref.id) ?? 0, barsAgo));
    }
    const output = outputOf(observation);
    if (expected === undefined || output === undefined || output === expected) return;
    report(
      "invalid_observation_type",
      [...path, "id"],
      output === "boolean"
        ? `Observation "${ref.id}" gives true or false; use a true condition, or bind it to a true-or-false input`
        : `Observation "${ref.id}" gives a number; compare it, or bind it to a number input`,
    );
  }

  function numeric(
    input: unknown,
    path: Path,
    literalRange?: NumericRange,
    parameterRange = literalRange,
  ): void {
    const result = NumericValue.safeParse(input);
    if (!result.success) return;
    const value = result.data;
    if (typeof value === "number") {
      if (literalRange !== undefined && !inRange(value, literalRange))
        report("invalid_value", path, rangeMessage(literalRange));
      return;
    }
    const entry = parameters.get(value.id);
    if (entry === undefined) {
      report("unknown_parameter", [...path, "id"], `Unknown parameter "${value.id}"`);
      return;
    }
    const parameter = entry.value;
    const previous = parameterRanges.get(value.id);
    if (parameterRange === undefined || parameter === undefined || previous === undefined) return;
    if (parameterRange.integer === true && parameter.kind !== "int") {
      report("invalid_parameter", path, `Parameter "${parameter.title}" must have kind int here`);
    }
    if (!inRange(parameter.defval, parameterRange)) {
      report(
        "invalid_parameter",
        path,
        `Parameter "${parameter.title}" has an out-of-range default. ${rangeMessage(parameterRange)}`,
      );
    }
    parameterRanges.set(value.id, {
      minimum: Math.max(previous.minimum, parameterRange.minimum),
      maximum: Math.min(previous.maximum, parameterRange.maximum),
    });
  }

  const scope: ValidationScope = { report, observationRef, numeric };
  checkObservationRows(scope, pinnedCopies, observationRows, checkCustomCode);
  checkRuleRows(scope, rules);

  const ordered = observationOrder(observations, report);
  const historyCount = [...histories.values()].reduce((sum, bars) => sum + bars, 0);
  if (historyCount > MAX_INDICATOR_HISTORY) {
    report(
      "indicator_lookback_limit",
      ["observations"],
      `Indicator history may use at most ${MAX_INDICATOR_HISTORY} values in total; got ${historyCount}`,
    );
  }
  if (!parsed.success || issues.length > 0) return invalid();
  const customCopies = new Map(
    ordered.flatMap((observation) => {
      const copy = pinnedCopyOf(pinnedCopies, observation)?.value;
      return copy === undefined ? [] : [[observation.id, copy] as const];
    }),
  );
  return {
    ok: true,
    definition: parsed.data,
    observations: ordered,
    parameterRanges,
    histories,
    customCopies,
  };
}
