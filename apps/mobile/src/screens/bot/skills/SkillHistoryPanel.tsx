// Skill 详情的 History 段（SIGLA-2495，ADR-0307 §7.1–§7.3）：版本行（vN、来源、写入者、时间、Change note、信任），点行展开 View / Compare with current /
// Restore；当前版本且父版本仍有内容时给 Undo。恢复 = 复制旧版本成新版本，先列将跳过的版本与「当前 → 目标」diff。被保留策略裁掉的版本只剩元数据。
import { useState } from "react";
import { Text, View } from "react-native";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { SkillOrigin } from "@sigla/agent-tooling";
import { formatDateTime } from "@sigla/shared-kernel";
import {
  useBotSkillVersion,
  useBotSkillVersions,
  useRestoreBotSkill,
  type SkillDetail,
  type SkillVersionContent,
  type SkillVersionSummary,
} from "@sigla/skills";
import {
  BotSkillError,
  skillReferenceFileName,
  skillRestoreSkips,
  skillUndoTarget,
} from "@sigla/skills/shell";

import { notify } from "../../../platform/feedback/feedback";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import {
  Button,
  Card,
  FieldError,
  LoadingPanel,
  SettingsGroup,
  SettingsRow,
  StatePanel,
} from "../../../ui";
import { SkillDiffView } from "../SkillDiffView";
import { skillFailureText } from "./skillCopy";

const ORIGIN_COPY: Readonly<Record<SkillOrigin, MessageDescriptor>> = {
  owner_edit: msg`Edited`,
  import: msg`Imported`,
  bot_write: msg`Written by a bot`,
  copy_official: msg`Copied from an official skill`,
  restore: msg`Restored`,
  cascade_revoke: msg`Rolled back`,
};

type Mode = "view" | "compare" | "restore";

export function SkillHistoryPanel({
  session,
  skill,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly skill: SkillDetail;
}) {
  const { t } = useLingui();
  const demand = useScreenDemand();
  const versions = useBotSkillVersions(session, skill.skillId, demand);
  const [selected, setSelected] = useState<{ version: number; mode: Mode } | null>(null);
  if (versions.data === undefined) {
    return versions.isError ? (
      <StatePanel
        testID="bot-skill-history-error"
        message={t`Couldn’t load this skill’s history. Check your connection and try again.`}
        onRetry={() => void versions.refetch()}
      />
    ) : (
      <LoadingPanel testID="bot-skill-history-loading" />
    );
  }
  const history = versions.data;
  const undoTarget = skillUndoTarget(history, skill.currentVersion);
  return (
    <View className="gap-4" testID="bot-skill-history">
      <SettingsGroup>
        {history.map((item, index) => (
          <VersionRow
            key={item.version}
            item={item}
            current={item.version === skill.currentVersion}
            last={index === history.length - 1}
            open={selected?.version === item.version}
            onPress={() =>
              setSelected((current) =>
                current?.version === item.version ? null : { version: item.version, mode: "view" },
              )
            }
          />
        ))}
      </SettingsGroup>
      {undoTarget !== null && (
        <Button
          variant="secondary"
          leftIcon="arrow-undo-outline"
          testID="bot-skill-version-undo"
          onPress={() => setSelected({ version: undoTarget, mode: "restore" })}
        >
          {t`Undo`}
        </Button>
      )}
      {selected !== null && (
        <VersionPanel
          key={`${String(selected.version)}-${selected.mode}`}
          session={session}
          skill={skill}
          history={history}
          version={selected.version}
          mode={selected.mode}
          undo={selected.mode === "restore" && selected.version === undoTarget}
          onMode={(mode) => setSelected({ version: selected.version, mode })}
          onClose={() => setSelected(null)}
        />
      )}
    </View>
  );
}

