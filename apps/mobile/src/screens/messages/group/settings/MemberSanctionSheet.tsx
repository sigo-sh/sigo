// 成员处置确认 sheet（SIGLA-2334，稿 `mobile-group-settings-member-sheet-action`）：Mute / Remove / Ban。
// 表单 sheet 形态（左 Cancel / 标题 / 右确认）：说明一句 + 禁言时长五档（moderator 无 28 天）+ Reason 收成一行，
// 点开叠放 `ChoiceSheet` 选 6 个原因；选 Something else 时 sheet 内补说明（≤ 500 字，服务端口径）。
// 成员页与举报详情共用；持有者用 `useSheetWith<MemberSanctionSubject>()`，处置成功 = confirmed。
import { useState } from "react";
import { Text, useWindowDimensions, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  useDurationLabel,
  useReasonLabel,
  type GroupActionError,
  type GroupRole,
  type ReportReason,
} from "@sigla/social";
import { groupMuteDurationsOf, REPORT_REASONS } from "@sigla/social/shell";

import { notify } from "../../../../platform/feedback/feedback";
import {
  ChoiceSheet,
  SettingsGroup,
  SettingsRow,
  Sheet,
  sheetBodyListMaxHeight,
  SheetHeader,
  SheetScrollView,
  TextareaField,
  useSheet,
  type SubjectSheet,
} from "../../../../ui";
import { RadioRows } from "./groupSettingsFrame";

export interface MemberSanctionSubject {
  readonly action: "mute" | "kick" | "ban";
  readonly userId: string;
  /** `@sam_o`；没有用户名时退回显示名。 */
  readonly handle: string;
  /** 默认原因（举报详情带举报最多的那类，成员页默认 Spam）。 */
  readonly reason: ReportReason;
}

export interface MemberSanctionOptions {
  readonly reason: ReportReason;
  readonly durationSeconds?: number;
  readonly detail?: string;
}

/** 处置说明的上限（服务端 `moderationDetailSchema` 500 字）。 */
const DETAIL_MAX_LENGTH = 500;
const DEFAULT_MUTE_SECONDS = 86_400;

export function MemberSanctionSheet({
  sheet,
  actorRole,
  privateGroup,
  onSubmit,
}: {
  readonly sheet: SubjectSheet<MemberSanctionSubject, void>;
  readonly actorRole: GroupRole;
  readonly privateGroup: boolean;
  readonly onSubmit: (
    subject: MemberSanctionSubject,
    options: MemberSanctionOptions,
  ) => Promise<GroupActionError | null>;
}) {
  return (
    <Sheet controller={sheet.controller} testID="group-member-sanction-sheet">
      {sheet.subject !== null && (
        <SanctionBody
          key={`${sheet.subject.action}:${sheet.subject.userId}`}
          subject={sheet.subject}
          actorRole={actorRole}
          privateGroup={privateGroup}
          onCancel={sheet.controller.cancel}
          onDone={() => sheet.controller.confirm()}
          onSubmit={onSubmit}
        />
      )}
    </Sheet>
  );
}

