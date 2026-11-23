// 记忆行（SIGLA-2024，稿 `mobile-bot-chat` memory=saved / mixed / edge）：bot 当场写进画像（`save_profile_entry` /
// `retire_profile_entry` 的 `saved` / `not_saved`）不出确认卡，在那条回答里出一行灰字。读模型 `profileMemoryNotesOf`（`@sigla/bot`，与 web 同一份）。
// - 可撤销（`live`）：标题 + 正文（替换 = 旧正文划线、新正文在下）+ 右侧 `Undo`；撤销后整行换成结果说明。
// - 已被改过（`changed`）：`Changed since · View in Profile`，不再给撤销。
// - 没写成：`Couldn’t remember this`；写满另给 `Your profile is full. Remove something to make room.` + 右侧 `Review`。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import type { ProfileMemoryNote } from "@sigla/bot";
import { profileMemoryNoteView } from "@sigla/bot/shell";

import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { Icon, Spinner } from "../../../../ui";

/** 记忆行的撤销在途 / 发起（整条线程一个撤销 mutation，按审批 id 认行）。 */
export interface MemoryUndo {
  /** 正在撤销的那张审批；没有 → null。 */
  readonly approvalId: string | null;
  readonly onUndo: (approvalId: string) => void;
}

export function BotMemoryNotes({
  notes,
  undo,
  onOpenProfile,
}: {
  readonly notes: readonly ProfileMemoryNote[];
  readonly undo: MemoryUndo;
  /** `View in Profile` / `Review`：去画像页。 */
  readonly onOpenProfile: () => void;
}) {
  if (notes.length === 0) return null;
  return (
    <View className="gap-[6px]">
      {notes.map((note) => (
        <BotMemoryNote
          key={note.toolCallId}
          note={note}
          undo={undo}
          onOpenProfile={onOpenProfile}
        />
      ))}
    </View>
  );
}

function BotMemoryNote({
  note,
  undo,
  onOpenProfile,
}: {
  readonly note: ProfileMemoryNote;
  readonly undo: MemoryUndo;
  readonly onOpenProfile: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const testID = `bot-memory-note-${note.approvalId}`;

  if (note.kind !== "not_remembered" && note.state === "undone") {
    const before = note.before ?? "";
    return (
      <Text testID={testID} className="py-[2px] text-label text-text-3">
        {note.kind === "remembered"
          ? t`Undone. Removed from your profile.`
          : note.kind === "updated"
            ? i18n._(msg({ message: `Undone. Back to “${ph({ before })}”.` }))
            : t`Undone. Back in your profile.`}
      </Text>
    );
  }

  const title =
    note.kind === "remembered"
      ? t`Remembered`
      : note.kind === "updated"
        ? t`Updated`
        : note.kind === "no_longer_remembered"
          ? t`No longer remembered`
          : t`Couldn’t remember this`;
  // 退役：退掉的那条划线、没有新正文；替换：旧正文划线、新正文在下（派生在 `@sigla/bot`，与 web 同一份）
  const { struck, body, changed, full, undoable } = profileMemoryNoteView(note);
  const undoing = undo.approvalId === note.approvalId;

  return (
    <View testID={testID} className="flex-row items-start gap-[8px] py-[2px]">
      <Icon
        name={note.kind === "not_remembered" ? "alert-circle-outline" : "checkmark-circle"}
        size={15}
        color={colors.text3}
      />
      <View className="min-w-0 flex-1 gap-[2px]">
        <Text className="text-label text-muted-foreground">{title}</Text>
        {struck !== null && (
          <Text selectable className="text-label text-text-3 line-through">
            {struck}
          </Text>
        )}
        {body !== null && (
          <Text selectable className="text-label text-foreground">
            {body}
          </Text>
        )}
        {full && (
          <Text className="text-label text-muted-foreground">
            {t`Your profile is full. Remove something to make room.`}
          </Text>
        )}
        {changed && (
          <Pressable
            testID={`${testID}-profile`}
            accessibilityRole="link"
            hitSlop={8}
            onPress={onOpenProfile}
          >
            <Text className="text-label text-muted-foreground">
              <Trans>
                Changed since ·{" "}
                <Text className="font-semibold text-foreground">View in Profile</Text>
              </Trans>
            </Text>
          </Pressable>
        )}
      </View>
      {undoable &&
        (undoing ? (
          <Spinner tone="neutral" accessibilityLabel={t`Undoing`} />
        ) : (
          <Pressable
            testID={`${testID}-undo`}
            accessibilityRole="button"
            hitSlop={8}
            disabled={undo.approvalId !== null}
            onPress={() => undo.onUndo(note.approvalId)}
          >
            <Text className="pl-[8px] text-label font-semibold text-foreground">{t`Undo`}</Text>
          </Pressable>
        ))}
      {full && (
        <Pressable
          testID={`${testID}-review`}
          accessibilityRole="link"
          hitSlop={8}
          onPress={onOpenProfile}
        >
          <Text className="pl-[8px] text-label font-semibold text-foreground">
            {t({ message: "Review", context: "bot-profile-full" })}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
