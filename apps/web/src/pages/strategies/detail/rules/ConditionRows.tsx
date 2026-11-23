// 规则行里的条件（SIG-210）：首行「If [all / any] of these are true」切与 / 或；每个条件 = [Not] 观察点 · 比较方式 · 阈值（参数）或另一个
// 观察点 · ×，子组左缘画发丝线、自带 all / any。点观察点 = 选中这个条件，右栏显示详情；「+ Condition」在右栏打开观察点列表。
import { useLingui } from "@lingui/react/macro";
import { Plus, X } from "lucide-react";

import type {
  Comparison,
  ConditionNode,
  ConditionPath,
  RuleEditorAction,
  RuleItemView,
} from "@sigla/strategy";
import { cn } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import { Input } from "@sigla/uikit/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@sigla/uikit/ui/select";

import { conditionIssues, samePath, type PickTarget } from "./editorSelection";
import { comparisonName, issueText } from "./ruleCopy";
import { operandText } from "./ruleSentence";

const COMPARISONS: readonly Exclude<Comparison, "isTrue">[] = [
  "gt",
  "gte",
  "lt",
  "lte",
  "eq",
  "neq",
  "crossAbove",
  "crossBelow",
];

interface RowsProps {
  readonly rule: RuleItemView;
  /** 右栏正在看的条件。 */
  readonly selectedPath: ConditionPath | null;
  /** 保存失败过才在行内标红（右栏随时标）。 */
  readonly showIssues: boolean;
  readonly dispatch: (action: RuleEditorAction) => void;
  readonly onSelect: (path: ConditionPath) => void;
  readonly onPick: (target: PickTarget) => void;
}

