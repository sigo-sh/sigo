// Skill 详情的信任相关三块（SIGLA-2495，ADR-0307 §5 / §7.4 / §11）：
// - 目录描述（§5.3，库状态）：所有者亲写；不可信 skill 没写就不能启用，原文 description 只读放旁边、不预填；
// - 来源与信任面板：来源、信任、污染来源（每个旁「Find skills from this source」）、派生自、扫描结论；
// - 级联撤销面板（预览 + 确认，一个事务落地；预览之后库变了服务端拒并带新预览）。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { taintSourceDetails, type TaintSource } from "@sigla/agent-tooling";
import {
  useBotSkillRevocationPreview,
  useRevokeBotSkills,
  useSetBotSkillState,
  type SkillDerivationView,
  type SkillDetail,
  type SkillRevocationRoot,
  type SkillRevocationStepView,
} from "@sigla/skills";
import {
  BotSkillError,
  normalizeCatalogDescription,
  SKILL_DESCRIPTION_MAX_CHARS,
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
  TextareaField,
} from "../../../ui";
import { officialSkillCopyOf } from "../officialSkillCopy";
import { SKILL_ORIGIN_COPY, skillFailureText, skillScanFindingText } from "./skillCopy";

/** 目录描述输入 + 原文 description 只读对照（不预填）。 */
function CatalogDescriptionField({
  skill,
  value,
  onChange,
  invalid,
}: {
  readonly skill: SkillDetail;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly invalid: boolean;
}) {
  const { t, i18n } = useLingui();
  const max = i18n.number(SKILL_DESCRIPTION_MAX_CHARS);
  return (
    <View className="gap-3">
      <TextareaField
        testID="bot-skill-catalog-input"
        label={t`Catalog description`}
        placeholder={t`In your own words: what this skill does and when bots should use it.`}
        value={value}
        onChangeText={onChange}
      />
      <Text className="text-label text-text-3">
        {skill.trust === "untrusted"
          ? t`Bots see this instead of the imported description. Write it yourself; the imported text is never shown to bots.`
          : t`Optional. Bots see this instead of the skill’s description.`}
      </Text>
      {invalid && (
        <FieldError>
          {i18n._(msg({ message: `Write up to ${ph({ max })} characters.` }))}
        </FieldError>
      )}
      <Text className="text-label text-text-3">
        {skill.trust === "untrusted" ? t`Imported description (read-only)` : t`Description`}
      </Text>
      <Card pad="md" testID="bot-skill-catalog-original">
        <Text className="text-label text-foreground">{skill.description}</Text>
      </Card>
    </View>
  );
}

/** 启用面板（§5.3）：不可信且没有目录描述的 skill 打开启用时展开；写好目录描述一并启用。 */
export function SkillEnablePanel({
  session,
  skill,
  onDone,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly skill: SkillDetail;
  readonly onDone: () => void;
}) {
  const { t, i18n } = useLingui();
  const setState = useSetBotSkillState(session);
  const [value, setValue] = useState("");
  const normalized = normalizeCatalogDescription(value);
  const error = setState.error instanceof BotSkillError ? setState.error : null;
  return (
    <Card pad="md" className="gap-3" testID="bot-skill-enable-panel">
      <Text className="text-body font-semibold text-foreground">
        {t`Turn on an unverified skill`}
      </Text>
      <Text className="text-label text-text-3">
        {t`This skill was imported, so its own description isn’t shown to bots. Describe what it’s for in your own words to turn it on. Bots treat its instructions as outside text, and anything they do with money still waits for your confirmation.`}
      </Text>
      <CatalogDescriptionField
        skill={skill}
        value={value}
        onChange={setValue}
        invalid={value.trim() !== "" && normalized === null}
      />
      {setState.isError && <FieldError>{skillFailureText(i18n, error)}</FieldError>}
      <View className="flex-row gap-2">
        <Button
          variant="secondary"
          className="flex-1"
          testID="bot-skill-enable-cancel"
          onPress={onDone}
        >
          {t`Cancel`}
        </Button>
        <Button
          variant="primary"
          className="flex-1"
          disabled={normalized === null}
          loading={setState.isPending}
          testID="bot-skill-enable-confirm"
          onPress={() =>
            setState.mutate(
              { skillId: skill.skillId, patch: { catalogDescription: normalized, enabled: true } },
              { onSuccess: onDone },
            )
          }
        >
          {t`Turn on`}
        </Button>
      </View>
    </Card>
  );
}

