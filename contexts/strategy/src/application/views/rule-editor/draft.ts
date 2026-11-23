/**
 * 规则编辑器的草稿（SIG-210 / SIG-212，两壳共用）：结构化定义的镜像，只把数值字面量换成用户输入的文本（金额 / 价格 / 数量 /
 * 百分比都走字符串，保存前按 safeBN 解析、挡 NaN）。参数引用、条件树（含 `not` 包裹）、reason / exit.id / label 等原样保留，
 * 所以草稿的路径就是定义的路径：校验与服务端 422 的 `issue.path` 直接映射回草稿（`issues.ts`）。
 */
import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel/server";

import {
  pinKey,
  type PinnedCustomObservation,
  type StructuredAction,
  type StructuredCondition,
  type StructuredExitManagementAction,
  type StructuredObservation,
  type StructuredParameter,
  type StructuredStrategyDefinition,
} from "../../../domain/structured/definition";

/** 定义里的数值换成文本，其余原样。 */
export type Textual<T> = T extends number
  ? string
  : T extends boolean | string | null | undefined
    ? T
    : T extends readonly (infer Item)[]
      ? readonly Textual<Item>[]
      : { readonly [Key in keyof T]: Textual<T[Key]> };

export type DraftParameter = Textual<StructuredParameter>;
export type DraftObservation = Textual<StructuredObservation>;
export type DraftCondition = Textual<StructuredCondition>;
export type DraftAction = Textual<StructuredAction>;
export type DraftExitManagementAction = Textual<StructuredExitManagementAction>;

export type RuleGroup = "entryExit" | "exitManagement";

/** 按字段读写草稿片段时的通用形状（动作、观察点、离场单按种类分支很多，编辑处按键名操作）。 */
export type Fields = Record<string, unknown>;

/** 草稿里的一条规则：新加的规则还没选动作时 `action` 为 null（保存前由 `missing_action` 报出）。 */
export interface DraftRule<Action> {
  readonly id: string;
  readonly name?: string;
  readonly enabled?: boolean;
  readonly condition: DraftCondition;
  readonly action: Action | null;
}

export type DraftEntryExitRule = DraftRule<DraftAction>;
export type DraftExitManagementRule = DraftRule<DraftExitManagementAction>;
export type DraftAnyRule = DraftEntryExitRule | DraftExitManagementRule;

export interface RuleDraft {
  readonly parameters: readonly DraftParameter[];
  readonly observations: readonly DraftObservation[];
  /** 版本里钉住的自定义观察点副本：编辑器只读（改代码只能经 AI，spec §14.8），保存时服务端按库重建。 */
  readonly customObservations?: readonly PinnedCustomObservation[];
  readonly rules: {
    readonly entryExit: readonly DraftEntryExitRule[];
    readonly exitManagement?: readonly DraftExitManagementRule[];
  };
}

/** 定义里取数值的字段名（数值字面量或参数引用都在这些键上）；自定义观察点的 `inputs` 另按值判断。 */
const NUMERIC_KEYS = new Set([
  "defval",
  "minval",
  "maxval",
  "value",
  "length",
  "mult",
  "fastLength",
  "slowLength",
  "signalLength",
  "barsAgo",
  "qtyPercent",
  "maxAdds",
  "percent",
  "revision",
]);

// 允许 `1.`、`.5`、`-0.5`；不收科学计数法与千分位，免得输入框里出现看不懂的写法。
const NUMBER_TEXT = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

/** 定义里的数值 → 输入框文本：按十进制展开（`1e-7` → `"0.0000001"`）。 */
export function numberText(value: number): string {
  return new BigNumber(value).toFixed();
}

/** 输入框文本 → BigNumber（要参与计算的数值走它，不经 number）；空串、非数字（会变 NaN 的输入）为 null。 */
export function parseNumberTextBN(text: string): BigNumber | null {
  const trimmed = text.trim();
  return NUMBER_TEXT.test(trimmed) ? safeBN(trimmed) : null;
}

/** 输入框文本 → 定义里的数值（定义按 JSON number 存）；空串、非数字、超出 number 范围（会变 Infinity）为 null。 */
export function parseNumberText(text: string): number | null {
  const value = parseNumberTextBN(text)?.toNumber() ?? null;
  return value !== null && Number.isFinite(value) ? value : null;
}

export function isNumericKey(key: string | number | undefined): boolean {
  return typeof key === "string" && NUMERIC_KEYS.has(key);
}

