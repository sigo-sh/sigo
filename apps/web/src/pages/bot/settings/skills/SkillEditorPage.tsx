// Skill 新建 / 编辑整页（SIGLA-2480，ADR-0307 §11，路由 `/{locale}/bot/skills/new` 与 `/{locale}/bot/skills/$skillId/edit`）。
// 字段：Title / Name / Description / Body（纯文本 Markdown + Edit / Preview，不上 WYSIWYG）。保存出新版本（内容没变不出版本），离开未保存要确认。
// 参考资料（SIGLA-2481）在正文下方，其后是需要的连接（SIGLA-2482）、Change note（SIGLA-2484）；保存冲突（`baseVersion` 过期）给「已被修改」+
// 打开后别处改了什么的字段 diff，所有者在新版本上重做（不自动合并）。视觉以设计稿票为准。
import { useState } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useBlocker, useNavigate, useParams } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";

import type { BotOwnerSession } from "@sigla/bot";
import { parseChatMarkdown } from "@sigla/chat-kernel";
import { ACTIVE_MARKET_DATA_DEMAND, type MarketDataDemand } from "@sigla/shared-kernel";
import {
  useBotSkill,
  useSkillEditorForm,
  type SkillDetail,
  type SkillDraftField,
  type SkillDraftIssue,
} from "@sigla/skills";
import {
  SKILL_BODY_MAX_CHARS,
  SKILL_CHANGE_NOTE_MAX_CHARS,
  SKILL_DESCRIPTION_MAX_CHARS,
  SKILL_TITLE_MAX_CHARS,
  skillTextLength,
} from "@sigla/skills/shell";
import { Button } from "@sigla/uikit/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@sigla/uikit/ui/segmented-toggle-group";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { Textarea } from "@sigla/uikit/ui/textarea";
import { RichText } from "@sigla/widgets/chat";

import { SettingsTemplate } from "@/layout/templates/SettingsTemplate";
import { BotSettingsGate } from "@/pages/bot/settings/BotSettingsPage";
import { useBotTab } from "@/platform/bot/useBotTab";

import { SkillDiffView } from "./history/SkillDiffView";
import { SKILL_ISSUE_COPY, skillFailureText } from "./skillEditorCopy";
import { SkillReferencesField } from "./SkillReferencesField";
import { SkillRequiredConnectionsField } from "./SkillRequiredConnectionsField";
import { skillScanFindingText } from "./skillTrustCopy";
import { useSkillConnectorOptions } from "./useConnectorOptions";

const DEMAND: MarketDataDemand = ACTIVE_MARKET_DATA_DEMAND;

/** 字数提示（码点，与服务端同口径）。 */
function counter(text: string, max: number): string {
  return `${String(skillTextLength(text))} / ${String(max)}`;
}

export function SkillEditorPage() {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const { skillId } = useParams({ strict: false });
  const tab = useBotTab(DEMAND);
  return (
    <SettingsTemplate
      title={skillId === undefined ? t`New skill` : t`Edit skill`}
      data-testid="bot-skill-editor-page"
    >
      <Link
        to="/$locale/bot/skills"
        params={{ locale }}
        className="text-muted-foreground hover:text-foreground text-label flex w-fit items-center gap-1"
      >
        <ChevronLeft className="size-3.5" aria-hidden="true" />
        {t`Skills`}
      </Link>
      <BotSettingsGate
        tab={tab}
        render={(session) =>
          skillId === undefined ? (
            <SkillEditor session={session} initialSkill={null} />
          ) : (
            <ExistingSkillEditor session={session} skillId={skillId} />
          )
        }
      />
    </SettingsTemplate>
  );
}

function ExistingSkillEditor({
  session,
  skillId,
}: {
  readonly session: BotOwnerSession;
  readonly skillId: string;
}) {
  const { t } = useLingui();
  const skill = useBotSkill(session, skillId, DEMAND);
  // 表单的基线（初值与 baseVersion）只在挂载时取：重拉到新版本不重挂（冲突时要留住草稿与 diff）；所有者点「在新版本上重做」才换代重挂
  const [generation, setGeneration] = useState(0);
  if (skill.data !== undefined) {
    return (
      <SkillEditor
        key={`${skill.data.skillId}#${String(generation)}`}
        session={session}
        initialSkill={skill.data}
        onRebase={() => setGeneration((current) => current + 1)}
      />
    );
  }
  if (skill.isError) {
    return (
      <p className="text-muted-foreground text-body" role="alert">
        {t`Couldn’t load this skill. Check your connection and try again.`}
      </p>
    );
  }
  return <Skeleton className="h-96 w-full" />;
}

