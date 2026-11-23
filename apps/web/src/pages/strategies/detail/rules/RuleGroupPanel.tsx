// 编辑页的一组规则（SIG-210）：uikit Panel，标题 = 组名，右上 Add rule；组内按优先级从上往下，拖动手柄排序（键盘走 ⋯ 菜单的上移 /
// 下移，dnd-kit 的键盘传感器也能用空格拿起、方向键移动）。
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { useLingui } from "@lingui/react/macro";
import { Plus } from "lucide-react";

import type { RuleGroupView } from "@sigla/strategy";
import { Panel } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";

import type { EditorSelection } from "./editorSelection";
import { groupName, issueText } from "./ruleCopy";
import { RuleRow, type RuleRowProps } from "./RuleRow";

type SharedRowProps = Pick<RuleRowProps, "entryIds" | "showIssues" | "dispatch">;

export function RuleGroupPanel({
  group,
  selection,
  onSelect,
  ...shared
}: SharedRowProps & {
  readonly group: RuleGroupView;
  readonly selection: EditorSelection;
  readonly onSelect: (selection: EditorSelection) => void;
}) {
  const { t, i18n } = useLingui();
  const { dispatch } = shared;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over === null || active.id === over.id) return;
    const toIndex = group.rules.findIndex((rule) => rule.id === over.id);
    if (toIndex >= 0) dispatch({ type: "moveRule", ruleId: String(active.id), toIndex });
  };
  const groupIssues = shared.showIssues ? group.issues : [];
  return (
    <Panel
      title={groupName(i18n, group.group)}
      actions={
        <>
          <span className="text-muted-foreground text-label">{t`First match runs`}</span>
          <Button
            variant="ghost"
            size="small"
            leftIcon={<Plus aria-hidden="true" />}
            onClick={() => dispatch({ type: "addRule", group: group.group })}
            data-testid={`rule-add-${group.group}`}
          >
            {t`Add rule`}
          </Button>
        </>
      }
      flush
      data-testid={`rule-group-${group.group}`}
    >
      {groupIssues.map((issue) => (
        <span key={issue.code} className="text-destructive text-label px-panel-p pt-2">
          {issueText(i18n, issue)}
        </span>
      ))}
      {group.rules.length === 0 ? (
        <span className="text-muted-foreground text-body p-panel-p">{t`No rules yet`}</span>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[restrictToVerticalAxis, restrictToParentElement]}
          onDragEnd={onDragEnd}
        >
          <SortableContext
            items={group.rules.map((rule) => rule.id)}
            strategy={verticalListSortingStrategy}
          >
            <ol className="m-0 flex list-none flex-col p-0">
              {group.rules.map((rule) => (
                <RuleRow
                  key={rule.id}
                  {...shared}
                  rule={rule}
                  count={group.rules.length}
                  selectedPath={
                    selection.kind === "condition" && selection.ruleId === rule.id
                      ? selection.path
                      : null
                  }
                  actionSelected={selection.kind === "action" && selection.ruleId === rule.id}
                  onSelectCondition={(path) =>
                    onSelect({ kind: "condition", ruleId: rule.id, path })
                  }
                  onPick={(target) => onSelect({ kind: "pick", ruleId: rule.id, target })}
                  onEditAction={() => onSelect({ kind: "action", ruleId: rule.id })}
                />
              ))}
            </ol>
          </SortableContext>
        </DndContext>
      )}
    </Panel>
  );
}
