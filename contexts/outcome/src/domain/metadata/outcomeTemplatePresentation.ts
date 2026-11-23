import { parseOutcomePipeMetadata } from "./outcomePipeMetadata";
import {
  humanizeOutcomeTemplateName,
  outcomeTemplateId,
  presentOutcomeTemplate,
  type OutcomeTemplate,
} from "./outcomeTemplate";

interface OutcomeSideSpecInput {
  readonly name: string;
}

export interface OutcomePresentationInput {
  readonly name: string;
  readonly description: string;
  readonly sideSpecs: ReadonlyArray<OutcomeSideSpecInput>;
  /** `outcomeTemplates`（template id → 模板）；读失败时为空表，模板市场退回人类化的模板 id。 */
  readonly templates: ReadonlyMap<string, OutcomeTemplate>;
}

export interface OutcomePresentation {
  readonly name: string;
  readonly sideNames: ReadonlyArray<string>;
}

function resolveSideName(
  name: string,
  metadata: Readonly<Record<string, string | undefined>>,
): string {
  if (!name.startsWith("template:")) return name || "Side";
  const templateName = name.slice(9);
  const placeholder = /^\{(.+)\}$/.exec(templateName)?.[1];
  if (placeholder === "shortNameA") {
    return metadata[placeholder] ?? metadata["participantA"] ?? "Side A";
  }
  if (placeholder === "shortNameB") {
    return metadata[placeholder] ?? metadata["participantB"] ?? "Side B";
  }
  if (placeholder !== undefined) return metadata[placeholder] ?? "Side";
  return humanizeOutcomeTemplateName(templateName, "Side");
}

/**
 * 市场 / outcome 的展示名与两侧名。模板市场按官方客户端的模板代入渲染，与官方卡片逐字一致
 * （SIGLA-975）；模板缺失或 keyword 缺值时退回人类化的模板 id，不把 `template:` 交给下游。
 */
export function resolveOutcomePresentation(input: OutcomePresentationInput): OutcomePresentation {
  const templateId = outcomeTemplateId(input.name);
  const metadata = parseOutcomePipeMetadata(input.description);
  const wireSideNames = input.sideSpecs.map((side) => resolveSideName(side.name, metadata));
  if (templateId === undefined) {
    return { name: input.name || "Outcome", sideNames: wireSideNames };
  }

  const rendering = presentOutcomeTemplate(
    templateId,
    input.description,
    input.templates,
    "Outcome",
  );
  return { name: rendering.name, sideNames: rendering.sideNames ?? wireSideNames };
}