function SkillEditor({
  session,
  initialSkill,
  onRebase,
}: {
  readonly session: BotOwnerSession;
  /** 编辑基线（初值与 baseVersion），只在挂载时取；null = 新建。 */
  readonly initialSkill: SkillDetail | null;
  /** 冲突后丢掉草稿、以服务端当前版本重开编辑器。新建没有。 */
  readonly onRebase?: () => void;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  // 基线只取挂载那一刻（见 ExistingSkillEditor）：重拉到别处写的新版本时，baseVersion 不能跟着悄悄前移，否则会覆盖别人的修改
  const [skill] = useState(initialSkill);
  const connectorOptions = useSkillConnectorOptions(session, DEMAND);
  const form = useSkillEditorForm({
    session,
    skill,
    // 保存成功就离开：不经离开确认（表单此刻仍是 dirty）
    onSaved: () =>
      void navigate({ to: "/$locale/bot/skills", params: { locale }, ignoreBlocker: true }),
  });
  useBlocker({
    shouldBlockFn: () =>
      form.dirty &&
      !window.confirm(t`Leave without saving? Your changes to this skill will be lost.`),
    enableBeforeUnload: () => form.dirty,
  });
  const issueOf = (field: SkillDraftField) => {
    const issue = form.issues.find((item) => item.field === field);
    return issue === undefined ? null : i18n._(SKILL_ISSUE_COPY[issue.code]);
  };

  return (
    <div className="flex flex-col gap-6" data-testid="bot-skill-editor">
      <FieldGroup>
        <TextField
          id="skill-title"
          label={t`Title`}
          hint={t`Optional. Shown in your library and in “Used skills”.`}
          value={form.draft.title}
          error={issueOf("title")}
          counter={counter(form.draft.title, SKILL_TITLE_MAX_CHARS)}
          onChange={(value) => form.setField("title", value)}
        />
        <TextField
          id="skill-name"
          label={t`Name`}
          hint={t`What your bots call it, like morning-brief.`}
          value={form.draft.name}
          error={issueOf("name")}
          onChange={(value) => form.setField("name", value)}
        />
        <Field data-invalid={issueOf("description") !== null}>
          <FieldLabel htmlFor="skill-description">{t`Description`}</FieldLabel>
          <Textarea
            id="skill-description"
            data-testid="bot-skill-description"
            aria-invalid={issueOf("description") !== null}
            rows={3}
            value={form.draft.description}
            onChange={(event) => form.setField("description", event.target.value)}
          />
          <FieldDescription>
            {t`What it does and when to use it. Your bots decide from this whether to read the skill.`}{" "}
            {counter(form.draft.description, SKILL_DESCRIPTION_MAX_CHARS)}
          </FieldDescription>
          {issueOf("description") !== null && <FieldError>{issueOf("description")}</FieldError>}
        </Field>
        <Field data-invalid={issueOf("body") !== null}>
          <div className="flex items-center justify-between gap-3">
            <FieldLabel htmlFor="skill-body">{t`Instructions`}</FieldLabel>
            <SegmentedToggleGroup
              type="single"
              value={mode}
              onValueChange={(value) => {
                if (value === "edit" || value === "preview") setMode(value);
              }}
            >
              <SegmentedToggleGroupItem value="edit" data-testid="bot-skill-mode-edit">
                {t`Edit`}
              </SegmentedToggleGroupItem>
              <SegmentedToggleGroupItem value="preview" data-testid="bot-skill-mode-preview">
                {t`Preview`}
              </SegmentedToggleGroupItem>
            </SegmentedToggleGroup>
          </div>
          {mode === "edit" ? (
            <Textarea
              id="skill-body"
              data-testid="bot-skill-body"
              aria-invalid={issueOf("body") !== null}
              rows={16}
              className="font-mono"
              placeholder={t`Markdown. The steps, rules and output format your bot should follow.`}
              value={form.draft.body}
              onChange={(event) => form.setField("body", event.target.value)}
            />
          ) : (
            <div
              className="border-border rounded-container flex min-h-40 flex-col gap-2 border p-3"
              data-testid="bot-skill-preview"
            >
              <RichText text={parseChatMarkdown(form.draft.body)} />
            </div>
          )}
          <FieldDescription>
            {counter(form.draft.body, SKILL_BODY_MAX_CHARS)}
            {form.bodyOverSoftLimit &&
              ` · ${t`Long instructions cost more each time a bot reads them. Consider splitting.`}`}
          </FieldDescription>
          {issueOf("body") !== null && <FieldError>{issueOf("body")}</FieldError>}
        </Field>
        <SkillReferencesField
          references={form.draft.references}
          body={form.draft.body}
          issues={form.issues}
          oversized={form.oversizedReferences}
          actions={form.references}
          issueText={(issue: SkillDraftIssue) => i18n._(SKILL_ISSUE_COPY[issue.code])}
        />
        <SkillRequiredConnectionsField
          value={form.draft.requiredConnections}
          options={connectorOptions}
          issues={form.issues}
          issueText={(issue: SkillDraftIssue) => i18n._(SKILL_ISSUE_COPY[issue.code])}
          onChange={form.setRequiredConnections}
        />
        <Field data-invalid={form.changeNoteTooLong}>
          <FieldLabel htmlFor="skill-change-note">{t`Change note`}</FieldLabel>
          <Textarea
            id="skill-change-note"
            data-testid="bot-skill-change-note"
            aria-invalid={form.changeNoteTooLong}
            rows={2}
            value={form.changeNote}
            onChange={(event) => form.setChangeNote(event.target.value)}
          />
          <FieldDescription>
            {t`Optional. What you changed and why. Only you see it in this skill’s history; bots never do.`}{" "}
            {counter(form.changeNote, SKILL_CHANGE_NOTE_MAX_CHARS)}
          </FieldDescription>
          {form.changeNoteTooLong && <FieldError>{i18n._(SKILL_ISSUE_COPY.too_long)}</FieldError>}
        </Field>
      </FieldGroup>
      {form.conflict !== null && skill !== null ? (
        <SaveConflict base={skill} current={form.conflict} onRebase={onRebase} />
      ) : (
        form.failure !== null && (
          <div className="text-destructive text-label flex flex-col gap-1" role="alert">
            <span data-testid="bot-skill-error">{skillFailureText(i18n, form.error)}</span>
            {/* 扫描命中拒收档（SIGLA-2486，ADR-0307 §5.5）：逐处指出字段 / 文件与行号 */}
            {form.error?.findings.map((finding) => (
              <span
                key={`${finding.rule}-${finding.location}-${String(finding.line)}`}
                data-testid="bot-skill-scan-finding"
              >
                {skillScanFindingText(i18n, finding)}
              </span>
            ))}
          </div>
        )
      )}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" asChild>
          <Link to="/$locale/bot/skills" params={{ locale }}>
            {t`Cancel`}
          </Link>
        </Button>
        <Button
          variant="primary"
          data-testid="bot-skill-save"
          loading={form.saving}
          onClick={form.submit}
        >
          {skill === null ? t`Create skill` : t`Save`}
        </Button>
      </div>
    </div>
  );
}

/** 保存冲突：别处已出新版本。列出「打开编辑器之后别处改了什么」，所有者丢掉草稿、在新版本上重做（不自动合并）。 */
function SaveConflict({
  base,
  current,
  onRebase,
}: {
  readonly base: SkillDetail;
  readonly current: SkillDetail;
  readonly onRebase: (() => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  const from = String(base.currentVersion);
  const to = String(current.currentVersion);
  return (
    <div
      className="border-warning bg-warning/10 rounded-container flex flex-col gap-3 border p-3"
      role="alert"
      data-testid="bot-skill-conflict"
    >
      <p className="text-body font-medium">
        {i18n._(
          msg({
            message: `This skill was changed somewhere else while you were editing (v${from} → v${to}). Your edits weren’t saved.`,
          }),
        )}
      </p>
      <span className="text-label">{t`What changed since you opened it:`}</span>
      <SkillDiffView older={base} newer={current} testId="bot-skill-conflict-diff" />
      {onRebase !== undefined && (
        <Button
          variant="secondary"
          size="small"
          className="w-fit"
          data-testid="bot-skill-conflict-rebase"
          onClick={onRebase}
        >
          {i18n._(msg({ message: `Discard my edits and open v${to}` }))}
        </Button>
      )}
    </div>
  );
}

function TextField({
  id,
  label,
  hint,
  value,
  error,
  counter,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly value: string;
  readonly error: string | null;
  readonly counter?: string;
  readonly onChange: (value: string) => void;
}) {
  return (
    <Field data-invalid={error !== null}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        data-testid={`bot-${id}`}
        aria-invalid={error !== null}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <FieldDescription>
        {hint}
        {counter === undefined ? "" : ` ${counter}`}
      </FieldDescription>
      {error !== null && <FieldError>{error}</FieldError>}
    </Field>
  );
}
