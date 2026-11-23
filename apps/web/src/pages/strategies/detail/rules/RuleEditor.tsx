// 直接编辑规则（SIG-210，spec §14.8，稿 `web-strategy-edit` 只当参考）：左边两组规则，右栏（sticky）随选中项切换参数 / 条件 / 挑观察点 /
// 动作。页头沿用代码弹窗的口径（Editing v7 · Saves as v8 · Unsaved changes / Save as v8）。保存 = 先本地校验，过了存成新版本并回到策略页；
// 不过（本地或服务端退回）一次列出全部问题，每条点了就选中出问题的地方。有未保存的改动时离开先确认。
import { useState } from "react";
import { msg, ph, plural } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import { Link, useBlocker, useNavigate, useParams } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";

import {
  useRuleEditor,
  type RuleIssue,
  type RuleSaveOutcome,
  type RuleView,
  type StrategyErrorInfo,
  type StrategyOwnerSession,
  type StrategyVersion,
} from "@sigla/strategy";
import { PageHeader } from "@sigla/uikit";
import { Alert, AlertDescription, AlertTitle } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";
import { submitToast } from "@sigla/uikit/ui/submit-toast";

import { EditorAside } from "./EditorAside";
import { findRule, liveSelection, PARAMS_SELECTION, type EditorSelection } from "./editorSelection";
import { observationName } from "./observationCopy";
import { groupName, issueText, ruleName } from "./ruleCopy";
import { RuleGroupPanel } from "./RuleGroupPanel";

/** 一条问题在哪（规则名 / 参数名 / 观察点名 / 组名）。 */
function issueWhere(
  i18n: ReturnType<typeof useLingui>["i18n"],
  view: RuleView,
  issue: RuleIssue,
): string | null {
  const { target } = issue;
  switch (target.kind) {
    case "rule": {
      // 同一条规则的条件与动作可能各有一条同样的问题（如都空着），带上是哪一块
      const rule = findRule(view, target.ruleId);
      if (rule === null) return null;
      const name = ruleName(i18n, rule);
      if (target.area === "condition")
        return i18n._(msg({ message: `${ph({ name })} · Condition` }));
      if (target.area === "action") return i18n._(msg({ message: `${ph({ name })} · Action` }));
      return name;
    }
    case "parameter":
      return view.parameters.find(({ id }) => id === target.parameterId)?.title ?? null;
    case "observation": {
      const observation = view.observations.find(({ id }) => id === target.observationId);
      return observation === undefined ? null : observationName(i18n, observation);
    }
    case "group":
      return groupName(i18n, target.group);
    case "definition":
      return null;
  }
}

/** 点一条问题选中哪里。 */
function selectionOf(issue: RuleIssue): EditorSelection {
  const { target } = issue;
  if (target.kind !== "rule") return PARAMS_SELECTION;
  if (target.area === "condition")
    return { kind: "condition", ruleId: target.ruleId, path: target.conditionPath };
  if (target.area === "action") return { kind: "action", ruleId: target.ruleId };
  return PARAMS_SELECTION;
}

function saveFailure(
  i18n: ReturnType<typeof useLingui>["i18n"],
  outcome: Exclude<RuleSaveOutcome, { ok: true }>,
) {
  switch (outcome.reason) {
    case "invalid": {
      const count = outcome.issues.length;
      return i18n._(
        msg`${plural(count, { one: "Couldn’t save · # problem", other: "Couldn’t save · # problems" })}`,
      );
    }
    case "error": {
      // strategy 请求的错误码（`readStrategyError`），不是钱包错误
      const info: StrategyErrorInfo = outcome.error;
      return info.code === "UNKNOWN_MARKET"
        ? i18n._(msg`A coin in these rules has no market data yet.`)
        : i18n._(msg`Couldn’t save. Please try again.`);
    }
    case "unavailable":
      return i18n._(msg`These rules can’t be edited here.`);
  }
}

