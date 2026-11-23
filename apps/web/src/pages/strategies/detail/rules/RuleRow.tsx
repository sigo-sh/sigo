// 编辑页的一条规则（SIG-210）：拖动手柄 · 序号 · 名字（直接改）· 条件 · Then（动作摘要 + Edit）· 开关（关掉压暗、不挪位）· ⋯（上移 /
// 下移 / 删除，键盘也能排序）。保存失败过时出问题的规则左缘画 destructive 竖条。
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { ArrowDown, ArrowUp, GripVertical, MoreHorizontal, Trash2 } from "lucide-react";

import type { ConditionPath, RuleEditorAction, RuleItemView } from "@sigla/strategy";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { Input } from "@sigla/uikit/ui/input";
import { Switch } from "@sigla/uikit/ui/switch";

import { ConditionRows } from "./ConditionRows";
import type { PickTarget } from "./editorSelection";
import { issueText, ruleName } from "./ruleCopy";
import { actionParts } from "./ruleSentence";
import { SentenceParts } from "./SentenceView";

export interface RuleRowProps {
  readonly rule: RuleItemView;
  /** 组内规则数（上移 / 下移的边界）。 */
  readonly count: number;
  readonly entryIds: readonly string[];
  readonly selectedPath: ConditionPath | null;
  readonly actionSelected: boolean;
  readonly showIssues: boolean;
  readonly dispatch: (action: RuleEditorAction) => void;
  readonly onSelectCondition: (path: ConditionPath) => void;
  readonly onPick: (target: PickTarget) => void;
  readonly onEditAction: () => void;
}