/** 目录描述段（库状态，不出版本）：改 / 清。启用着的不可信 skill 不能清（服务端同样拒）。 */
export function SkillCatalogSection({
  session,
  skill,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly skill: SkillDetail;
}) {
  const { t, i18n } = useLingui();
  const setState = useSetBotSkillState(session);
  const [edited, setEdited] = useState<string | null>(null);
  const value = edited ?? skill.catalogDescription ?? "";
  const normalized = value.trim() === "" ? null : normalizeCatalogDescription(value);
  const invalid = value.trim() !== "" && normalized === null;
  const dirty = edited !== null && normalized !== skill.catalogDescription;
  const clearBlocked = normalized === null && skill.enabled && skill.trust === "untrusted";
  const error = setState.error instanceof BotSkillError ? setState.error : null;
  return (
    <View className="gap-3" testID="bot-skill-catalog">
      <CatalogDescriptionField skill={skill} value={value} onChange={setEdited} invalid={invalid} />
      {clearBlocked && (
        <Text className="text-label text-warning">
          {t`Turn this skill off before removing its catalog description.`}
        </Text>
      )}
      {setState.isError && <FieldError>{skillFailureText(i18n, error)}</FieldError>}
      {dirty && (
        <Button
          variant="primary"
          disabled={invalid || clearBlocked}
          loading={setState.isPending}
          testID="bot-skill-catalog-save"
          onPress={() =>
            setState.mutate(
              { skillId: skill.skillId, patch: { catalogDescription: normalized } },
              { onSuccess: () => setEdited(null) },
            )
          }
        >
          {t`Save`}
        </Button>
      )}
    </View>
  );
}

/** 来源与信任面板：来源、信任、污染来源、派生自、扫描结论；污染来源旁「Find skills from this source」。 */
export function SkillProvenanceSection({
  skill,
  onTrace,
}: {
  readonly skill: SkillDetail;
  readonly onTrace: (root: SkillRevocationRoot) => void;
}) {
  const { t, i18n } = useLingui();
  const scan = skill.scan;
  const sourceLabel = (source: TaintSource) => {
    const kind =
      source.kind === "skill_import"
        ? t`Imported`
        : source.kind === "skill"
          ? t`Loaded an unverified skill`
          : t`Outside content`;
    return [kind, ...taintSourceDetails(source)].join(" · ");
  };
  return (
    <View className="gap-4" testID="bot-skill-provenance">
      <SettingsGroup caption={t`Source and trust`}>
        <SettingsRow label={t`Source`} value={i18n._(SKILL_ORIGIN_COPY[skill.origin])} />
        <SettingsRow
          testID="bot-skill-trust"
          label={t`Trust`}
          sub={
            skill.trust === "trusted"
              ? t`Verified: written by you or Sigla`
              : t`Unverified. Came from outside. Bots treat it as outside text; a version you edit stays unverified.`
          }
        />
        <SettingsRow
          testID="bot-skill-scan"
          label={t`Safety check`}
          sub={
            scan === null
              ? t`Not checked yet. It’s checked again whenever a bot loads it.`
              : scan.findings.length === 0
                ? t`Nothing found`
                : scan.findings.map((finding) => skillScanFindingText(i18n, finding)).join("\n")
          }
          last
        />
      </SettingsGroup>
      {skill.taintSources.length > 0 && (
        <SettingsGroup caption={t`Came from`}>
          {skill.taintSources.map((source, index) => (
            <SettingsRow
              key={`${source.kind}-${source.ref}`}
              testID={`bot-skill-trace-source-${String(index)}`}
              label={sourceLabel(source)}
              sub={t`Find skills from this source`}
              chevron
              accessibilityRole="button"
              last={index === skill.taintSources.length - 1}
              onPress={() => onTrace({ kind: "source", source })}
            />
          ))}
        </SettingsGroup>
      )}
      {skill.derivedFrom.length > 0 && (
        <SettingsGroup caption={t`Derived from`}>
          {skill.derivedFrom.map((item, index) => (
            <SettingsRow
              key={`${item.skillId}@${String(item.version)}`}
              label={derivationLabel(i18n, item)}
              sub={item.trust === "untrusted" ? t`Unverified` : undefined}
              last={index === skill.derivedFrom.length - 1}
            />
          ))}
        </SettingsGroup>
      )}
    </View>
  );
}

