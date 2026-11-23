// 画像条目 sheet（SIGLA-1658 → SIGLA-2024，稿 `mobile-bot-profile-sheet-entry` / `mobile-bot-profile-sheet-delete`）：顶栏「标题 / Save」（取消 = 下拉 / 点遮罩），
// 正文 1~280 字（上限与服务端同源，`@sigla/bot`）；编辑态另给来源（怎么存进来的 · 哪个 bot · 时间）+ 「See original message」跳回原话 +
// 「Remove from profile」（系统破坏性确认：只停读画像，过往对话与摘要不动，要抹掉得用 Bot 设置里的 Delete all Bot data）。
// 用户手写或改写的条目一律记为「来自你」。本件只是 body：承载它的原生 sheet 归画像页（ADR-0233），结局经 `onDone` 交回——跳回原话由持有者在
// 原生关闭完成后导航。
import { useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  useAddProfileEntry,
  useDeleteProfileEntry,
  useUpdateProfileEntry,
  type BotMessageFocus,
  type ProfileEntryView,
} from "@sigla/bot";
import {
  BotProfileError,
  PROFILE_ENTRY_MAX_LENGTH,
  PROFILE_MAX_ENTRIES,
  profileEntrySourceMessage,
} from "@sigla/bot/shell";

import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import {
  Button,
  Card,
  FieldError,
  SettingsRow,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  TextareaField,
  useConfirmDestructive,
} from "../../../ui";
import { useProfileEntryCopy } from "./profileEntryCopy";

/** 条目 sheet 的结局：存好 / 删掉 → `done`；点「See original message」→ `jump`（持有者关完 sheet 再进对话）。 */
export type ProfileEntrySheetResult =
  { readonly kind: "done" } | { readonly kind: "jump"; readonly focus: BotMessageFocus };

const DONE: ProfileEntrySheetResult = { kind: "done" };

function useProfileFailureMessage(): (error: unknown) => string {
  const { t, i18n } = useLingui();
  return (error) => {
    const failure = error instanceof BotProfileError ? error.failure : "unknown";
    switch (failure) {
      case "profile_full":
        return i18n._(
          msg({
            message: `Your profile is full (${ph({ limit: PROFILE_MAX_ENTRIES })} entries). Remove one first.`,
          }),
        );
      case "entry_not_found":
        return t`This entry no longer exists.`;
      case "validation_error":
        return i18n._(
          msg({ message: `Write 1 to ${ph({ max: PROFILE_ENTRY_MAX_LENGTH })} characters.` }),
        );
      case "session_invalid":
        return t`Your sign-in has expired. Sign in again to continue.`;
      // 撤销专用的失败码（SIGLA-2022），增改删不会出现
      case "approval_not_found":
      case "entry_changed":
      case "already_undone":
      case "unknown":
        return t`Couldn’t reach Bot. Check your connection and try again.`;
    }
  };
}

export function ProfileEntrySheet({
  session,
  entry,
  onDone,
}: {
  session: UserSessionMetadata;
  /** 不传 = 新增。 */
  entry?: ProfileEntryView;
  /** 结局：持有者确认并关闭（恰好一次）。 */
  onDone: (result: ProfileEntrySheetResult) => void;
}) {
  const { t } = useLingui();
  const { height } = useWindowDimensions();
  const failureMessage = useProfileFailureMessage();
  const confirmDestructive = useConfirmDestructive();
  const copyOf = useProfileEntryCopy();
  const add = useAddProfileEntry(session);
  const update = useUpdateProfileEntry(session);
  const remove = useDeleteProfileEntry(session);
  const [body, setBody] = useState(entry?.body ?? "");

  const trimmed = body.trim();
  const saving = add.isPending || update.isPending;
  const error = add.error ?? update.error ?? remove.error;
  const jump = entry === undefined ? null : profileEntrySourceMessage(entry);
  const source = entry === undefined ? null : copyOf(entry);

  const submit = () => {
    if (trimmed === "" || saving) return;
    if (entry === undefined) add.mutate(trimmed, { onSuccess: () => onDone(DONE) });
    else if (trimmed === entry.body) onDone(DONE);
    else
      update.mutate({ entryId: entry.entryId, body: trimmed }, { onSuccess: () => onDone(DONE) });
  };

  const askRemove = (target: ProfileEntryView) =>
    confirmDestructive({
      message: t`Your bots will stop reading this from your profile. Past conversations and their summaries aren’t changed, so a bot could still come across it there. To erase those too, use Delete all Bot data in Bot settings.`,
      confirmLabel: t`Remove from profile`,
      onConfirm: () => remove.mutate(target.entryId, { onSuccess: () => onDone(DONE) }),
    });

  return (
    <View testID="bot-profile-sheet">
      <SheetHeader
        title={entry === undefined ? t`Add to profile` : t`Edit entry`}
        done={{
          label: entry === undefined ? t`Add` : t`Save`,
          onPress: submit,
          testID: "bot-profile-submit",
        }}
        doneDisabled={trimmed === "" || saving || remove.isPending}
      />
      <SheetScrollView
        underHeader
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-4 px-5 pb-6 pt-[12px]"
      >
        <TextareaField
          testID="bot-profile-body"
          label={
            entry === undefined
              ? t`Something every bot should know about you`
              : t({ message: "Entry", context: "profile-entry" })
          }
          placeholder={t`For example: I mostly trade BTC and ETH perps and keep leverage under 5x.`}
          value={body}
          onChangeText={setBody}
          maxLength={PROFILE_ENTRY_MAX_LENGTH}
        />
        {error != null && <FieldError>{failureMessage(error)}</FieldError>}
        {entry !== undefined && source !== null && (
          <>
            <Card pad="none" className="overflow-hidden">
              <SettingsRow
                testID="bot-profile-source"
                label={source.sourceTitle}
                sub={source.sourceSub}
                last={jump === null}
              />
              {jump !== null && (
                <SettingsRow
                  testID="bot-profile-see-message"
                  label={t`See original message`}
                  chevron
                  last
                  accessibilityRole="button"
                  onPress={() => onDone({ kind: "jump", focus: jump })}
                />
              )}
            </Card>
            <Button
              testID="bot-profile-remove"
              variant="destructive"
              full
              loading={remove.isPending}
              disabled={saving}
              onPress={() => askRemove(entry)}
            >
              {t`Remove from profile`}
            </Button>
          </>
        )}
      </SheetScrollView>
    </View>
  );
}
