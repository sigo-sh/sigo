// Skill 详情的动作区（SIGLA-2495）：导出（分享当前版本文件）、级联撤销入口、删除（系统破坏性确认，列派生自它的 skill，
// 有后代时多一个「删除并回退派生 skill」）。
import { useState } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import {
  useBotSkillRevocationPreview,
  useDeleteBotSkill,
  useExportBotSkills,
  type SkillDetail,
} from "@sigla/skills";
import { skillDisplayLabel, skillRevocationDescendants } from "@sigla/skills/shell";

import { notify } from "../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import { Button, Callout, SettingsGroup, SettingsRow, useConfirmDestructive } from "../../../ui";
import { shareSkillExport } from "./skillFiles";

export function SkillActions({
  session,
  skill,
  onRevoke,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly skill: SkillDetail;
  readonly onRevoke: () => void;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const demand = useScreenDemand();
  const exporting = useExportBotSkills(session);
  const remove = useDeleteBotSkill(session);
  const confirmDestructive = useConfirmDestructive();
  const [deleting, setDeleting] = useState(false);
  const label = skillDisplayLabel(skill);
  // 删除确认要列派生自它的 skill（§7.4）：点 Delete 才去拉
  const preview = useBotSkillRevocationPreview(
    session,
    deleting ? { kind: "skill", skillId: skill.skillId } : null,
    demand,
  );
  const descendants = skillRevocationDescendants(preview.data?.steps ?? []);
  const doDelete = (cascade: boolean) =>
    remove.mutate(
      { skillId: skill.skillId, cascade },
      {
        onSuccess: () => {
          notify(i18n._(msg({ message: `Deleted ${label}` })), "success");
          router.back();
        },
        onError: () => notify(t`Couldn’t delete this skill. Please try again.`, "error"),
      },
    );
  const confirmDelete = () => {
    const base = t`The skill and all its versions are deleted. This can’t be undone. Where bots read it or you used it in chats, it shows as “skill removed”. Replies your bots already wrote stay.`;
    const names = descendants.map((step) => step.label).join(", ");
    const derived =
      descendants.length > 0
        ? `\n\n${i18n._(msg({ message: `These skills were made from it: ${names}` }))}`
        : "";
    confirmDestructive({
      title: i18n._(msg({ message: `Delete ${label}?` })),
      message: `${base}${derived}`,
      confirmLabel: t`Delete`,
      onConfirm: () => doDelete(false),
      ...(descendants.length > 0
        ? {
            alternative: {
              label: t`Delete and roll back derived skills`,
              onPress: () => doDelete(true),
            },
          }
        : {}),
    });
  };
  return (
    <>
      <SettingsGroup>
        <SettingsRow
          testID="bot-skill-detail-export"
          label={t`Export`}
          sub={t`Share this skill’s current version as a file.`}
          chevron
          accessibilityRole="button"
          last
          onPress={() => {
            if (exporting.isPending) return;
            exporting.mutate(
              { skill: { skillId: skill.skillId, name: skill.name } },
              {
                onSuccess: (file) =>
                  void shareSkillExport(file.blob, file.fileName).then((outcome) => {
                    if (outcome.kind !== "shared") {
                      notify(t`Couldn’t export. Check your connection and try again.`, "error");
                    }
                  }),
                onError: () =>
                  notify(t`Couldn’t export. Check your connection and try again.`, "error"),
              },
            );
          }}
        />
      </SettingsGroup>
      <SettingsGroup caption={t`Danger zone`}>
        <SettingsRow
          testID="bot-skill-revoke"
          label={t`Revoke and trace descendants`}
          sub={t`Turns this skill off and rolls back skills your bots made from it.`}
          chevron
          accessibilityRole="button"
          onPress={onRevoke}
        />
        <SettingsRow
          testID="bot-skill-delete"
          label={t`Delete skill`}
          destructive
          last
          accessibilityRole="button"
          onPress={() => {
            // 先拿到后代 / Routine 列表再确认（拉取一次，之后的确认文案才完整）
            setDeleting(true);
            if (preview.data !== undefined) confirmDelete();
          }}
        />
      </SettingsGroup>
      {deleting && (
        <Callout tone="warning" testID="bot-skill-delete-panel">
          {t`Deleting this skill can’t be undone.`}
        </Callout>
      )}
      {deleting && (
        <Button
          variant="destructive"
          loading={remove.isPending || preview.isPending}
          testID="bot-skill-delete-confirm"
          onPress={confirmDelete}
        >
          {t`Delete…`}
        </Button>
      )}
    </>
  );
}
