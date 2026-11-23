// 只读的规则视图（SIG-210，spec §14.3 / §14.8）：「How it trades」里两组规则各按优先级从上往下排，每条 = 条件句 + 动作句；关掉的
// 规则留在原位压暗、带 Off。下面列用到的观察点：内置一个中性徽章，自定义一行（点进观察点库并选中它）。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";

import type { ObservationSummary, RuleGroupView, RuleItemView, RuleView } from "@sigla/strategy";
import { cn } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";

import { observationName } from "./observationCopy";
import { groupName, ruleName } from "./ruleCopy";
import { actionParts, conditionLines } from "./ruleSentence";
import { SentenceLines, SentenceParts } from "./SentenceView";

function RuleItem({
  rule,
  entryIds,
}: {
  readonly rule: RuleItemView;
  readonly entryIds: readonly string[];
}) {
  const { t, i18n } = useLingui();
  const name = ruleName(i18n, rule);
  const action = actionParts(i18n, rule.action, entryIds);
  return (
    <li
      className={cn("flex gap-3", !rule.enabled && "opacity-50")}
      aria-label={rule.enabled ? name : i18n._(msg({ message: `${ph({ name })}, off` }))}
      data-testid="strategy-rule"
    >
      <span
        className="text-muted-foreground text-label w-4 shrink-0 pt-0.5 tabular-nums"
        aria-hidden="true"
      >
        {rule.index + 1}
      </span>
      <div className="text-body flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center gap-2">
          <span className="font-semibold">{name}</span>
          {rule.enabled ? null : (
            <Badge variant="secondary" className="text-muted-foreground border-transparent">
              {t({ message: "Off", context: "toggle-state" })}
            </Badge>
          )}
        </div>
        {rule.condition === null ? (
          <span className="text-muted-foreground">{t`No conditions yet`}</span>
        ) : (
          <SentenceLines lines={conditionLines(i18n, rule.condition)} />
        )}
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="text-muted-foreground w-10 shrink-0">
            {t({ message: "Then", context: "rule" })}
          </span>
          {action.length === 0 ? (
            <span className="text-muted-foreground">{t`No action yet`}</span>
          ) : (
            <SentenceParts parts={action} />
          )}
        </div>
      </div>
    </li>
  );
}

function RuleGroupSection({
  group,
  entryIds,
}: {
  readonly group: RuleGroupView;
  readonly entryIds: readonly string[];
}) {
  const { t, i18n } = useLingui();
  const title = groupName(i18n, group.group);
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <div className="flex items-baseline gap-2">
        <h3 className="text-body m-0 font-semibold">{title}</h3>
        <span className="text-muted-foreground text-label">{t`First match runs`}</span>
      </div>
      {group.rules.length === 0 ? (
        <span className="text-muted-foreground text-body">{t`No rules`}</span>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-4 p-0">
          {group.rules.map((rule) => (
            <RuleItem key={rule.id} rule={rule} entryIds={entryIds} />
          ))}
        </ol>
      )}
    </section>
  );
}

function CustomObservationRow({
  observation,
}: {
  readonly observation: Extract<ObservationSummary, { source: "custom" }>;
}) {
  const { i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const revision = observation.revision;
  return (
    <Link
      to="/$locale/strategies/observations"
      params={{ locale }}
      search={{ id: observation.libraryId }}
      className="hover:bg-fill-3 rounded-control -mx-2 flex items-center gap-2 px-2 py-1.5"
      data-testid="strategy-rule-custom-observation"
    >
      <span className="text-body min-w-0 flex-1 truncate font-medium">
        {observationName(i18n, observation)}
      </span>
      <span className="text-muted-foreground text-label shrink-0">
        {revision === null
          ? i18n._(msg`Custom`)
          : i18n._(msg({ message: `Custom · v${ph({ revision })}` }))}
      </span>
      <ChevronRight className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
    </Link>
  );
}

export function RulesOverview({ view }: { readonly view: RuleView }) {
  const { t, i18n } = useLingui();
  const builtins = view.observations.filter((item) => item.source !== "custom");
  const customs = view.observations.filter(
    (item): item is Extract<ObservationSummary, { source: "custom" }> => item.source === "custom",
  );
  return (
    <div className="flex flex-col gap-6" data-testid="strategy-rules">
      {view.groups.map((group) => (
        <RuleGroupSection key={group.group} group={group} entryIds={view.entryIds} />
      ))}
      {view.observations.length === 0 ? null : (
        <section aria-label={t`Observations`} className="flex flex-col gap-2">
          <h3 className="text-body m-0 font-semibold">{t`Observations`}</h3>
          {builtins.length === 0 ? null : (
            <div className="flex flex-wrap gap-1.5">
              {builtins.map((observation) => (
                <Badge
                  key={observation.id}
                  variant="secondary"
                  className="text-muted-foreground border-transparent"
                >
                  {observationName(i18n, observation)}
                </Badge>
              ))}
            </div>
          )}
          {customs.map((observation) => (
            <CustomObservationRow key={observation.id} observation={observation} />
          ))}
        </section>
      )}
    </div>
  );
}
