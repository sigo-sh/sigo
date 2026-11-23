// 在场 skill（SIGLA-2496，ADR-0307 §6.3；同 web SIGLA-2488）：确认卡与自动执行回执上的「Skills in this run」一行——本次写意图生成时影响过模型的 skill 版本，
// 点开看该版本只读正文（不论是否污染）；以及污染来源里 `skill` 项的名字展示（ref 是 `<skillId>@<version>`）。名字与正文按钉住的版本现取。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { skillVersionKey, type SkillInContext, type TaintSource } from "@sigla/agent-tooling";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useBotSkillVersionLookups, type SkillVersionRef } from "@sigla/skills";
import { skillVersionRefOfTaint } from "@sigla/skills/shell";

import { SkillVersionChip } from "../SkillVersionChip";
import { skillVersionLabel } from "../skillVersionLabel";
import { useApprovalSession } from "./approvalSession";
import { useTaintSourcesText } from "./taintSourcesCopy";

function useVersionLookups(refs: readonly SkillVersionRef[]) {
  const approval = useApprovalSession();
  return useBotSkillVersionLookups(
    approval?.session ?? null,
    refs,
    approval?.demand ?? ACTIVE_MARKET_DATA_DEMAND,
  );
}

export function SkillsInContextRow({
  items,
  testID,
}: {
  readonly items: readonly SkillInContext[];
  readonly testID: string;
}) {
  // 没有在场 skill 时不挂现取 hook（大多数卡都是这样，也不需要 bot runtime）
  return items.length === 0 ? null : <SkillsInContextList items={items} testID={testID} />;
}

function SkillsInContextList({
  items,
  testID,
}: {
  readonly items: readonly SkillInContext[];
  readonly testID: string;
}) {
  const { t } = useLingui();
  const lookups = useVersionLookups(items);
  return (
    <View testID={`${testID}-skills`} className="gap-1">
      <Text className="text-caption font-semibold text-foreground">{t`Skills in this run`}</Text>
      <View className="flex-row flex-wrap gap-[6px]">
        {items.map((item) => (
          <SkillVersionChip
            key={skillVersionKey(item.skillId, item.version)}
            testID={`${testID}-skill-${item.skillId}-${String(item.version)}`}
            lookup={lookups.get(skillVersionKey(item.skillId, item.version))}
            fallbackLabel={item.skillId}
            version={item.version}
            untrusted={item.trust === "untrusted"}
            pinnedNote="run"
          />
        ))}
      </View>
    </View>
  );
}

/**
 * 卡上「本次读过：…」一行（污染来源）：含 `skill` 项时现取版本名字替换 ref；没有 skill 项时直接显示 `line`，不挂现取 hook。
 * `line` 由 `useSourcesLine` 给（没有来源时已退回读过的网页域名）。
 */
export function TaintSourcesLine({
  sources,
  line,
  testID,
}: {
  readonly sources: readonly TaintSource[];
  readonly line: string | null;
  readonly testID?: string;
}) {
  const refs = sources.flatMap((source) => {
    const ref = skillVersionRefOfTaint(source);
    return ref === null ? [] : [ref];
  });
  return refs.length === 0 ? (
    <TaintText line={line} testID={testID} />
  ) : (
    <NamedTaintLine sources={sources} refs={refs} line={line} testID={testID} />
  );
}

function TaintText({ line, testID }: { readonly line: string | null; readonly testID?: string }) {
  if (line === null) return null;
  return (
    <Text
      {...(testID === undefined ? {} : { testID })}
      className="text-caption text-muted-foreground"
    >
      {line}
    </Text>
  );
}

function NamedTaintLine({
  sources,
  refs,
  line,
  testID,
}: {
  readonly sources: readonly TaintSource[];
  readonly refs: readonly SkillVersionRef[];
  readonly line: string | null;
  readonly testID?: string;
}) {
  const lookups = useVersionLookups(refs);
  const text = useTaintSourcesText();
  const named =
    text(sources, (source) => {
      const ref = skillVersionRefOfTaint(source);
      if (ref === null) return null;
      const lookup = lookups.get(skillVersionKey(ref.skillId, ref.version));
      return lookup === undefined
        ? null
        : `${skillVersionLabel(lookup, ref.skillId)} v${String(ref.version)}`;
    }) ?? line;
  return <TaintText line={named} testID={testID} />;
}
