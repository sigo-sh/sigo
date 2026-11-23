// 写意图来源块（SIGLA-2208，ADR-0260 §2 / ADR-0261 §9）：一行一个来源——本 Run 用过的执行端（云电脑 / 桌面节点），
// 以及本次读过的第三方文本出处（污染来源，ADR-0292 §1；老服务端没给来源时退回本次回答读过的网页域名）。各 venue 写确认卡共用，视觉见 canvas `web-bot-approval-cards`（scene=single 的来源块）。
// 在场 skill（SIGLA-2488，ADR-0307 §6.3）：非空时加「Skills in this run」一行（可点开看只读正文）；不可信项并入污染来源列表。
import { useLingui } from "@lingui/react/macro";
import { Globe, Laptop, TerminalSquare } from "lucide-react";

import type { ExecutionTargetKind, SkillInContext, TaintSource } from "@sigla/agent-tooling";
import { taintSourcesWithSkills } from "@sigla/skills/shell";

import { SkillsInContextRow, TaintSourcesDetail } from "./SkillsInContext";

export function ApprovalSourceBlock({
  executionTargets,
  readThirdPartyText,
  taintSources,
  skillsInContext,
  untrustedDomains,
  testID,
}: {
  executionTargets: readonly ExecutionTargetKind[];
  /** 上下文级污染（闸理由码 `tainted_context`）：没有域名也出「读过第三方文本」一行。 */
  readThirdPartyText: boolean;
  /** 污染来源（ADR-0292 §1）：非空时列「本次读过：…」，取代域名行。 */
  taintSources: readonly TaintSource[];
  /** 在场 skill（ADR-0307 §6.3）：非空时列「Skills in this run」。 */
  skillsInContext: readonly SkillInContext[];
  /** 本次回答读过的网页域名；没读过为 null。 */
  untrustedDomains: readonly string[] | null;
  testID?: string;
}) {
  const { t } = useLingui();
  const sources = taintSourcesWithSkills(taintSources, skillsInContext);
  const thirdParty = readThirdPartyText || sources.length > 0 || untrustedDomains !== null;
  const domainsLine =
    untrustedDomains !== null && untrustedDomains.length > 0 ? untrustedDomains.join(" · ") : null;
  if (executionTargets.length === 0 && !thirdParty && skillsInContext.length === 0) return null;
  return (
    <div
      data-testid={testID === undefined ? "approval-source" : `${testID}-source`}
      className="bg-fill-2 rounded-control flex flex-col gap-2 px-2.5 py-2"
    >
      {executionTargets.map((target) => (
        <div
          key={target}
          data-testid={`approval-source-${target}`}
          className="flex items-start gap-2"
        >
          {target === "computer" ? (
            <TerminalSquare
              className="text-muted-foreground mt-0.5 size-3.5 shrink-0"
              aria-hidden="true"
            />
          ) : (
            <Laptop className="text-muted-foreground mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-label leading-4 font-semibold">
              {target === "computer" ? t`Used its computer` : t`Read content from your computer`}
            </span>
            <span className="text-muted-foreground text-label leading-4">
              {target === "computer"
                ? t`Values may come from script output. Check each one.`
                : t`Values may come from your computer. Check each one.`}
            </span>
          </span>
        </div>
      ))}
      {thirdParty && (
        <div className="flex items-start gap-2">
          <Globe className="text-warning mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-label leading-4 font-semibold">{t`Read third-party text`}</span>
            <TaintSourcesDetail
              sources={sources}
              fallback={domainsLine}
              className="text-muted-foreground text-label leading-4 break-words"
            />
          </span>
        </div>
      )}
      {skillsInContext.length > 0 && <SkillsInContextRow items={skillsInContext} />}
    </div>
  );
}