/** 名字离开输入框再写进草稿：context 会去掉首尾空格，逐字写会吞掉正在打的空格。 */
function RuleNameInput({ rule, dispatch }: Pick<RuleRowProps, "rule" | "dispatch">) {
  const { t, i18n } = useLingui();
  const commit = (value: string) => {
    if (value.trim() !== (rule.name ?? ""))
      dispatch({ type: "renameRule", ruleId: rule.id, name: value });
  };
  return (
    <Input
      key={rule.name ?? ""}
      variant="bare"
      size="sm"
      className="text-body font-semibold"
      defaultValue={rule.name ?? ""}
      placeholder={ruleName(i18n, { name: null, index: rule.index })}
      aria-label={t`Rule name`}
      autoComplete="off"
      onBlur={(event) => commit(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
      data-testid="rule-name"
    />
  );
}

function RuleMenu({ rule, count, dispatch }: Pick<RuleRowProps, "rule" | "count" | "dispatch">) {
  const { t, i18n } = useLingui();
  const name = ruleName(i18n, rule);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="small"
          iconOnly
          aria-label={i18n._(msg({ message: `More for ${ph({ name })}` }))}
          title={t`More`}
          data-testid="rule-menu"
        >
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuGroup>
          <DropdownMenuItem
            disabled={rule.index === 0}
            onSelect={() =>
              dispatch({ type: "moveRule", ruleId: rule.id, toIndex: rule.index - 1 })
            }
          >
            <ArrowUp aria-hidden="true" />
            {t`Move up`}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={rule.index >= count - 1}
            onSelect={() =>
              dispatch({ type: "moveRule", ruleId: rule.id, toIndex: rule.index + 1 })
            }
          >
            <ArrowDown aria-hidden="true" />
            {t`Move down`}
          </DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => dispatch({ type: "removeRule", ruleId: rule.id })}
            data-testid="rule-delete"
          >
            <Trash2 aria-hidden="true" />
            {t`Delete`}
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ThenRow({
  rule,
  entryIds,
  actionSelected,
  showIssues,
  onEditAction,
}: Pick<RuleRowProps, "rule" | "entryIds" | "actionSelected" | "showIssues" | "onEditAction">) {
  const { t, i18n } = useLingui();
  const parts = actionParts(i18n, rule.action, entryIds);
  const issues = showIssues
    ? rule.issues.filter((issue) => issue.target.kind === "rule" && issue.target.area === "action")
    : [];
  const name = ruleName(i18n, rule);
  return (
    <div className="flex flex-col gap-0.5">
      <div
        className={cn(
          "rounded-control text-body -mx-1 flex min-w-0 items-center gap-1.5 px-1 py-0.5",
          actionSelected && "bg-fill",
        )}
      >
        <span className="text-muted-foreground w-10 shrink-0">
          {t({ message: "Then", context: "rule" })}
        </span>
        <span className="min-w-0 flex-1">
          {parts.length === 0 ? (
            <span className="text-muted-foreground">{t`No action yet`}</span>
          ) : (
            <SentenceParts parts={parts} />
          )}
        </span>
        <Button
          variant="secondary"
          size="small"
          aria-label={i18n._(msg({ message: `Edit the action of ${ph({ name })}` }))}
          onClick={onEditAction}
          data-testid="rule-action-edit"
        >
          {t({ message: "Edit", context: "rule-action" })}
        </Button>
      </div>
      {issues.length === 0 ? null : (
        <span className="text-destructive text-label pl-11">
          {issues.length === 1
            ? issueText(i18n, issues[0]!)
            : t`Fix the marked fields in the action`}
        </span>
      )}
    </div>
  );
}

export function RuleRow(props: RuleRowProps) {
  const { t, i18n } = useLingui();
  const { rule, dispatch, showIssues } = props;
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: rule.id });
  const name = ruleName(i18n, rule);
  const flagged = showIssues && rule.issues.length > 0;
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "bg-card border-border relative flex gap-2 border-b py-3 pr-3 pl-1 last:border-b-0",
        isDragging && "shadow-overlay z-10",
      )}
      aria-label={rule.enabled ? name : i18n._(msg({ message: `${ph({ name })}, off` }))}
      data-testid="rule-row"
    >
      {flagged ? (
        <span
          aria-hidden="true"
          className="bg-destructive absolute inset-y-2 left-0 w-0.5 rounded-full"
        />
      ) : null}
      <Button
        ref={setActivatorNodeRef}
        variant="ghost"
        size="small"
        iconOnly
        className="text-muted-foreground cursor-grab touch-none"
        aria-label={i18n._(msg({ message: `Drag to reorder ${ph({ name })}` }))}
        title={t`Drag to reorder`}
        {...attributes}
        {...listeners}
        data-testid="rule-drag-handle"
      >
        <GripVertical aria-hidden="true" />
      </Button>
      <span
        className="text-muted-foreground text-label w-4 shrink-0 pt-1 tabular-nums"
        aria-hidden="true"
      >
        {rule.index + 1}
      </span>
      <div className={cn("flex min-w-0 flex-1 flex-col gap-2", !rule.enabled && "opacity-50")}>
        <RuleNameInput rule={rule} dispatch={dispatch} />
        <ConditionRows
          rule={rule}
          selectedPath={props.selectedPath}
          showIssues={showIssues}
          dispatch={dispatch}
          onSelect={props.onSelectCondition}
          onPick={props.onPick}
        />
        <ThenRow
          rule={rule}
          entryIds={props.entryIds}
          actionSelected={props.actionSelected}
          showIssues={showIssues}
          onEditAction={props.onEditAction}
        />
      </div>
      <div className="flex shrink-0 items-start gap-1 pt-0.5">
        <Switch
          size="md"
          checked={rule.enabled}
          aria-label={i18n._(msg({ message: `Turn ${ph({ name })} on or off` }))}
          onCheckedChange={(enabled) => dispatch({ type: "toggleRule", ruleId: rule.id, enabled })}
          data-testid="rule-toggle"
        />
        <RuleMenu rule={rule} count={props.count} dispatch={dispatch} />
      </div>
    </li>
  );
}
