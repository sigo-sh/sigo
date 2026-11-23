// Skill 详情的信任相关三块（SIGLA-2486，ADR-0307 §5 / §11）：
// - 目录描述（§5.3，库状态）：所有者亲写；不可信 skill 没写就不能启用，原文 description 只读放旁边、**不预填**；
// - 启用对话框：不可信且没有目录描述时，打开启用开关先弹它，写好目录描述一并启用；
// - 来源与信任面板基础版：来源、信任、污染来源（每个旁「Find skills from this source」，SIGLA-2491）、派生自（可点到对应版本）、
//   扫描结论（规则集版本）。
// 视觉以设计稿票为准。
import { useState, type ReactNode } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { taintSourceDetails, type TaintSource } from "@sigla/agent-tooling";
import type { BotOwnerSession } from "@sigla/bot";
import { useSetBotSkillState, type SkillDetail, type SkillRevocationRoot } from "@sigla/skills";
import {
  BotSkillError,
  normalizeCatalogDescription,
  SKILL_DESCRIPTION_MAX_CHARS,
} from "@sigla/skills/shell";
import { SettingsGroup, SettingsSection } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { Textarea } from "@sigla/uikit/ui/textarea";

import { SkillDerivedFromList, SkillRevocationDialog } from "./history/SkillLineage";
import { skillFailureText } from "./skillEditorCopy";
import { SKILL_ORIGIN_COPY, skillScanFindingText } from "./skillTrustCopy";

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
    <div className="flex flex-col gap-3">
      <Field>
        <FieldLabel htmlFor={`skill-catalog-${skill.skillId}`}>{t`Catalog description`}</FieldLabel>
        <Textarea
          id={`skill-catalog-${skill.skillId}`}
          data-testid="bot-skill-catalog-input"
          value={value}
          placeholder={t`In your own words: what this skill does and when bots should use it.`}
          onChange={(event) => onChange(event.target.value)}
        />
        <FieldDescription>
          {skill.trust === "untrusted"
            ? t`Bots see this instead of the imported description. Write it yourself; the imported text is never shown to bots.`
            : t`Optional. Bots see this instead of the skill’s description.`}
        </FieldDescription>
        {invalid && (
          <FieldError>
            {i18n._(msg({ message: `Write up to ${ph({ max })} characters.` }))}
          </FieldError>
        )}
      </Field>
      <div className="flex flex-col gap-1" data-testid="bot-skill-catalog-original">
        <span className="text-muted-foreground text-label">
          {skill.trust === "untrusted" ? t`Imported description (read-only)` : t`Description`}
        </span>
        <p className="bg-muted text-label rounded-container p-3 whitespace-pre-wrap">
          {skill.description}
        </p>
      </div>
    </div>
  );
}