function VersionRow({
  item,
  current,
  last,
  open,
  onPress,
}: {
  readonly item: SkillVersionSummary;
  readonly current: boolean;
  readonly last: boolean;
  readonly open: boolean;
  readonly onPress: () => void;
}) {
  const { t, i18n } = useLingui();
  const from = item.restoredFrom === null ? null : String(item.restoredFrom);
  const origin =
    item.origin === "restore" && from !== null
      ? i18n._(msg({ message: `Restored from v${from}` }))
      : i18n._(ORIGIN_COPY[item.origin]);
  const actor = item.actor.kind === "owner" ? t`You` : (item.actor.botName ?? t`A deleted bot`);
  const conversation =
    item.actor.kind === "bot" && item.actor.conversationDeleted
      ? t`From a deleted conversation`
      : null;
  const sub = [
    origin,
    actor,
    conversation,
    formatDateTime(Date.parse(item.createdAt), i18n.locale),
    item.trust === "trusted" ? t`Trusted` : t`Untrusted`,
    item.contentPruned ? t`Content cleared` : null,
    item.changeNote,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  return (
    <SettingsRow
      testID={`bot-skill-version-${String(item.version)}`}
      label={
        current
          ? `v${String(item.version)} · ${t({ message: "Current", context: "version-badge" })}`
          : `v${String(item.version)}`
      }
      sub={sub}
      last={last}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      {...(item.contentPruned ? {} : { chevron: true, onPress })}
    />
  );
}

function VersionPanel({
  session,
  skill,
  history,
  version,
  mode,
  undo,
  onMode,
  onClose,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly skill: SkillDetail;
  readonly history: readonly SkillVersionSummary[];
  readonly version: number;
  readonly mode: Mode;
  readonly undo: boolean;
  readonly onMode: (mode: Mode) => void;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const demand = useScreenDemand();
  const target = useBotSkillVersion(session, skill.skillId, version, demand);
  const restore = useRestoreBotSkill(session);
  const isCurrent = version === skill.currentVersion;
  const v = String(version);
  const skipped = skillRestoreSkips(
    history.map((item) => item.version),
    version,
    skill.currentVersion,
  );
  return (
    <Card pad="md" className="gap-3" testID="bot-skill-version-panel">
      <Text className="text-body font-semibold text-foreground">
        {mode === "restore"
          ? undo
            ? i18n._(msg({ message: `Undo v${String(skill.currentVersion)}?` }))
            : i18n._(msg({ message: `Restore v${v}?` }))
          : i18n._(msg({ message: `Version ${v}` }))}
      </Text>
      {!isCurrent && mode !== "restore" && (
        <View className="flex-row gap-2">
          <Button
            size="small"
            variant={mode === "view" ? "primary" : "secondary"}
            testID={`bot-skill-version-view-${v}`}
            onPress={() => onMode("view")}
          >
            {t`View`}
          </Button>
          <Button
            size="small"
            variant="secondary"
            testID={`bot-skill-version-compare-${v}`}
            onPress={() => onMode("compare")}
          >
            {t`Compare with current`}
          </Button>
          <Button
            size="small"
            variant="secondary"
            testID={`bot-skill-version-restore-${v}`}
            onPress={() => onMode("restore")}
          >
            {t`Restore`}
          </Button>
        </View>
      )}
      {target.data === undefined ? (
        target.isError ? (
          <Text className="text-label text-text-3">
            {t`This version’s content has been cleared.`}
          </Text>
        ) : (
          <LoadingPanel testID="bot-skill-version-loading" />
        )
      ) : mode === "view" ? (
        <VersionContent content={target.data} />
      ) : mode === "compare" ? (
        <SkillDiffView older={target.data} newer={skill} testID="bot-skill-version-diff" />
      ) : (
        <View className="gap-3">
          <Text className="text-label text-text-3">
            {i18n._(
              msg({
                message: `This copies v${v} into a new version. Nothing is deleted: every version stays in history.`,
              }),
            )}
          </Text>
          {skipped.length > 0 && (
            <Text className="text-label text-warning" testID="bot-skill-restore-skipped">
              {i18n._(
                msg({
                  message: `These newer versions are skipped (they stay in history): ${skipped.map((item) => `v${String(item)}`).join(", ")}`,
                }),
              )}
            </Text>
          )}
          <Text className="text-label font-semibold text-foreground">{t`What changes`}</Text>
          <SkillDiffView older={skill} newer={target.data} testID="bot-skill-restore-diff" />
          {restore.error !== null && (
            <FieldError>
              {skillFailureText(
                i18n,
                restore.error instanceof BotSkillError ? restore.error : null,
              )}
            </FieldError>
          )}
          <Button
            variant="primary"
            loading={restore.isPending}
            testID="bot-skill-restore-confirm"
            onPress={() =>
              restore.mutate(
                { skillId: skill.skillId, version, baseVersion: skill.currentVersion },
                {
                  onSuccess: () => {
                    notify(i18n._(msg({ message: `Restored v${v} as a new version` })), "success");
                    onClose();
                  },
                },
              )
            }
          >
            {undo ? t`Undo` : t`Restore`}
          </Button>
        </View>
      )}
    </Card>
  );
}

export function VersionContent({
  content,
}: {
  readonly content: Omit<SkillVersionContent, "version">;
}) {
  const { t } = useLingui();
  return (
    <View className="gap-3" testID="bot-skill-version-content">
      <Text className="text-body font-semibold text-foreground">
        {content.title ?? content.name}
      </Text>
      <Text className="text-label text-text-3">{content.name}</Text>
      <Text className="text-body text-foreground">{content.description}</Text>
      <Text className="font-mono text-label text-foreground">{content.body}</Text>
      {content.references.map((reference) => (
        <View key={reference.path} className="gap-1">
          <Text className="text-label font-semibold text-foreground">
            {skillReferenceFileName(reference.path) ?? reference.path}
          </Text>
          <Text className="font-mono text-label text-foreground">
            {reference.content || t`(empty)`}
          </Text>
        </View>
      ))}
    </View>
  );
}
