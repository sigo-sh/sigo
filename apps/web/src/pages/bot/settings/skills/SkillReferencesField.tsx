// Skill 编辑器的参考资料段（SIGLA-2481，ADR-0307 §2 / §11）：`references/` 下一层的文本文件，可新建、上传、改名改内容、删除。
// 规则（扩展名 / ≤ 8 个 / 单个 ≤ 50,000 / 整份 ≤ 200,000）与服务端同一份 `validateSkillDraft`；超 `read_skill` 单次上限的文件提示拆分。
// 界面文字是草稿，视觉以设计稿票为准。
import { useRef } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { FileText, Plus, Trash2, Upload } from "lucide-react";

import type { SkillDraftIssue, SkillReference, useSkillEditorForm } from "@sigla/skills";
import {
  SKILL_REFERENCE_EXTENSIONS,
  SKILL_REFERENCE_MAX_CHARS,
  SKILL_REFERENCE_MAX_FILES,
  SKILL_REFERENCES_DIR,
  SKILL_TOTAL_MAX_CHARS,
  skillReferenceFileName,
  skillTextLength,
} from "@sigla/skills/shell";
import { Button } from "@sigla/uikit/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import { Textarea } from "@sigla/uikit/ui/textarea";

type ReferenceActions = ReturnType<typeof useSkillEditorForm>["references"];

const ACCEPT = SKILL_REFERENCE_EXTENSIONS.join(",");
const MAX_FILES = SKILL_REFERENCE_MAX_FILES;
const MAX_TOTAL = SKILL_TOTAL_MAX_CHARS;

export function SkillReferencesField({
  references,
  body,
  issues,
  oversized,
  actions,
  issueText,
}: {
  readonly references: readonly SkillReference[];
  /** 正文（整份总量要算它）。 */
  readonly body: string;
  readonly issues: readonly SkillDraftIssue[];
  /** 读时会被截断的参考文件 path。 */
  readonly oversized: readonly string[];
  readonly actions: ReferenceActions;
  readonly issueText: (issue: SkillDraftIssue) => string;
}) {
  const { t } = useLingui();
  const upload = useRef<HTMLInputElement>(null);
  const referenceIssues = issues.filter((issue) => issue.field === "references");
  const groupIssues = referenceIssues.filter((issue) => issue.path === undefined);
  const total =
    skillTextLength(body) +
    references.reduce((sum, reference) => sum + skillTextLength(reference.content), 0);
  const full = references.length >= SKILL_REFERENCE_MAX_FILES;
  const oversizedPaths = new Set(oversized);

  return (
    // 外层只标整组问题（数量 / 整份超限）：data-invalid 会把错误色带给整段，单文件问题只标那张卡片
    <Field data-invalid={groupIssues.length > 0} data-testid="bot-skill-references">
      <div className="flex items-center justify-between gap-3">
        <FieldLabel>{t`References`}</FieldLabel>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            size="small"
            leftIcon={<Plus />}
            disabled={full}
            data-testid="bot-skill-reference-add"
            onClick={actions.add}
          >
            {t`New file`}
          </Button>
          <Button
            variant="secondary"
            size="small"
            leftIcon={<Upload />}
            disabled={full}
            data-testid="bot-skill-reference-upload"
            onClick={() => upload.current?.click()}
          >
            {t`Upload`}
          </Button>
          {/* eslint-disable-next-line no-restricted-syntax -- 文件选择没有 uikit 原语（同 Composer 附件） */}
          <input
            ref={upload}
            type="file"
            accept={ACCEPT}
            multiple
            hidden
            data-testid="bot-skill-reference-input"
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              // 清空才能再次选同一个文件
              event.target.value = "";
              if (files.length > 0) {
                void Promise.all(
                  files.map(async (file) => ({ name: file.name, content: await file.text() })),
                ).then(actions.upload);
              }
            }}
          />
        </div>
      </div>
      <FieldDescription>
        <Trans>
          Longer material your bots read only when needed: {ACCEPT} files, up to {MAX_FILES}.
        </Trans>{" "}
        <Trans>
          Whole skill {total} / {MAX_TOTAL} characters.
        </Trans>
      </FieldDescription>
      {references.map((reference, index) => (
        <ReferenceFile
          // 改名会改 path，按位置作 key：受控输入，删除后位置移动不丢内容
          // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- 见上：path 随输入变，没有稳定 id
          key={index}
          index={index}
          reference={reference}
          oversized={oversizedPaths.has(reference.path)}
          errors={referenceIssues.flatMap((issue) =>
            issue.path === reference.path ? [issueText(issue)] : [],
          )}
          actions={actions}
        />
      ))}
      {groupIssues.map((issue) => (
        <FieldError key={issue.code}>{issueText(issue)}</FieldError>
      ))}
    </Field>
  );
}

function ReferenceFile({
  index,
  reference,
  oversized,
  errors,
  actions,
}: {
  readonly index: number;
  readonly reference: SkillReference;
  readonly oversized: boolean;
  readonly errors: readonly string[];
  readonly actions: ReferenceActions;
}) {
  const { t, i18n } = useLingui();
  const fileName =
    skillReferenceFileName(reference.path) ?? reference.path.slice(SKILL_REFERENCES_DIR.length);
  return (
    <div
      className="border-border rounded-container flex flex-col gap-2 border p-3"
      data-testid="bot-skill-reference"
    >
      <div className="flex items-center gap-2">
        <FileText className="text-muted-foreground size-4 shrink-0" aria-hidden="true" />
        <span className="text-muted-foreground text-label">{SKILL_REFERENCES_DIR}</span>
        <Input
          aria-label={t`File name`}
          data-testid="bot-skill-reference-name"
          aria-invalid={errors.length > 0}
          value={fileName}
          onChange={(event) => actions.rename(index, event.target.value)}
        />
        <Button
          variant="ghost"
          size="small"
          iconOnly
          aria-label={i18n._(msg({ message: `Delete ${ph({ fileName })}` }))}
          data-testid="bot-skill-reference-delete"
          onClick={() => actions.remove(index)}
        >
          <Trash2 />
        </Button>
      </div>
      <Textarea
        aria-label={i18n._(msg({ message: `Contents of ${ph({ fileName })}` }))}
        aria-invalid={errors.length > 0}
        data-testid="bot-skill-reference-content"
        rows={8}
        className="font-mono"
        value={reference.content}
        onChange={(event) => actions.edit(index, event.target.value)}
      />
      <FieldDescription>
        {`${String(skillTextLength(reference.content))} / ${String(SKILL_REFERENCE_MAX_CHARS)}`}
        {oversized &&
          ` · ${t`Too long for a bot to read in one go; it will only see the beginning. Split it into smaller files.`}`}
      </FieldDescription>
      {errors.map((error) => (
        <FieldError key={error}>{error}</FieldError>
      ))}
    </div>
  );
}
