import type { CustomObservation } from "../entities/customObservation";
import {
  pinKey,
  type PinnedCustomObservation,
  type StructuredStrategyDefinition,
} from "./definition";

// 版本保存时钉住观察点库副本（SIG-202，spec §14.9）：定义里的 `custom` 观察点只写库 ID（和可选的修订号），保存前从库里把对应
// 修订抄进 `customObservations`。编译只读副本，所以库里之后再改，已保存的版本、在跑的部署都不变。

type Lookup = (libraryId: string, revision?: number) => CustomObservation | null;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * 给了 `revision` 就抄那个修订，没给就抄库里最新的、并把修订号写回引用。请求里带来的 `customObservations` 一律丢掉、按库重建
 * （副本只能来自库）。找不到的引用原样留着，由校验报 `unknown_custom_observation`；形状不对的原样交给校验。
 */
export function pinCustomObservations(definition: unknown, lookup: Lookup): unknown {
  const root = record(definition);
  if (root === null) return definition;
  const { customObservations: _fromRequest, ...authored } = root;
  const rows = root["observations"];
  if (!Array.isArray(rows)) return authored;

  const pinned = new Map<string, PinnedCustomObservation>();
  const observations = rows.map((row: unknown) => {
    const node = record(row);
    const libraryId = node?.["libraryId"];
    const revision = node?.["revision"];
    if (node === null || node["kind"] !== "custom" || typeof libraryId !== "string") return row;
    if (revision !== undefined && !(Number.isInteger(revision) && (revision as number) >= 1)) {
      return row;
    }
    const entry = lookup(libraryId, revision as number | undefined);
    if (entry === null) return row;
    const key = pinKey(entry.id, entry.revision);
    if (!pinned.has(key)) {
      const { id, revision: pinnedRevision, name, description, output, inputs, code } = entry;
      pinned.set(key, {
        libraryId: id,
        revision: pinnedRevision,
        name,
        description,
        output,
        inputs,
        code,
      });
    }
    return { ...node, revision: entry.revision };
  });
  return pinned.size === 0
    ? { ...authored, observations }
    : { ...authored, observations, customObservations: [...pinned.values()] };
}

/**
 * 定义里钉住的库引用：库 ID → 修订号。同一条被几个观察点按不同修订引用时取最旧的（有一处落后就算落后）。
 * 纯代码版本没有定义，返回空表。
 */
export function pinnedRevisions(
  definition: StructuredStrategyDefinition | undefined,
): ReadonlyMap<string, number> {
  const pins = new Map<string, number>();
  for (const observation of definition?.observations ?? []) {
    if (observation.kind !== "custom" || observation.revision === undefined) continue;
    const previous = pins.get(observation.libraryId);
    pins.set(
      observation.libraryId,
      previous === undefined ? observation.revision : Math.min(previous, observation.revision),
    );
  }
  return pins;
}