function JoinSelect({
  value,
  onChange,
}: {
  readonly value: "and" | "or";
  readonly onChange: (join: "and" | "or") => void;
}) {
  const { t } = useLingui();
  return (
    <Select value={value} onValueChange={(next) => onChange(next === "or" ? "or" : "and")}>
      <SelectTrigger variant="filled" size="sm" className="w-auto" aria-label={t`Match all or any`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectItem value="and">{t({ message: "all", context: "condition-join" })}</SelectItem>
          <SelectItem value="or">{t({ message: "any", context: "condition-join" })}</SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

function NotBadge() {
  const { t } = useLingui();
  return <Badge variant="default">{t({ message: "Not", context: "condition" })}</Badge>;
}

function RemoveButton({ onClick }: { readonly onClick: () => void }) {
  const { t } = useLingui();
  return (
    <Button
      variant="ghost"
      size="small"
      iconOnly
      aria-label={t`Remove condition`}
      title={t`Remove`}
      onClick={onClick}
      data-testid="rule-condition-remove"
    >
      <X aria-hidden="true" />
    </Button>
  );
}

function LeafRow({
  node,
  lead,
  ...props
}: RowsProps & {
  readonly node: Exclude<ConditionNode, { kind: "group" }>;
  readonly lead: string;
}) {
  const { t, i18n } = useLingui();
  const { rule, dispatch, onSelect } = props;
  const { path } = node;
  const selected = props.selectedPath !== null && samePath(props.selectedPath, path);
  const issues = props.showIssues ? conditionIssues(rule, path) : [];
  const left = node.kind === "truth" ? node.observation : node.left;
  const rightInvalid = issues.some(
    (issue) =>
      issue.target.kind === "rule" &&
      issue.target.area === "condition" &&
      issue.target.side !== "left",
  );
  return (
    <div className="flex flex-col gap-0.5" data-testid="rule-condition-row">
      <div
        className={cn(
          "rounded-control -mx-1 flex min-w-0 flex-wrap items-center gap-1.5 px-1 py-0.5",
          selected && "bg-fill",
        )}
      >
        <span className="text-muted-foreground text-body w-10 shrink-0">{lead}</span>
        {node.negated ? <NotBadge /> : null}
        <Button
          variant="secondary"
          size="small"
          title={t`Edit condition`}
          onClick={() => onSelect(path)}
          data-testid="rule-condition-select"
        >
          {operandText(i18n, left)}
        </Button>
        {node.kind === "truth" ? (
          <span className="text-muted-foreground text-body">{comparisonName(i18n, "isTrue")}</span>
        ) : (
          <>
            <Select
              value={node.comparison}
              onValueChange={(next) => {
                const comparison = COMPARISONS.find((value) => value === next);
                if (comparison !== undefined)
                  dispatch({ type: "setComparison", ruleId: rule.id, path, comparison });
              }}
            >
              <SelectTrigger
                variant="filled"
                size="sm"
                className="w-auto"
                aria-label={t`Comparison`}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {COMPARISONS.map((value) => (
                    <SelectItem key={value} value={value}>
                      {comparisonName(i18n, value)}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            {node.right.kind === "value" ? (
              <Input
                size="sm"
                className="w-24"
                inputMode="decimal"
                autoComplete="off"
                value={node.right.value.text}
                destructive={rightInvalid}
                aria-invalid={rightInvalid}
                aria-label={t`Value`}
                onChange={(event) =>
                  dispatch({
                    type: "setThreshold",
                    ruleId: rule.id,
                    path,
                    text: event.target.value,
                  })
                }
                data-testid="rule-condition-value"
              />
            ) : (
              <Button variant="secondary" size="small" onClick={() => onSelect(path)}>
                {operandText(i18n, node.right.operand)}
              </Button>
            )}
          </>
        )}
        <span className="flex-1" />
        <RemoveButton
          onClick={() => dispatch({ type: "removeCondition", ruleId: rule.id, path })}
        />
      </div>
      {issues.map((issue) => (
        <span
          key={`${issue.code}:${issue.path.join(".")}`}
          className="text-destructive text-label pl-11"
        >
          {issueText(i18n, issue)}
        </span>
      ))}
    </div>
  );
}

function AddConditionButton({ onClick }: { readonly onClick: () => void }) {
  const { t } = useLingui();
  return (
    <Button
      variant="ghost"
      size="small"
      className="self-start"
      leftIcon={<Plus aria-hidden="true" />}
      onClick={onClick}
      data-testid="rule-condition-add"
    >
      {t`Condition`}
    </Button>
  );
}

function GroupRows({
  node,
  lead,
  ...props
}: RowsProps & {
  readonly node: Extract<ConditionNode, { kind: "group" }>;
  readonly lead: string;
}) {
  const { t } = useLingui();
  const { rule, dispatch } = props;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5">
        <span className="text-muted-foreground text-body w-10 shrink-0">{lead}</span>
        {node.negated ? <NotBadge /> : null}
        <JoinSelect
          value={node.join}
          onChange={(join) => dispatch({ type: "setJoin", ruleId: rule.id, path: node.path, join })}
        />
        <span className="text-muted-foreground text-body">{t`of these`}</span>
        <span className="flex-1" />
        <RemoveButton
          onClick={() => dispatch({ type: "removeCondition", ruleId: rule.id, path: node.path })}
        />
      </div>
      <div className="border-border ml-11 flex flex-col gap-1 border-l-2 pl-3">
        <ChildRows {...props} group={node} />
        <AddConditionButton onClick={() => props.onPick({ kind: "add", into: node.path })} />
      </div>
    </div>
  );
}

function ChildRows({
  group,
  ...props
}: RowsProps & { readonly group: Extract<ConditionNode, { kind: "group" }> }) {
  const { t } = useLingui();
  const join =
    group.join === "and"
      ? t({ message: "and", context: "condition-join" })
      : t({ message: "or", context: "condition-join" });
  return (
    <>
      {group.children.map((child, index) => {
        const lead = index === 0 ? "" : join;
        return child.kind === "group" ? (
          <GroupRows key={child.path.join(".")} {...props} node={child} lead={lead} />
        ) : (
          <LeafRow key={child.path.join(".")} {...props} node={child} lead={lead} />
        );
      })}
    </>
  );
}

export function ConditionRows(props: RowsProps) {
  const { t } = useLingui();
  const { rule, dispatch } = props;
  const root = rule.condition;
  const ifWord = t({ message: "If", context: "rule" });
  const add = () => props.onPick({ kind: "add" });
  if (root === null || (root.kind === "group" && !root.negated && root.children.length === 0)) {
    return (
      <div className="flex flex-col gap-1">
        <span className="text-muted-foreground text-body">{t`No conditions yet`}</span>
        <AddConditionButton onClick={add} />
      </div>
    );
  }
  if (root.kind === "group" && !root.negated) {
    return (
      <div className="flex flex-col gap-1">
        <div className="text-body flex items-center gap-1.5">
          <span className="text-muted-foreground w-10 shrink-0">{ifWord}</span>
          <JoinSelect
            value={root.join}
            onChange={(join) =>
              dispatch({ type: "setJoin", ruleId: rule.id, path: root.path, join })
            }
          />
          <span className="text-muted-foreground">{t`of these are true`}</span>
        </div>
        <div className="flex flex-col gap-1">
          <ChildRows {...props} group={root} />
        </div>
        <AddConditionButton onClick={add} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      {root.kind === "group" ? (
        <GroupRows {...props} node={root} lead={ifWord} />
      ) : (
        <LeafRow {...props} node={root} lead={ifWord} />
      )}
      <AddConditionButton onClick={add} />
    </div>
  );
}