/** 启用对话框（§5.3）：不可信且没有目录描述的 skill 打开启用时弹出；写好目录描述一并启用。 */
export function SkillEnableDialog({
  session,
  skill,
  open,
  onOpenChange,
}: {
  readonly session: BotOwnerSession;
  readonly skill: SkillDetail;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useLingui();
  const setState = useSetBotSkillState(session);
  const [value, setValue] = useState("");
  const normalized = normalizeCatalogDescription(value);
  const error = setState.error instanceof BotSkillError ? setState.error : null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" data-testid="bot-skill-enable-dialog">
        <DialogHeader>
          <DialogTitle>{t`Turn on an unverified skill`}</DialogTitle>
          <DialogDescription>
            {t`This skill was imported, so its own description isn’t shown to bots. Describe what it’s for in your own words to turn it on. Bots treat its instructions as outside text, and anything they do with money still waits for your confirmation.`}
          </DialogDescription>
        </DialogHeader>
        <CatalogDescriptionField
          skill={skill}
          value={value}
          onChange={setValue}
          invalid={value.trim() !== "" && normalized === null}
        />
        {setState.isError && (
          <p className="text-destructive text-label" role="alert">
            {skillFailureText(i18n, error)}
          </p>
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            {t`Cancel`}
          </Button>
          <Button
            variant="primary"
            data-testid="bot-skill-enable-confirm"
            disabled={normalized === null}
            loading={setState.isPending}
            onClick={() =>
              setState.mutate(
                {
                  skillId: skill.skillId,
                  patch: { catalogDescription: normalized, enabled: true },
                },
                { onSuccess: () => onOpenChange(false) },
              )
            }
          >
            {t`Turn on`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 目录描述段（库状态，不出版本）：改 / 清。启用着的不可信 skill 不能清（服务端同样拒）。 */
export function SkillCatalogDescriptionSection({
  session,
  skill,
}: {
  readonly session: BotOwnerSession;
  readonly skill: SkillDetail;
}) {
  const { t, i18n } = useLingui();
  const setState = useSetBotSkillState(session);
  // null = 没动过，显示服务端值（不在 state 里复制 props）
  const [edited, setEdited] = useState<string | null>(null);
  const value = edited ?? skill.catalogDescription ?? "";
  const normalized = value.trim() === "" ? null : normalizeCatalogDescription(value);
  const invalid = value.trim() !== "" && normalized === null;
  const dirty = edited !== null && normalized !== skill.catalogDescription;
  const clearBlocked = normalized === null && skill.enabled && skill.trust === "untrusted";
  const error = setState.error instanceof BotSkillError ? setState.error : null;
  return (
    <SettingsSection
      title={t`Catalog description`}
      data-testid="bot-skill-catalog"
      actions={
        <Button
          variant="primary"
          size="small"
          disabled={!dirty || invalid || clearBlocked}
          loading={setState.isPending}
          data-testid="bot-skill-catalog-save"
          onClick={() =>
            setState.mutate(
              { skillId: skill.skillId, patch: { catalogDescription: normalized } },
              { onSuccess: () => setEdited(null) },
            )
          }
        >
          {t`Save`}
        </Button>
      }
    >
      <CatalogDescriptionField skill={skill} value={value} onChange={setEdited} invalid={invalid} />
      {clearBlocked && (
        <p className="text-warning text-label">
          {t`Turn this skill off before removing its catalog description.`}
        </p>
      )}
      {setState.isError && (
        <p className="text-destructive text-label" role="alert">
          {skillFailureText(i18n, error)}
        </p>
      )}
    </SettingsSection>
  );
}

/** 来源与信任面板（基础版）：来源、信任、污染来源、扫描结论。 */
export function SkillProvenanceSection({
  session,
  skill,
}: {
  readonly session: BotOwnerSession;
  readonly skill: SkillDetail;
}) {
  const { t, i18n } = useLingui();
  const sourceLabel = useTaintSourceLabel();
  const scan = skill.scan;
  const [tracing, setTracing] = useState<SkillRevocationRoot | null>(null);
  return (
    <SettingsSection title={t`Source and trust`} data-testid="bot-skill-provenance">
      <SettingsGroup>
        <Row label={t`Source`}>{i18n._(SKILL_ORIGIN_COPY[skill.origin])}</Row>
        <Row label={t`Trust`}>
          {skill.trust === "trusted" ? (
            <span data-testid="bot-skill-trust">{t`Verified: written by you or Sigla`}</span>
          ) : (
            <span className="flex items-center gap-2" data-testid="bot-skill-trust">
              <Badge variant="secondary" color="orange">
                {t`Unverified`}
              </Badge>
              {t`Came from outside. Bots treat it as outside text; a version you edit stays unverified.`}
            </span>
          )}
        </Row>
        {skill.taintSources.length > 0 && (
          <Row label={t`Came from`}>
            <ul className="flex flex-col gap-1" data-testid="bot-skill-taint-sources">
              {skill.taintSources.map((source, index) => (
                <li
                  key={`${source.kind}-${source.ref}`}
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="break-all">{sourceLabel(source)}</span>
                  <Button
                    variant="secondary"
                    size="small"
                    data-testid={`bot-skill-trace-source-${String(index)}`}
                    onClick={() => setTracing({ kind: "source", source })}
                  >
                    {t`Find skills from this source`}
                  </Button>
                </li>
              ))}
            </ul>
          </Row>
        )}
        {skill.derivedFrom.length > 0 && (
          <Row label={t`Derived from`}>
            <SkillDerivedFromList session={session} derivedFrom={skill.derivedFrom} />
          </Row>
        )}
        <Row label={t`Safety check`}>
          {scan === null ? (
            <span className="text-muted-foreground">{t`Not checked yet. It’s checked again whenever a bot loads it.`}</span>
          ) : scan.findings.length === 0 ? (
            <span data-testid="bot-skill-scan">{t`Nothing found`}</span>
          ) : (
            <ul className="flex flex-col gap-1" data-testid="bot-skill-scan">
              {scan.findings.map((finding) => (
                <li key={`${finding.rule}-${finding.location}-${String(finding.line)}`}>
                  {skillScanFindingText(i18n, finding)}
                </li>
              ))}
            </ul>
          )}
        </Row>
      </SettingsGroup>
      <SkillRevocationDialog session={session} root={tracing} onClose={() => setTracing(null)} />
    </SettingsSection>
  );
}

function useTaintSourceLabel(): (source: TaintSource) => string {
  const { t } = useLingui();
  return (source) => {
    const kind =
      source.kind === "skill_import"
        ? t`Imported`
        : source.kind === "skill"
          ? t`Loaded an unverified skill`
          : t`Outside content`;
    return [kind, ...taintSourceDetails(source)].join(" · ");
  };
}

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 px-4 py-3">
      <span className="text-muted-foreground text-label">{label}</span>
      <div className="text-body">{children}</div>
    </div>
  );
}
