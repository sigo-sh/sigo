import type { CustomCodeCheck, CustomObservationInput } from "./customObservation";
import {
  isObservationBinding,
  ObservationRef,
  Operand,
  pinKey,
  PinnedCustomObservationSchema,
  type PinnedCustomObservation,
  type StructuredObservation,
} from "./definition";
import {
  LENGTH,
  POSITIVE,
  record,
  type Path,
  type ReportIssue,
  type ValidationScope,
} from "./validationScope";

// 结构化定义里观察点的检查：指标的来源与长度、自定义观察点（SIG-202）的库引用 / 输入绑定 / 钉住副本的代码，以及按依赖排出
// 求值顺序（顺带查循环）。

/**
 * 钉住副本的代码检查（服务端注入 `customObservation.ts` 的 `checkCustomObservationCode`）。两壳的草稿校验不注入：编辑器改不了
 * 自定义观察点的代码，检查要 `@babel/parser` 与脚本编译器，不该进壳的包（SIG-210）；保存时服务端照样全查。
 */
export type CustomCodeChecker = (
  code: string,
  inputs: readonly Pick<CustomObservationInput, "name">[],
) => CustomCodeCheck;

/** 定义里带进来的钉住副本，按 `pinKey` 索引（附带它在 `customObservations` 里的下标，报问题用）。 */
export type PinnedCopies = ReadonlyMap<
  string,
  { readonly value: PinnedCustomObservation; readonly index: number }
>;

type ObservationEntries = ReadonlyMap<
  string,
  { readonly value: StructuredObservation | undefined; readonly index: number }
>;

/** 读出定义里的钉住副本；同一修订钉了两份算重复。形状不对的行由 zod 报，这里跳过。 */
export function collectPinnedCopies(rows: readonly unknown[], report: ReportIssue): PinnedCopies {
  const copies = new Map<
    string,
    { readonly value: PinnedCustomObservation; readonly index: number }
  >();
  rows.forEach((row, index) => {
    const pinned = PinnedCustomObservationSchema.safeParse(row);
    if (!pinned.success) return;
    const key = pinKey(pinned.data.libraryId, pinned.data.revision);
    if (copies.has(key)) {
      report(
        "duplicate_id",
        ["customObservations", index],
        `Custom observation "${pinned.data.libraryId}" revision ${pinned.data.revision} is already pinned`,
      );
    } else {
      copies.set(key, { value: pinned.data, index });
    }
  });
  return copies;
}

/** `custom` 观察点用的钉住副本；没写修订号或副本里没有为 undefined。 */
export function pinnedCopyOf(
  copies: PinnedCopies,
  observation: StructuredObservation | undefined,
): { readonly value: PinnedCustomObservation; readonly index: number } | undefined {
  return observation?.kind === "custom" && observation.revision !== undefined
    ? copies.get(pinKey(observation.libraryId, observation.revision))
    : undefined;
}

