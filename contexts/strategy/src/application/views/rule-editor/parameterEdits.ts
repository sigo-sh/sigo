/**
 * 参数的直接修改与写时复制（SIG-210 / SIG-212）。在某条规则上改一个别处也在用的参数 / 观察点（调阈值、改动作数值、改观察点
 * 设置）时，只给被改的这一处建一份新的，别的规则不跟着变；参数面板上直接 `setParameter` 仍是全局改。
 */
import type { RuleDraft } from "./draft";
import { freshId, freshTitle, referenceCounts } from "./references";

/** 调参数默认值（用到这个参数的条件阈值、动作数值、指标长度一起变）。 */
export function setParameterText(draft: RuleDraft, parameterId: string, text: string): RuleDraft {
  return {
    ...draft,
    parameters: draft.parameters.map((parameter) =>
      parameter.id === parameterId ? { ...parameter, defval: text } : parameter,
    ),
  };
}

/**
 * 要改的这一处独占的参数：只被用了一处就是它自己；被多处用着就复制一份（新 ID、标题追加序号，运行配置里随之多一个参数），
 * 调用方把这一处改指到返回的 ID。
 */
export function ownParameter(
  draft: RuleDraft,
  parameterId: string,
): { readonly draft: RuleDraft; readonly id: string } {
  const original = draft.parameters.find(({ id }) => id === parameterId);
  if (original === undefined || (referenceCounts(draft).parameters.get(parameterId) ?? 0) <= 1) {
    return { draft, id: parameterId };
  }
  const id = freshId(
    parameterId,
    draft.parameters.map((parameter) => parameter.id),
  );
  const title = freshTitle(
    original.title,
    draft.parameters.map((parameter) => parameter.title),
  );
  return { draft: { ...draft, parameters: [...draft.parameters, { ...original, id, title }] }, id };
}

/** 要改的这一处独占的观察点：同 `ownParameter`，被多处用着就复制一份（它引用的参数 / 来源仍共用，改到时再按需复制）。 */
export function ownObservation(
  draft: RuleDraft,
  observationId: string,
): { readonly draft: RuleDraft; readonly id: string } {
  const original = draft.observations.find(({ id }) => id === observationId);
  if (
    original === undefined ||
    (referenceCounts(draft).observations.get(observationId) ?? 0) <= 1
  ) {
    return { draft, id: observationId };
  }
  const id = freshId(
    observationId,
    draft.observations.map((observation) => observation.id),
  );
  return {
    draft: { ...draft, observations: [...draft.observations, { ...original, id }] },
    id,
  };
}