export function RuleEditor({
  session,
  scriptId,
  scriptName,
  version,
}: {
  readonly session: StrategyOwnerSession;
  readonly scriptId: string;
  readonly scriptName: string;
  readonly version: StrategyVersion;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const editor = useRuleEditor(session, scriptId, version);
  const [picked, setPicked] = useState<EditorSelection>(PARAMS_SELECTION);
  const { view } = editor;
  const dirty = view?.dirty ?? false;
  useBlocker({
    shouldBlockFn: () =>
      dirty && !window.confirm(t`Leave without saving? Your changes to these rules will be lost.`),
    enableBeforeUnload: () => dirty,
  });
  if (view === null) return null;
  const selection = liveSelection(view, picked);
  const next = version.number + 1;
  const backToStrategy = {
    to: "/$locale/strategies/$scriptId",
    params: { locale, scriptId },
  } as const;
  const problems = editor.attempted ? view.issues : [];

  const save = async () => {
    const outcome = await submitToast({
      loading: t`Saving…`,
      run: () => editor.save(),
      resolve: (result) =>
        result.ok
          ? {
              tone: "success",
              message: i18n._(
                msg({ message: `Saved as v${ph({ number: result.version.number })}` }),
              ),
            }
          : { tone: "error", message: saveFailure(i18n, result) },
    });
    if (outcome?.ok === true) void navigate({ ...backToStrategy, ignoreBlocker: true });
  };

  return (
    <>
      <div className="bg-card sticky top-0 z-5">
        <PageHeader
          leading={
            <Button asChild variant="ghost" size="small" iconOnly>
              <Link {...backToStrategy} aria-label={t`Back to strategy`} title={scriptName}>
                <ChevronLeft aria-hidden="true" />
              </Link>
            </Button>
          }
          title={scriptName}
          subtitle={
            dirty
              ? i18n._(
                  msg({
                    message: `Editing v${ph({ number: version.number })} · Saves as v${ph({ next })} · Unsaved changes`,
                  }),
                )
              : i18n._(
                  msg({
                    message: `Editing v${ph({ number: version.number })} · Saves as v${ph({ next })}`,
                  }),
                )
          }
          actions={
            <div className="flex items-center gap-2">
              <Button asChild variant="ghost">
                <Link {...backToStrategy} data-testid="rule-editor-cancel">
                  {t`Cancel`}
                </Link>
              </Button>
              <Button
                variant="primary"
                disabled={!dirty}
                loading={editor.saving}
                title={t`Checks the rules, then saves them as a new version`}
                onClick={() => void save()}
                data-testid="rule-editor-save"
              >
                {i18n._(msg({ message: `Save as v${ph({ next })}` }))}
              </Button>
            </div>
          }
        />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_340px] items-start gap-4 px-6 pt-4 pb-8">
        <div className="flex min-w-0 flex-col gap-4">
          {problems.length === 0 ? null : (
            <Alert variant="destructive" data-testid="rule-editor-problems">
              <AlertTitle>
                <Plural
                  value={problems.length}
                  one="# problem to fix before saving"
                  other="# problems to fix before saving"
                />
              </AlertTitle>
              <AlertDescription>
                <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                  {problems.map((issue) => {
                    const where = issueWhere(i18n, view, issue);
                    const text = issueText(i18n, issue);
                    return (
                      <li key={`${issue.code}:${issue.path.join(".")}`}>
                        <Button
                          variant="ghost"
                          size="small"
                          className="text-destructive h-auto px-0 text-left hover:bg-transparent hover:underline"
                          onClick={() => setPicked(selectionOf(issue))}
                        >
                          {where === null ? text : `${where} · ${text}`}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </AlertDescription>
            </Alert>
          )}
          {view.groups.map((group) => (
            <RuleGroupPanel
              key={group.group}
              group={group}
              selection={selection}
              entryIds={view.entryIds}
              showIssues={editor.attempted}
              dispatch={editor.dispatch}
              onSelect={setPicked}
            />
          ))}
        </div>
        <EditorAside
          view={view}
          selection={selection}
          dispatch={editor.dispatch}
          onSelect={setPicked}
        />
      </div>
    </>
  );
}