function checkCustomObservation(
  scope: ValidationScope,
  copies: PinnedCopies,
  checkCode: CustomCodeChecker | undefined,
  checkedCode: Set<string>,
  row: Record<string, unknown>,
  path: Path,
): void {
  const libraryId = row["libraryId"];
  const revision = row["revision"];
  if (typeof libraryId !== "string") return;
  const pinned = typeof revision === "number" ? copies.get(pinKey(libraryId, revision)) : undefined;
  if (pinned === undefined) {
    scope.report(
      "unknown_custom_observation",
      [...path, "libraryId"],
      `Custom observation "${libraryId}"${typeof revision === "number" ? ` revision ${revision}` : ""} is not in your observation library`,
    );
  }
  const bindings = record(row["inputs"]);
  const declared = new Map(pinned?.value.inputs.map((input) => [input.name, input]));
  for (const [name, binding] of Object.entries(bindings)) {
    const bindingPath = [...path, "inputs", name];
    const input = declared.get(name);
    if (pinned !== undefined && input === undefined) {
      scope.report("unknown_input", bindingPath, `"${pinned.value.name}" has no input "${name}"`);
      continue;
    }
    const operand = Operand.safeParse(binding);
    if (operand.success && operand.data.kind === "observation") {
      scope.observationRef(operand.data, bindingPath, input?.kind);
      continue;
    }
    if (operand.success) scope.numeric(operand.data, bindingPath);
    if (input?.kind === "boolean") {
      scope.report(
        "invalid_observation_type",
        bindingPath,
        `Input "${name}" takes true or false; bind an observation that gives true or false`,
      );
    }
  }
  for (const input of pinned?.value.inputs ?? []) {
    if (!Object.hasOwn(bindings, input.name)) {
      scope.report(
        "missing_input",
        [...path, "inputs"],
        `Bind input "${input.name}" (${input.label})`,
      );
    }
  }
  if (pinned === undefined || checkCode === undefined) return;
  // 钉住副本的代码再过一遍静态校验（库里保存时已校验过；规则变严之后存的旧修订在这里现形）。每份副本只查一次。
  const key = pinKey(pinned.value.libraryId, pinned.value.revision);
  if (checkedCode.has(key)) return;
  checkedCode.add(key);
  const code = checkCode(pinned.value.code, pinned.value.inputs);
  if (code.ok) return;
  for (const issue of code.issues) {
    scope.report(
      "invalid_custom_code",
      ["customObservations", pinned.index, "code"],
      `line ${issue.line}, column ${issue.column}: ${issue.message}`,
    );
  }
}

/** 观察点逐行检查：指标的来源只收数值型、长度与倍数在范围内；自定义观察点见 `checkCustomObservation`。 */
export function checkObservationRows(
  scope: ValidationScope,
  copies: PinnedCopies,
  rows: readonly unknown[],
  checkCode?: CustomCodeChecker,
): void {
  const checkedCode = new Set<string>();
  rows.forEach((row, index) => {
    const value = record(row);
    const path = ["observations", index];
    if (value["kind"] === "custom")
      checkCustomObservation(scope, copies, checkCode, checkedCode, value, path);
    if (value["kind"] !== "indicator") return;
    const source = ObservationRef.safeParse(value["source"]);
    if (source.success) scope.observationRef(source.data, [...path, "source"], "number");
    scope.numeric(value["length"], [...path, "length"], LENGTH);
    if (value["indicator"] === "bb") scope.numeric(value["mult"], [...path, "mult"], POSITIVE);
    if (value["indicator"] === "macd") {
      for (const field of ["fastLength", "slowLength", "signalLength"] as const) {
        scope.numeric(value[field], [...path, field], LENGTH);
      }
    }
  });
}

/** 观察点依赖的其他观察点（指标的 `source`、自定义观察点绑定的输入），带报循环时用的路径。 */
function dependencies(
  observation: StructuredObservation,
  index: number,
): readonly { readonly id: string; readonly path: Path }[] {
  if ("source" in observation) {
    return [{ id: observation.source.id, path: ["observations", index, "source", "id"] }];
  }
  if (observation.kind !== "custom") return [];
  return Object.entries(observation.inputs ?? {}).flatMap(([name, binding]) =>
    isObservationBinding(binding)
      ? [{ id: binding.id, path: ["observations", index, "inputs", name, "id"] }]
      : [],
  );
}

/** 按依赖排出求值顺序：依赖先于引用者；同序时按列表顺序（与只有 `source` 一条链时的旧顺序一致）。成环报 `observation_cycle`。 */
export function observationOrder(
  observations: ObservationEntries,
  report: ReportIssue,
): StructuredObservation[] {
  const ordered: StructuredObservation[] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();

  function visit(id: string): void {
    const entry = observations.get(id);
    if (entry?.value === undefined || visited.has(id) || visiting.has(id)) return;
    visiting.add(id);
    for (const dependency of dependencies(entry.value, entry.index)) {
      if (visiting.has(dependency.id)) {
        report(
          "observation_cycle",
          dependency.path,
          `Observation "${dependency.id}" would create a circular dependency`,
        );
      } else {
        visit(dependency.id);
      }
    }
    visiting.delete(id);
    visited.add(id);
    ordered.push(entry.value);
  }
  for (const id of observations.keys()) visit(id);
  return ordered;
}