function mapDeep(
  value: unknown,
  leaf: (value: unknown, key?: string) => unknown,
  key?: string,
): unknown {
  if (Array.isArray(value)) return value.map((item): unknown => mapDeep(item, leaf));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([name, child]) => [
        name,
        // 自定义观察点的 `inputs` 是「输入名 → 绑定」，绑定可以是数值：按数值位置处理。
        key === "inputs" && !Array.isArray(value)
          ? leaf(mapDeep(child, leaf), "value")
          : mapDeep(child, leaf, name),
      ]),
    );
  }
  return leaf(value, key);
}

/** 版本里的定义 → 草稿。 */
export function draftOf(definition: StructuredStrategyDefinition): RuleDraft {
  const { schemaVersion: _schemaVersion, customObservations, ...authored } = definition;
  const textual = mapDeep(authored, (value) =>
    typeof value === "number" ? numberText(value) : value,
  ) as Omit<RuleDraft, "customObservations">;
  return customObservations === undefined ? textual : { ...textual, customObservations };
}

/**
 * 草稿 → 交给校验 / 保存的定义。解析不了的数值文本原样留成字符串，由形状校验在同一路径报出（草稿检查另报
 * `invalid_number`）；还没选动作的规则不带 `action`。
 */
export function definitionInputOf(draft: RuleDraft): unknown {
  const { customObservations, ...authored } = draft;
  const pinned = pinnedCopiesOf(draft);
  const withoutEmptyActions = {
    ...authored,
    rules: Object.fromEntries(
      Object.entries(authored.rules).map(([group, rules]) => [
        group,
        (rules as readonly DraftAnyRule[]).map(({ action, ...rule }) =>
          action === null ? rule : { ...rule, action },
        ),
      ]),
    ),
  };
  const numeric = mapDeep(withoutEmptyActions, (value, key) =>
    typeof value === "string" && isNumericKey(key) ? (parseNumberText(value) ?? value) : value,
  ) as Record<string, unknown>;
  return {
    schemaVersion: 1,
    ...numeric,
    ...(customObservations === undefined || pinned.length === 0
      ? {}
      : { customObservations: pinned }),
  };
}

/**
 * 交给校验 / 保存的钉住副本，口径同服务端（`pinCustomObservations`）：只留被 `custom` 观察点按库 ID + 修订号引用的，按观察点
 * 顺序、同一修订一份。删掉条件后没人用的副本不再带上，问题里 `customObservations` 的下标也按这份算（`issues.ts`）。
 */
export function pinnedCopiesOf(draft: RuleDraft): readonly PinnedCustomObservation[] {
  const copies = draft.customObservations ?? [];
  const pinned = new Map<string, PinnedCustomObservation>();
  for (const observation of draft.observations) {
    if (observation.kind !== "custom" || observation.revision === undefined) continue;
    const revision = parseNumberText(observation.revision);
    const copy = copies.find(
      (candidate) =>
        candidate.libraryId === observation.libraryId && candidate.revision === revision,
    );
    if (copy === undefined) continue;
    const key = pinKey(copy.libraryId, copy.revision);
    if (!pinned.has(key)) pinned.set(key, copy);
  }
  return [...pinned.values()];
}

/** 两份 JSON 形状的值是否相同（对象不计键序）。 */
export function sameJsonValue(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, index) => sameJsonValue(item, right[index]))
    );
  }
  if (typeof left !== "object" || left === null || typeof right !== "object" || right === null) {
    return left === right;
  }
  const leftEntries = Object.entries(left).filter(([, value]) => value !== undefined);
  const rightRecord = right as Record<string, unknown>;
  return (
    leftEntries.length ===
      Object.values(rightRecord).filter((value) => value !== undefined).length &&
    leftEntries.every(([key, value]) => sameJsonValue(value, rightRecord[key]))
  );
}

/**
 * 判断「改过没有」用的规范形：去掉语义上等于缺省的写法（规则 `enabled: true`、空的离场单管理组），免得「关了再开」「加了再删」
 * 这类改回原样的编辑仍算改动。
 */
function canonicalDefinition(input: unknown): unknown {
  const { rules, ...rest } = input as { readonly rules: Record<string, unknown> };
  const canonicalRules = Object.fromEntries(
    Object.entries(rules).flatMap(([group, list]) => {
      const items = (list as readonly Record<string, unknown>[]).map(({ enabled, ...rule }) =>
        enabled === true ? rule : { ...rule, enabled },
      );
      return group === "exitManagement" && items.length === 0 ? [] : [[group, items]];
    }),
  );
  return { ...rest, rules: canonicalRules };
}

/** 两份草稿交给校验 / 保存的定义在语义上是否相同（数值按解析后的值比：`"30"` 与 `"30.0"` 相同）。 */
export function sameDraftDefinition(left: RuleDraft, right: RuleDraft): boolean {
  return sameJsonValue(
    canonicalDefinition(definitionInputOf(left)),
    canonicalDefinition(definitionInputOf(right)),
  );
}
