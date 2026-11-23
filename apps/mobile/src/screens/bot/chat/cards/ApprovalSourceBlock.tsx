// 写意图来源块（SIGLA-2208，ADR-0260 §2 / ADR-0261 §9）：一行一个来源——本 Run 用过的执行端（云电脑 / 桌面节点），
// 以及本次读过的第三方文本出处（污染来源，ADR-0292 §1；老服务端没给来源时退回本次回答读过的网页域名）。各 venue 写确认卡共用，视觉见 canvas `web-bot-approval-cards`（scene=single 的来源块）。
import { Text, View } from "react-native";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  taintSourceDetails,
  type ExecutionTargetKind,
  type SkillInContext,
  type TaintSource,
  type TaintSourceKind,
} from "@sigla/agent-tooling";
import { taintSourcesWithSkills } from "@sigla/skills/shell";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Icon } from "../../../../ui";
import { SkillsInContextRow, TaintSourcesLine } from "./SkillsInContext";
import { useTaintSourcesText } from "./taintSourcesCopy";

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
  /** 在场 skill（ADR-0307 §6.3，SIGLA-2496）：非空时列「Skills in this run」，不可信项并入污染来源。 */
  skillsInContext: readonly SkillInContext[];
  /** 本次回答读过的网页域名；没读过为 null。 */
  untrustedDomains: readonly string[] | null;
  testID: string;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const { sources, line: sourcesLine } = useSourcesLine(
    taintSources,
    skillsInContext,
    untrustedDomains,
  );
  const thirdParty = readThirdPartyText || sources.length > 0 || untrustedDomains !== null;
  if (executionTargets.length === 0 && !thirdParty && skillsInContext.length === 0) return null;
  return (
    <View testID={`${testID}-source`} className="gap-2 rounded-md bg-fill-3 px-2.5 py-2">
      {executionTargets.map((target) => (
        <View
          key={target}
          testID={`${testID}-source-${target}`}
          className="flex-row items-start gap-1.5"
        >
          <View className="mt-0.5">
            <Icon
              name={target === "computer" ? "hardware-chip-outline" : "laptop-outline"}
              size={14}
              color={colors.text3}
            />
          </View>
          <View className="flex-1 gap-0.5">
            <Text className="text-caption font-semibold text-foreground">
              {target === "computer" ? t`Used its computer` : t`Read content from your computer`}
            </Text>
            <Text className="text-caption text-muted-foreground">
              {target === "computer"
                ? t`Values may come from script output. Check each one.`
                : t`Values may come from your computer. Check each one.`}
            </Text>
          </View>
        </View>
      ))}
      {thirdParty && (
        <View className="flex-row items-start gap-1.5">
          <View className="mt-0.5">
            <Icon name="globe-outline" size={14} color={colors.warning} />
          </View>
          <View className="flex-1 gap-0.5">
            <Text className="text-caption font-semibold text-foreground">
              {t`Read third-party text`}
            </Text>
            <TaintSourcesLine
              sources={sources}
              line={sourcesLine}
              testID={`${testID}-source-taint`}
            />
          </View>
        </View>
      )}
      <SkillsInContextRow items={skillsInContext} testID={testID} />
    </View>
  );
}

/**
 * 卡上的污染来源（SIGLA-2496）：审批落库的来源 ∪ 在场不可信 skill，skill 项现取名字；没有来源时退回读过的网页域名。各卡共用，别逐卡手拼。
 */
export function useSourcesLine(
  taintSources: readonly TaintSource[],
  skillsInContext: readonly SkillInContext[],
  untrustedDomains: readonly string[] | null,
): { readonly sources: readonly TaintSource[]; readonly line: string | null } {
  const taintSourcesText = useTaintSourcesText();
  const sources = taintSourcesWithSkills(taintSources, skillsInContext);
  return {
    sources,
    line:
      taintSourcesText(sources) ??
      (untrustedDomains !== null && untrustedDomains.length > 0
        ? untrustedDomains.join(" · ")
        : null),
  };
}