function derivationLabel(
  i18n: ReturnType<typeof useLingui>["i18n"],
  item: SkillDerivationView,
): string {
  const version = String(item.version);
  if (item.label === null) {
    const hash = (item.contentHash ?? "").slice(0, 12);
    return i18n._(msg({ message: `Deleted skill · v${version} · ${hash}` }));
  }
  const copy = item.officialKey === null ? null : officialSkillCopyOf(item.officialKey);
  const name =
    copy === null
      ? item.label
      : i18n._(msg({ message: `${ph({ title: i18n._(copy.title) })} (Official)` }));
  return `${name} · v${version}`;
}

function StepRows({ steps }: { readonly steps: readonly SkillRevocationStepView[] }) {
  const { t, i18n } = useLingui();
  return (
    <SettingsGroup>
      {steps.map((step, index) => {
        const from = String(step.fromVersion);
        const outcome =
          step.action === "revert"
            ? i18n._(msg({ message: `Back to v${String(step.toVersion)} from v${from}` }))
            : step.root
              ? t`Turned off`
              : t`Turned off (no earlier version without it)`;
        return (
          <SettingsRow
            key={step.skillId}
            testID={`bot-skill-revocation-step-${step.skillId}`}
            label={step.label}
            sub={outcome}
            last={index === steps.length - 1}
          />
        );
      })}
    </SettingsGroup>
  );
}

/** 级联撤销面板：预览 + 确认。`root` 为 null = 不渲染。 */
export function SkillRevocationPanel({
  session,
  root,
  onClose,
}: {
  readonly session: UserSessionMetadata | null | undefined;
  readonly root: SkillRevocationRoot;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const demand = useScreenDemand();
  const preview = useBotSkillRevocationPreview(session, root, demand);
  const revoke = useRevokeBotSkills(session);
  const error = revoke.error instanceof BotSkillError ? revoke.error : null;
  const steps = preview.data?.steps ?? [];
  const fromSkill = root.kind === "skill";
  return (
    <Card pad="md" className="gap-3" testID="bot-skill-revocation-panel">
      <Text className="text-body font-semibold text-foreground">
        {fromSkill ? t`Revoke and trace descendants` : t`Skills from this source`}
      </Text>
      <Text className="text-label text-text-3">
        {fromSkill
          ? t`This skill is turned off. Skills made from it go back to their last version without it, or are turned off if there isn’t one.`
          : t`Skills that came from this source go back to their last version without it, or are turned off if there isn’t one.`}
      </Text>
      {preview.isPending ? (
        <LoadingPanel testID="bot-skill-revocation-loading" />
      ) : preview.isError ? (
        <FieldError>{t`Couldn’t check which skills are affected. Try again.`}</FieldError>
      ) : steps.length === 0 ? (
        <Text className="text-body text-text-3" testID="bot-skill-revocation-empty">
          {t`No skills in your library come from this source.`}
        </Text>
      ) : (
        <StepRows steps={steps} />
      )}
      {error !== null && <FieldError>{skillFailureText(i18n, error)}</FieldError>}
      <View className="flex-row gap-2">
        <Button
          variant="secondary"
          className="flex-1"
          testID="bot-skill-revocation-cancel"
          onPress={onClose}
        >
          {t`Cancel`}
        </Button>
        <Button
          variant="destructive"
          className="flex-1"
          // 不随后台重拉置灰：预览过期由服务端重解比对兜底（`revocation_changed`）
          disabled={steps.length === 0}
          loading={revoke.isPending}
          testID="bot-skill-revocation-confirm"
          onPress={() =>
            revoke.mutate(
              { root, expected: steps },
              {
                onSuccess: (result) => {
                  const count = i18n.number(result.steps.length);
                  notify(i18n._(msg({ message: `Rolled back ${count} skills` })), "success");
                  onClose();
                },
              },
            )
          }
        >
          {t`Roll back`}
        </Button>
      </View>
    </Card>
  );
}
