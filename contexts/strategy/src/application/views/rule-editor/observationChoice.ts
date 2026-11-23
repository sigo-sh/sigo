/**
 * 新加条件时挑观察点（SIG-210 / SIG-212）：内置目录项 + 设置 → 草稿里的观察点。同配置的已存在就复用它的 ID（不比 label），
 * 指标的来源价格同样复用；否则追加，ID 按目录项取、重名追加序号。
 */
import {
  builtinObservationEntry,
  builtinObservationIdOf,
  type BuiltinObservationId,
  type CandleField,
  type CandleInterval,
  type ObservationNumberKey,
} from "../../../domain/structured/observationCatalog";
import { sameJsonValue, type DraftObservation, type Fields, type RuleDraft } from "./draft";
import { freshId } from "./references";

/** 目录项的设置：数值是输入框文本；`coin` / `interval` 为 null = 跟运行配置。缺省取目录里的默认值。 */
export interface BuiltinSettings extends Readonly<Partial<Record<ObservationNumberKey, string>>> {
  readonly source?: CandleField;
  readonly output?: string;
  readonly coin?: string | null;
  readonly interval?: CandleInterval | null;
}

export type ObservationChoice =
  | {
      readonly kind: "builtin";
      readonly entryId: BuiltinObservationId;
      readonly settings?: BuiltinSettings;
    }
  /** 定义里已有的观察点（含钉住的自定义观察点）。 */
  | { readonly kind: "existing"; readonly observationId: string };

function selectors(settings: BuiltinSettings, interval: boolean): Fields {
  return {
    ...(settings.coin == null || settings.coin === "" ? {} : { coin: settings.coin }),
    ...(!interval || settings.interval == null ? {} : { interval: settings.interval }),
  };
}

/** 草稿里与 `fields` 同配置的观察点（不比 ID 与 label），没有就追加。返回新草稿与观察点 ID。 */
export function ensureObservation(
  draft: RuleDraft,
  base: string,
  fields: Fields,
): { readonly draft: RuleDraft; readonly id: string } {
  const existing = draft.observations.find(({ id: _id, label: _label, ...rest }) =>
    sameJsonValue(rest, fields),
  );
  if (existing !== undefined) return { draft, id: existing.id };
  const id = freshId(
    base,
    draft.observations.map((observation) => observation.id),
  );
  const observation = { id, ...fields } as DraftObservation;
  return { draft: { ...draft, observations: [...draft.observations, observation] }, id };
}

/** 指标读的那条价格（可跨币 / 高周期）。 */
export function ensurePriceSource(
  draft: RuleDraft,
  field: CandleField,
  settings: Pick<BuiltinSettings, "coin" | "interval">,
): { readonly draft: RuleDraft; readonly id: string } {
  return ensureObservation(draft, field, { kind: "price", field, ...selectors(settings, true) });
}

function withDefaults(entryId: BuiltinObservationId, settings: BuiltinSettings): Fields {
  const entry = builtinObservationEntry(entryId);
  return Object.fromEntries(
    entry.settings.map(({ key, default: fallback }) => [key, settings[key] ?? fallback]),
  );
}

export function resolveObservationChoice(
  draft: RuleDraft,
  choice: ObservationChoice,
): { readonly draft: RuleDraft; readonly id: string } {
  if (choice.kind === "existing") return { draft, id: choice.observationId };
  const { entryId } = choice;
  const settings = choice.settings ?? {};
  const [family, name] = entryId.split(".") as [string, string];
  const base = family === "price" || family === "indicator" ? name : `${family}-${name}`;
  switch (family) {
    case "price":
      return ensureObservation(draft, base, {
        kind: "price",
        field: name,
        ...selectors(settings, true),
      });
    case "candle":
      return ensureObservation(draft, base, {
        kind: "candle",
        field: name,
        ...selectors(settings, true),
      });
    case "time":
      return ensureObservation(draft, base, { kind: "candle", field: name });
    case "funding":
    case "market":
      return ensureObservation(draft, base, {
        kind: family,
        field: name,
        ...selectors(settings, false),
      });
    case "position":
      return ensureObservation(
        draft,
        base,
        name === "gainSinceEntry" ? { kind: "gainSinceEntry" } : { kind: "position", field: name },
      );
    default: {
      const entry = builtinObservationEntry(entryId);
      const output =
        entry.selectors.output === undefined
          ? {}
          : { output: settings.output ?? entry.selectors.output.default };
      if (entry.selectors.source === undefined) {
        return ensureObservation(draft, base, {
          kind: "indicator",
          indicator: name,
          ...withDefaults(entryId, settings),
          ...output,
        });
      }
      const source = ensurePriceSource(
        draft,
        settings.source ?? entry.selectors.source.default,
        settings,
      );
      return ensureObservation(source.draft, base, {
        kind: "indicator",
        indicator: name,
        source: { kind: "observation", id: source.id },
        ...withDefaults(entryId, settings),
        ...output,
      });
    }
  }
}

/** 观察点对应的目录项（阈值参数的类型与范围用）；自定义观察点与找不到的为 null。 */
export function catalogIdOfObservation(
  draft: RuleDraft,
  observationId: string,
): BuiltinObservationId | null {
  const observation = draft.observations.find(({ id }) => id === observationId);
  return observation === undefined ? null : builtinObservationIdOf(observation);
}
