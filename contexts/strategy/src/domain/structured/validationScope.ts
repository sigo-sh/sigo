import { MAX_RISK_PERCENT } from "../signal/dsl";
import { MAX_BARS_BACK } from "../signal/runtime";
import type { CustomObservationOutput } from "./customObservation";
import type { StructuredObservationRef, StructuredStrategyIssue } from "./definition";

// 结构化定义校验的公共部分：观察点、规则两块各自的检查（`validateObservations.ts` / `validateRules.ts`）共用的问题记录、
// 取值范围与两个带状态的检查入口（引用观察点、给数值）。状态（参数区间、历史回看、跨币读数）归 `validateDefinition.ts`。

export type Path = StructuredStrategyIssue["path"];
export type ReportIssue = (code: string, path: Path, message: string) => void;

export interface NumericRange {
  readonly minimum: number;
  readonly maximum: number;
  readonly integer?: boolean;
}

const MAX_SUBTRACTIVE_PERCENT = 99.99999999999999;

export const LENGTH = { minimum: 1, maximum: MAX_BARS_BACK, integer: true };
export const POSITIVE = { minimum: Number.MIN_VALUE, maximum: Infinity };
export const RISK_PERCENT = { ...POSITIVE, maximum: MAX_RISK_PERCENT };
export const SUBTRACTIVE_PERCENT = { ...POSITIVE, maximum: MAX_SUBTRACTIVE_PERCENT };
export const PERCENT_PARAMETER = { minimum: 0.01, maximum: Infinity };
export const SUBTRACTIVE_PERCENT_PARAMETER = { ...PERCENT_PARAMETER, maximum: 99.99 };
// 减仓百分比（SIG-205）：(0, 100]，100 = 整仓
export const REDUCE_PERCENT = { ...POSITIVE, maximum: 100 };
export const REDUCE_PERCENT_PARAMETER = { ...PERCENT_PARAMETER, maximum: 100 };
// 每笔仓位最多加几次仓（SIG-205）
export const MAX_ADDS = { minimum: 1, maximum: 100, integer: true };

export function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function array(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

export function inRange(value: number, range: NumericRange): boolean {
  return (
    value >= range.minimum &&
    value <= range.maximum &&
    (range.integer !== true || Number.isInteger(value))
  );
}

export function rangeMessage(range: NumericRange): string {
  if (range.integer === true) return `Use an integer between ${range.minimum} and ${range.maximum}`;
  if (range === SUBTRACTIVE_PERCENT) return "Use a percentage greater than 0 and less than 100";
  if (range === REDUCE_PERCENT) return "Use a percentage greater than 0 and at most 100";
  if (range === SUBTRACTIVE_PERCENT_PARAMETER || range === REDUCE_PERCENT_PARAMETER)
    return `Use a percentage between ${range.minimum} and ${range.maximum}`;
  if (range === PERCENT_PARAMETER) return `Use a percentage of at least ${range.minimum}`;
  return "Use a positive number";
}

/** 观察点、规则两块检查共用的入口：记问题、引用观察点（可要求数值 / 真假，`used` = 出现在启用的规则里）、给数值。 */
export interface ValidationScope {
  readonly report: ReportIssue;
  observationRef(
    ref: StructuredObservationRef,
    path: Path,
    expected?: CustomObservationOutput,
    used?: boolean,
  ): void;
  numeric(
    input: unknown,
    path: Path,
    literalRange?: NumericRange,
    parameterRange?: NumericRange,
  ): void;
}
