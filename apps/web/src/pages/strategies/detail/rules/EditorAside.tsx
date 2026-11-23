// 编辑页右栏（SIG-210）：随选中项切换——参数总表（缺省）、条件详情、挑观察点（新加条件 / 换观察点 / 比较对象）、动作表单。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { X } from "lucide-react";

import type { RuleEditorAction, RuleItemView, RuleView } from "@sigla/strategy";
import { Panel } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import { ActionPanel } from "./ActionPanel";
import { ConditionPanel } from "./ConditionPanel";
import {
  addedConditionPath,
  conditionAt,
  findRule,
  PARAMS_SELECTION,
  withLeft,
  withRightObservation,
  type EditorSelection,
  type PickTarget,
} from "./editorSelection";
import { builtinName, observationName } from "./observationCopy";
import { ObservationPicker, type PickedObservation } from "./ObservationPicker";
import { ParametersPanel } from "./ParametersPanel";
import { issueText, ruleName } from "./ruleCopy";

interface AsideProps {
  readonly view: RuleView;
  readonly selection: EditorSelection;
  readonly dispatch: (action: RuleEditorAction) => void;
  readonly onSelect: (selection: EditorSelection) => void;
}

function CloseButton({ onClick }: { readonly onClick: () => void }) {
  const { t } = useLingui();
  return (
    <Button
      variant="ghost"
      size="small"
      iconOnly
      aria-label={t`Back to parameters`}
      title={t`Back to parameters`}
      onClick={onClick}
      data-testid="rule-aside-close"
    >
      <X aria-hidden="true" />
    </Button>
  );
}

/** 挑好观察点后：按目的派发编辑，并选中改到的条件。 */
function applyPick(
  i18n: ReturnType<typeof useLingui>["i18n"],
  view: RuleView,
  rule: RuleItemView,
  target: PickTarget,
  picked: PickedObservation,
): { readonly action: RuleEditorAction; readonly select: EditorSelection } | null {
  const ruleId = rule.id;
  if (target.kind === "add") {
    const { choice } = picked;
    const name =
      choice.kind === "builtin"
        ? builtinName(i18n, choice.entryId)
        : observationName(
            i18n,
            view.observations.find(({ id }) => id === choice.observationId) ?? {
              source: "missing",
              id: choice.observationId,
            },
          );
    const path = addedConditionPath(rule, target.into);
    return {
      action: {
        type: "addCondition",
        ruleId,
        ...(target.into === undefined ? {} : { into: target.into }),
        condition: picked.isBoolean
          ? { left: choice, comparison: "isTrue" }
          : {
              left: choice,
              comparison: "gt",
              right: {
                kind: "value",
                text: "",
                title: i18n._(msg({ message: `${ph({ name })} level` })),
              },
            },
      },
      select: path === null ? PARAMS_SELECTION : { kind: "condition", ruleId, path },
    };
  }
  const node = conditionAt(rule.condition, target.path);
  if (node === null || node.kind === "group") return null;
  const select: EditorSelection = { kind: "condition", ruleId, path: target.path };
  if (target.kind === "left") {
    return {
      action: {
        type: "replaceCondition",
        ruleId,
        path: target.path,
        condition: withLeft(node, picked.choice, picked.isBoolean),
      },
      select,
    };
  }
  if (node.kind !== "comparison") return null;
  return {
    action: {
      type: "replaceCondition",
      ruleId,
      path: target.path,
      condition: withRightObservation(node, picked.choice),
    },
    select,
  };
}

export function EditorAside({ view, selection, dispatch, onSelect }: AsideProps) {
  const { t, i18n } = useLingui();
  const toParams = () => onSelect(PARAMS_SELECTION);
  const rule = selection.kind === "params" ? null : findRule(view, selection.ruleId);
  const where =
    rule === null ? null : (
      <span className="text-muted-foreground text-label truncate">{ruleName(i18n, rule)}</span>
    );
  // 右栏随页面滚动钉在页头下方；面板高度封顶，超出时面板体内滚动（标题栏不动）
  const className = "sticky top-16 max-h-[calc(100dvh-8rem)]";
  const bodyClassName = "min-h-0 overflow-y-auto";

  if (selection.kind === "condition" && rule !== null) {
    const node = conditionAt(rule.condition, selection.path);
    if (node !== null && node.kind !== "group") {
      return (
        <Panel
          title={t`Condition`}
          actions={
            <>
              {where}
              <CloseButton onClick={toParams} />
            </>
          }
          className={className}
          bodyClassName={bodyClassName}
        >
          <ConditionPanel
            rule={rule}
            node={node}
            dispatch={dispatch}
            onPick={(target) => onSelect({ kind: "pick", ruleId: rule.id, target })}
          />
        </Panel>
      );
    }
  }
  if (selection.kind === "pick" && rule !== null) {
    const { target } = selection;
    return (
      <Panel
        title={target.kind === "add" ? t`Add condition` : t`Choose an observation`}
        actions={
          <>
            {where}
            <CloseButton onClick={toParams} />
          </>
        }
        flush
        className={className}
        bodyClassName="min-h-0"
      >
        <ObservationPicker
          observations={view.observations}
          numericOnly={target.kind === "right"}
          onPick={(picked) => {
            const applied = applyPick(i18n, view, rule, target, picked);
            if (applied === null) return;
            dispatch(applied.action);
            onSelect(applied.select);
          }}
        />
      </Panel>
    );
  }
  if (selection.kind === "action" && rule !== null) {
    return (
      <Panel
        title={t`Action`}
        actions={
          <>
            {where}
            <CloseButton onClick={toParams} />
          </>
        }
        className={className}
        bodyClassName={bodyClassName}
      >
        <ActionPanel rule={rule} entryIds={view.entryIds} dispatch={dispatch} />
      </Panel>
    );
  }
  const errorOf = (parameterId: string) => {
    const issue = view.issues.find(
      ({ target }) => target.kind === "parameter" && target.parameterId === parameterId,
    );
    return issue === undefined ? null : issueText(i18n, issue);
  };
  return (
    <Panel
      title={t`Parameters`}
      actions={<span className="text-muted-foreground text-label">{view.parameters.length}</span>}
      className={className}
      bodyClassName={bodyClassName}
      data-testid="rule-aside-parameters"
    >
      <ParametersPanel parameters={view.parameters} errorOf={errorOf} dispatch={dispatch} />
    </Panel>
  );
}
