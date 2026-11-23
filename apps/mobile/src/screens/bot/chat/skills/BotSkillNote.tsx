// 自写 skill 回执行（SIGLA-2496，ADR-0307 §8；同 web SIGLA-2489，形态照记忆行 `BotMemoryNote`）：bot 当场写完的 skill（`save_skill` 的 `saved`）不出确认卡，在
// 那条回答里出一行灰字。读模型 `skillWriteNotesOf`（`@sigla/bot`）。
// - 可撤销（`live`）：Saved / Updated skill · name vN — changeNote，修改附字段 diff 摘要；`Undo` · `View` · `Run it on a schedule`；
//   撤销后整行换成结果说明。
// - 已被改过（`changed`）：`Changed since` + `View history`，不再给撤销。
// 视觉以设计稿票为准（文字是草稿）。
import { Pressable, Text, View } from "react-native";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { SkillFieldChangeView, SkillWriteNote } from "@sigla/skills";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Icon, Spinner } from "../../../../ui";
import { scheduleSkillParams } from "../../scheduleSkill";

/** 回执行的撤销在途 / 发起（整条线程一个撤销 mutation，按审批 id 认行）。 */
export interface SkillWriteUndo {
  /** 正在撤销的那张审批；没有 → null。 */
  readonly approvalId: string | null;
  readonly onUndo: (approvalId: string) => void;
}

export function BotSkillNotes({
  notes,
  undo,
}: {
  readonly notes: readonly SkillWriteNote[];
  readonly undo: SkillWriteUndo;
}) {
  if (notes.length === 0) return null;
  return (
    <View className="gap-[6px]">
      {notes.map((note) => (
        <BotSkillNote key={note.toolCallId} note={note} undo={undo} />
      ))}
    </View>
  );
}

function useFieldLabel(): (change: SkillFieldChangeView) => string {
  const { t } = useLingui();
  return (change) => {
    switch (change.field) {
      case "name":
        return t({ message: "Name", context: "bot-skill-field" });
      case "title":
        return t({ message: "Title", context: "bot-skill-field" });
      case "description":
        return t({ message: "Description", context: "bot-skill-field" });
      case "body":
        return t({ message: "Instructions", context: "bot-skill-field" });
      case "reference":
        return change.path ?? t({ message: "Reference", context: "bot-skill-field" });
      case "requiredConnections":
        return t({ message: "Required connections", context: "bot-skill-field" });
    }
  };
}

function BotSkillNote({
  note,
  undo,
}: {
  readonly note: SkillWriteNote;
  readonly undo: SkillWriteUndo;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const router = useRouter();
  const fieldLabel = useFieldLabel();
  const { change } = note;
  const testID = `bot-skill-note-${note.approvalId}`;
  const name = change.name;

  if (note.state === "undone") {
    const parent = String(change.parentVersion ?? change.version);
    return (
      <Text testID={testID} className="py-[2px] text-label text-text-3">
        {change.kind === "created"
          ? i18n._(msg({ message: `Undone. Skill “${name}” deleted.` }))
          : i18n._(msg({ message: `Undone. “${name}” is back to v${parent}.` }))}
      </Text>
    );
  }

  const version = String(change.version);
  const title =
    change.kind === "created"
      ? i18n._(msg({ message: `Saved skill · ${name} v${version}` }))
      : i18n._(msg({ message: `Updated skill · ${name} v${version}` }));
  // 字段 diff 摘要：文字字段带增删行数（正文 +2 −1），名字 / 需要的连接只列名
  const fields = change.fields
    .map((field) =>
      field.added + field.removed === 0
        ? fieldLabel(field)
        : `${fieldLabel(field)} +${String(field.added)} −${String(field.removed)}`,
    )
    .join(" · ");
  const open = (history: boolean) =>
    router.push({
      pathname: "/bot-skill",
      params: { skill: change.skillId, ...(history ? { tab: "history" } : {}) },
    });
  const action = (label: string, suffix: string, onPress: () => void) => (
    <Pressable
      testID={`${testID}-${suffix}`}
      accessibilityRole="link"
      hitSlop={8}
      onPress={onPress}
    >
      <Text className="text-label font-semibold text-foreground">{label}</Text>
    </Pressable>
  );
  const undoing = undo.approvalId === note.approvalId;

  return (
    <View testID={testID} className="flex-row items-start gap-[8px] py-[2px]">
      <Icon name="checkmark-circle" size={15} color={colors.text3} />
      <View className="min-w-0 flex-1 gap-[4px]">
        <Text className="text-label text-muted-foreground">{title}</Text>
        <Text selectable className="text-label text-foreground">{`— ${change.changeNote}`}</Text>
        {fields !== "" && <Text className="text-label text-text-3">{fields}</Text>}
        {note.state === "live" ? (
          <View className="flex-row flex-wrap items-center gap-x-[14px] gap-y-[4px]">
            {undoing ? (
              <Spinner tone="neutral" accessibilityLabel={t`Undoing`} />
            ) : (
              <Pressable
                testID={`${testID}-undo`}
                accessibilityRole="button"
                hitSlop={8}
                disabled={undo.approvalId !== null}
                onPress={() => undo.onUndo(note.approvalId)}
              >
                <Text className="text-label font-semibold text-foreground">{t`Undo`}</Text>
              </Pressable>
            )}
            {action(t({ message: "View", context: "bot-skill-note" }), "view", () => open(false))}
            {/* 「定期执行」（ADR-0307 §9.5 / ADR-0370 §6）：本线程预填 task 文案并点名这份 skill，所有者补时间后发送 */}
            {action(t`Run it on a schedule`, "schedule", () =>
              router.setParams(
                scheduleSkillParams(i18n, {
                  label: name,
                }),
              ),
            )}
          </View>
        ) : (
          <View className="flex-row flex-wrap items-center gap-x-[8px]">
            <Text className="text-label text-muted-foreground">{t`Changed since`}</Text>
            {action(t`View history`, "history", () => open(true))}
          </View>
        )}
      </View>
    </View>
  );
}
