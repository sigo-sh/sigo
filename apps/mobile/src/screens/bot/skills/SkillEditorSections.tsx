// Skill 编辑器的分组（SIGLA-2495）：参考资料（mobile 只读 + 删除）、需要的连接（官方目录 connector，两壳同一份可选项）、Change note、保存冲突 /
// 失败回执（冲突显示字段 diff、丢掉草稿在新版本上重做）。
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { SkillConnectorOption, SkillDetail, SkillRequiredLevel } from "@sigla/skills";
import {
  SKILL_CHANGE_NOTE_MAX_CHARS,
  SKILL_REQUIRED_CONNECTIONS_MAX,
  skillReferenceFileName,
  skillTextLength,
} from "@sigla/skills/shell";

import {
  Button,
  Callout,
  FieldError,
  SettingsGroup,
  SettingsRow,
  TextareaField,
} from "../../../ui";
import { SkillDiffView } from "../SkillDiffView";
import { SKILL_ISSUE_COPY, skillFailureText, skillScanFindingText } from "./skillCopy";
import { useSkillCounter, type SkillEditorFormState } from "./skillEditorForm";

export function SkillReferencesGroup({ form }: { readonly form: SkillEditorFormState }) {
  const { t, i18n } = useLingui();
  return (
    <>
      <SettingsGroup
        caption={t`Reference files`}
        footer={t`Longer material your bots read only when needed. On your phone you can view and delete reference files; add or edit them in Sigla on the web or desktop.`}
      >
        {form.draft.references.length === 0 ? (
          <SettingsRow testID="bot-skill-references-empty" label={t`None`} last />
        ) : (
          form.draft.references.map((reference, index) => (
            <SettingsRow
              key={reference.path}
              testID={`bot-skill-reference-${String(index)}`}
              label={skillReferenceFileName(reference.path) ?? reference.path}
              sub={i18n._(
                msg({
                  message: `${ph({ count: i18n.number(skillTextLength(reference.content)) })} characters`,
                }),
              )}
              accessibilityRole="button"
              control={
                <Button
                  size="small"
                  variant="destructive"
                  testID={`bot-skill-reference-delete-${String(index)}`}
                  onPress={() => form.references.remove(index)}
                >
                  {t`Delete`}
                </Button>
              }
            />
          ))
        )}
      </SettingsGroup>
      {form.issues.flatMap((issue) =>
        issue.field === "references"
          ? [
              <FieldError key={`${issue.code}:${issue.path ?? ""}`}>
                {`${issue.path === undefined ? "" : `${skillReferenceFileName(issue.path) ?? issue.path}: `}${i18n._(SKILL_ISSUE_COPY[issue.code])}`}
              </FieldError>,
            ]
          : [],
      )}
    </>
  );
}

type LevelAction = SkillRequiredLevel | "remove";

export function SkillRequiredConnectionsGroup({
  form,
  options,
}: {
  readonly form: SkillEditorFormState;
  readonly options: readonly SkillConnectorOption[];
}) {
  const { t } = useLingui();
  const required = form.draft.requiredConnections;
  const used = new Set(required.map((item) => item.connector));
  const free = options.filter((option) => !used.has(option.connectorId));
  const titleOf = (connectorId: string) =>
    options.find((option) => option.connectorId === connectorId)?.title ?? connectorId;
  return (
    <SettingsGroup
      caption={t`Required connections`}
      footer={t`Optional. A bot only sees this skill if it has at least this access to each connection. Adding one here never gives a bot access.`}
    >
      {required.map((item, index) => (
        <SettingsRow
          key={item.connector}
          testID={`bot-skill-required-${item.connector}`}
          label={titleOf(item.connector)}
          menu={{
            title: titleOf(item.connector),
            testID: `bot-skill-required-level-${item.connector}`,
            value: item.level as LevelAction,
            options: [
              { value: "read", label: t`Read` },
              { value: "write", label: t`Read and write` },
              { value: "remove", label: t`Remove` },
            ],
            onSelect: (action) =>
              form.setRequiredConnections(
                action === "remove"
                  ? required.filter((_, at) => at !== index)
                  : required.map((current, at) =>
                      at === index ? { ...current, level: action } : current,
                    ),
              ),
          }}
        />
      ))}
      {free.length > 0 && required.length < SKILL_REQUIRED_CONNECTIONS_MAX && (
        <SettingsRow
          testID="bot-skill-required-add"
          label={t`Add connection`}
          last
          menu={{
            title: t`Add connection`,
            testID: "bot-skill-required-add-menu",
            value: "",
            options: free.map((option) => ({ value: option.connectorId, label: option.title })),
            onSelect: (connector) =>
              form.setRequiredConnections([...required, { connector, level: "read" }]),
          }}
        />
      )}
    </SettingsGroup>
  );
}

export function SkillChangeNoteField({ form }: { readonly form: SkillEditorFormState }) {
  const { t, i18n } = useLingui();
  const counter = useSkillCounter();
  return (
    <View className="gap-2">
      <TextareaField
        testID="bot-skill-change-note"
        label={t`Change note`}
        placeholder={t`Optional. What you changed and why. Only you see it in this skill’s history; bots never do.`}
        value={form.changeNote}
        onChangeText={form.setChangeNote}
      />
      <Text className="px-1 text-label text-text-3">
        {counter(form.changeNote, SKILL_CHANGE_NOTE_MAX_CHARS)}
      </Text>
      {form.changeNoteTooLong && <FieldError>{i18n._(SKILL_ISSUE_COPY.too_long)}</FieldError>}
    </View>
  );
}

/** 保存冲突（别处已出新版本）/ 保存失败（含扫描命中拒收档的逐处指出）。 */
export function SkillEditorOutcome({
  form,
  skill,
  onRebase,
}: {
  readonly form: SkillEditorFormState;
  readonly skill: SkillDetail | null;
  readonly onRebase: (() => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  if (form.conflict !== null && skill !== null) {
    return (
      <View className="gap-3">
        <Callout tone="warning" testID="bot-skill-conflict">
          {i18n._(
            msg({
              message: `This skill was changed somewhere else while you were editing (v${String(skill.currentVersion)} → v${String(form.conflict.currentVersion)}). Your edits weren’t saved.`,
            }),
          )}
        </Callout>
        <Text className="text-label text-text-3">{t`What changed since you opened it:`}</Text>
        <SkillDiffView older={skill} newer={form.conflict} testID="bot-skill-conflict-diff" />
        {onRebase !== undefined && (
          <Button variant="secondary" testID="bot-skill-conflict-rebase" onPress={onRebase}>
            {i18n._(
              msg({
                message: `Discard my edits and open v${String(form.conflict.currentVersion)}`,
              }),
            )}
          </Button>
        )}
      </View>
    );
  }
  if (form.failure === null) return null;
  return (
    <View className="gap-1">
      <FieldError>{skillFailureText(i18n, form.error)}</FieldError>
      {/* 扫描命中拒收档（§5.5）：逐处指出字段 / 文件与行号 */}
      {form.error?.findings.map((finding) => (
        <FieldError key={`${finding.rule}-${finding.location}-${String(finding.line)}`}>
          {skillScanFindingText(i18n, finding)}
        </FieldError>
      ))}
    </View>
  );
}
