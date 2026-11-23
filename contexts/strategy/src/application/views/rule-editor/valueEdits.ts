/**
 * 参数与观察点设置的编辑（SIG-210 / SIG-212）：调参数默认值、删没人用的参数、改指标长度 / 倍数 / 来源价格 / 取哪条线 / 币 /
 * 周期。参数面板上的编辑是全局的（同一个参数在别处的引用一起变，`ruleEditorView` 给出 `uses`）；从条件里改观察点设置带
 * `scope`，按写时复制只改这一处。
 */
import type {
  CandleField,
  CandleInterval,
  ObservationNumberKey,
} from "../../../domain/structured/observationCatalog";
import { retargetOperand, type ConditionPath } from "./conditionEdits";
import type { DraftObservation, Fields, RuleDraft } from "./draft";
import { ensurePriceSource } from "./observationChoice";
import { ownObservation, ownParameter, setParameterText } from "./parameterEdits";
import { parameterReferenced, referenceCounts } from "./references";

type ObservationSetting =
  | { readonly key: ObservationNumberKey | "output"; readonly value: string }
  | { readonly key: "source"; readonly value: CandleField }
  /** null = 跟运行配置。 */
  | { readonly key: "coin"; readonly value: string | null }
  | { readonly key: "interval"; readonly value: CandleInterval | null };

/** 从某个条件的某一边改观察点设置（条件 sheet 里改 RSI 长度之类）：这个观察点别处也在用时只给这一边复制一份。 */
export interface ObservationScope {
  readonly ruleId: string;
  readonly path: ConditionPath;
  readonly side: "left" | "right";
}

export type ValueEdit =
  /** 参数面板上调默认值：全局改，用到这个参数的地方一起变。 */
  | { readonly type: "setParameter"; readonly parameterId: string; readonly text: string }
  /**
   * 删掉没人用的参数（`ParameterView.removable`）；还有地方引用时不动。起草时就有的参数删掉后，沿用旧运行配置的回测 / 换版本
   * 会因多出的参数失败（`removeConsequence`）。
   */
  | { readonly type: "removeParameter"; readonly parameterId: string }
  /** 改观察点设置：不给 `scope` 是全局改；给了按写时复制，只改这一处。 */
  | ({
      readonly type: "setObservationSetting";
      readonly observationId: string;
      readonly scope?: ObservationScope;
    } & ObservationSetting);

function replaceObservation(draft: RuleDraft, id: string, fields: Fields): RuleDraft {
  return {
    ...draft,
    observations: draft.observations.map((observation) =>
      observation.id === id ? (fields as DraftObservation) : observation,
    ),
  };
}

function withSelector(fields: Fields, key: "coin" | "interval", value: string | null): Fields {
  const { [key]: _previous, ...rest } = fields;
  return value === null || value === "" ? rest : { ...rest, [key]: value };
}

/** 指标的来源价格换字段 / 币 / 周期：找到（或加上）对应的价格观察点，回看偏移不变。 */
function withSource(draft: RuleDraft, observation: Fields, change: Fields): RuleDraft {
  const ref = observation["source"] as { readonly id: string; readonly barsAgo?: string };
  const source = draft.observations.find(({ id }) => id === ref.id) as Fields | undefined;
  if (source?.["kind"] !== "price") return draft;
  const merged = { ...source, ...change };
  const resolved = ensurePriceSource(draft, merged["field"] as CandleField, {
    coin: (merged["coin"] as string | undefined) ?? null,
    interval: (merged["interval"] as CandleInterval | undefined) ?? null,
  });
  return replaceObservation(resolved.draft, observation["id"] as string, {
    ...observation,
    source: { ...ref, id: resolved.id },
  });
}

/** 改一个观察点的设置（`observationId` 已是要改的那一个）。`scoped`：绑着的参数别处也在用时同样复制一份。 */
function applySetting(
  draft: RuleDraft,
  observationId: string,
  setting: ObservationSetting,
  scoped: boolean,
): RuleDraft {
  const observation = draft.observations.find(({ id }) => id === observationId) as
    Fields | undefined;
  if (observation === undefined) return draft;
  switch (setting.key) {
    case "source":
      return "source" in observation
        ? withSource(draft, observation, { field: setting.value })
        : draft;
    case "coin":
    case "interval":
      if ("source" in observation) {
        return withSource(draft, observation, { [setting.key]: setting.value ?? undefined });
      }
      return replaceObservation(
        draft,
        observationId,
        withSelector(observation, setting.key, setting.value),
      );
    case "output":
      return replaceObservation(draft, observationId, { ...observation, output: setting.value });
    default: {
      const current = observation[setting.key] as
        { readonly kind?: string; readonly id?: string } | string;
      if (typeof current !== "object" || current.kind !== "parameter" || current.id === undefined) {
        return replaceObservation(draft, observationId, {
          ...observation,
          [setting.key]: setting.value,
        });
      }
      if (!scoped) return setParameterText(draft, current.id, setting.value);
      const owned = ownParameter(draft, current.id);
      const target =
        owned.id === current.id
          ? owned.draft
          : replaceObservation(owned.draft, observationId, {
              ...observation,
              [setting.key]: { kind: "parameter", id: owned.id },
            });
      return setParameterText(target, owned.id, setting.value);
    }
  }
}

export function applyValueEdit(draft: RuleDraft, edit: ValueEdit): RuleDraft {
  switch (edit.type) {
    case "setParameter":
      return setParameterText(draft, edit.parameterId, edit.text);
    case "removeParameter":
      return parameterReferenced(draft, edit.parameterId)
        ? draft
        : { ...draft, parameters: draft.parameters.filter(({ id }) => id !== edit.parameterId) };
    case "setObservationSetting": {
      const { type: _type, observationId, scope, ...setting } = edit;
      if (scope === undefined) return applySetting(draft, observationId, setting, false);
      const owned = ownObservation(draft, observationId);
      if (owned.id === observationId) return applySetting(draft, observationId, setting, true);
      const target = retargetOperand(owned.draft, scope.ruleId, scope.path, scope.side, {
        kind: "observation",
        id: owned.id,
      });
      // 路径 / 边没指到这个观察点时复制品没人用：不改
      if (!referenceCounts(target).observations.has(owned.id)) return draft;
      return applySetting(target, owned.id, setting, true);
    }
  }
}