function SanctionBody({
  subject,
  actorRole,
  privateGroup,
  onCancel,
  onDone,
  onSubmit,
}: {
  readonly subject: MemberSanctionSubject;
  readonly actorRole: GroupRole;
  readonly privateGroup: boolean;
  readonly onCancel: () => void;
  readonly onDone: () => void;
  readonly onSubmit: (
    subject: MemberSanctionSubject,
    options: MemberSanctionOptions,
  ) => Promise<GroupActionError | null>;
}) {
  const { t, i18n } = useLingui();
  const { height } = useWindowDimensions();
  const reasonLabel = useReasonLabel();
  const durationLabel = useDurationLabel();
  const reasonSheet = useSheet<ReportReason>();
  const durations = groupMuteDurationsOf(actorRole);
  const [duration, setDuration] = useState(DEFAULT_MUTE_SECONDS);
  const [reason, setReason] = useState<ReportReason>(subject.reason);
  const [detail, setDetail] = useState("");
  const [pending, setPending] = useState(false);
  const handle = subject.handle;
  const copy =
    subject.action === "mute"
      ? {
          title: i18n._(msg({ message: `Mute ${ph({ handle })}` })),
          body: t`They can still read the group but can’t post or react until the mute ends. They’ll see the reason and can appeal.`,
          done: t`Mute`,
        }
      : subject.action === "kick"
        ? {
            title: i18n._(msg({ message: `Remove ${ph({ handle })}` })),
            body: privateGroup
              ? t`They leave the group now. They can rejoin later with a new invite link. They’ll see the reason and can appeal.`
              : t`They leave the group now. They can join again later. They’ll see the reason and can appeal.`,
            done: t`Remove`,
          }
        : {
            title: i18n._(msg({ message: `Ban ${ph({ handle })}` })),
            body: t`They’re removed and can’t rejoin or open this group. They’ll see the reason and can appeal. You can unban them in Members.`,
            done: t`Ban`,
          };
  const needsDetail = reason === "other" && detail.trim() === "";
  const submit = async () => {
    if (pending || needsDetail) return;
    setPending(true);
    const error = await onSubmit(subject, {
      reason,
      ...(subject.action === "mute" ? { durationSeconds: duration } : {}),
      ...(reason === "other" ? { detail: detail.trim() } : {}),
    });
    setPending(false);
    if (error !== null) {
      notify(
        error === "FORBIDDEN"
          ? t`You can’t do that to this member.`
          : t`Couldn’t do that. Try again.`,
        "error",
      );
      return;
    }
    notify(
      subject.action === "mute"
        ? i18n._(msg({ message: `${ph({ handle })} is muted.` }))
        : subject.action === "kick"
          ? i18n._(msg({ message: `${ph({ handle })} was removed.` }))
          : i18n._(msg({ message: `${ph({ handle })} is banned.` })),
    );
    onDone();
  };
  return (
    <>
      <SheetHeader
        title={copy.title}
        cancel={{ label: t`Cancel`, onPress: onCancel, testID: "group-sanction-cancel" }}
        done={{
          label: copy.done,
          onPress: () => void submit(),
          testID: "group-sanction-submit",
        }}
        doneDisabled={pending || needsDetail}
      />
      <SheetScrollView
        style={{ maxHeight: sheetBodyListMaxHeight(height) }}
        contentContainerClassName="gap-[20px] px-gutter pb-[24px] pt-1"
      >
        <Text className="px-1 text-body text-muted-foreground">{copy.body}</Text>
        {subject.action === "mute" && (
          <SettingsGroup
            caption={t`Duration`}
            {...(actorRole === "moderator"
              ? { footer: t`Moderators can mute for up to 7 days.` }
              : {})}
          >
            <RadioRows<string>
              testID="group-sanction-duration"
              value={String(duration)}
              options={durations.map((seconds) => ({
                value: String(seconds),
                label: durationLabel(seconds),
              }))}
              onChange={(value) => {
                const picked = durations.find((seconds) => String(seconds) === value);
                if (picked !== undefined) setDuration(picked);
              }}
            />
          </SettingsGroup>
        )}
        <SettingsGroup footer={t`They’ll see this reason. Something else asks for a short note.`}>
          <SettingsRow
            testID="group-sanction-reason"
            label={t`Reason`}
            value={reasonLabel(reason)}
            chevron
            onPress={() => {
              void reasonSheet.present().then((outcome) => {
                if (outcome.status === "confirmed") setReason(outcome.value);
              });
            }}
          />
        </SettingsGroup>
        {reason === "other" && (
          <View>
            <TextareaField
              testID="group-sanction-detail"
              label={t`Note`}
              placeholder={t`Tell them what happened`}
              value={detail}
              maxLength={DETAIL_MAX_LENGTH}
              variant="box"
              onChangeText={setDetail}
            />
          </View>
        )}
      </SheetScrollView>
      <Sheet controller={reasonSheet} testID="group-sanction-reason-sheet">
        <ChoiceSheet
          title={t`Reason`}
          testID="group-sanction-reason-choice"
          options={REPORT_REASONS.map((value) => ({ value, label: reasonLabel(value) }))}
          value={reason}
          onSelect={(value) => reasonSheet.confirm(value)}
        />
      </Sheet>
    </>
  );
}
