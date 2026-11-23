// 导入（ADR-0307 §2 / §5）：库页 Import → 粘贴 SKILL.md（SIGLA-2486）或上传 `.md` / `.zip` / `.skill`（选文件 / 拖放，SIGLA-2487）→
// 即时预览（frontmatter 字段、正文、参考资料、已忽略字段含 `allowed-tools`、已丢弃文件与被正文提到的丢弃、扫描结果、容量占用与超出量）→
// 确认后落库为**停用**、不可信。预览与 DO 用同一份纯函数（`parseSkillUpload` / `parseSkillMarkdown` / `validateSkillDraft` /
// `scanSkillDraft`），服务端为准。撞名：改名（建议名 `-2`）或覆盖同名生成新版本。视觉以设计稿票为准。
import { useState } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";

import type { BotOwnerSession } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND, type MarketDataDemand } from "@sigla/shared-kernel";
import {
  useBotSkill,
  useBotSkills,
  useBotSkillUsage,
  useImportBotSkill,
  type SkillSummary,
  type SkillUploadParse,
} from "@sigla/skills";
import {
  BotSkillError,
  parseSkillMarkdown,
  parseSkillUpload,
  scanSkillDraft,
  skillContentChars,
  skillImportCapacity,
  suggestSkillName,
  validateSkillDraft,
} from "@sigla/skills/shell";
import { Button } from "@sigla/uikit/ui/button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { Input } from "@sigla/uikit/ui/input";
import { Label } from "@sigla/uikit/ui/label";
import { toast } from "@sigla/uikit/ui/sonner";
import { Textarea } from "@sigla/uikit/ui/textarea";

import { SKILL_ISSUE_COPY, skillFailureText } from "../skillEditorCopy";
import { bytesToBase64, readSkillUpload, type SkillUploadSource } from "../skillFiles";
import {
  SKILL_IGNORED_REASON_COPY,
  SKILL_IMPORT_ISSUE_COPY,
  skillScanFindingText,
} from "../skillTrustCopy";
import {
  ImportCapacityRow,
  ImportDroppedRow,
  ImportReferencesRow,
  ImportScanRow,
  PreviewRow,
} from "./SkillImportPreviewRows";
import { SkillUploadDropZone } from "./SkillUploadDropZone";

const DEMAND: MarketDataDemand = ACTIVE_MARKET_DATA_DEMAND;

export function SkillImportDialog({
  session,
  open,
  onOpenChange,
  initialUpload = null,
}: {
  readonly session: BotOwnerSession;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** 库页拖放进来的文件：打开即带着它预览。 */
  readonly initialUpload?: SkillUploadSource | null;
}) {
  const { t } = useLingui();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg" data-testid="bot-skill-import-dialog">
        <DialogHeader>
          <DialogTitle>{t`Import a skill`}</DialogTitle>
          <DialogDescription>
            {t`Upload a .md, .zip or .skill file, or paste a SKILL.md. Imported skills are marked Unverified and start turned off: your bots treat them as outside text, and anything they do with money always waits for your confirmation.`}
          </DialogDescription>
        </DialogHeader>
        {/* 关上即卸载：下次打开是全新的草稿（不存草稿，§3.1） */}
        {open && (
          <ImportForm
            session={session}
            initialUpload={initialUpload}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** 粘贴文本 / 上传文件 → 解析结果（粘贴没有「已丢弃」）；什么都没给 → null。 */
function parseSource(upload: SkillUploadSource | null, text: string): SkillUploadParse | null {
  if (upload !== null) {
    return upload.bytes === null
      ? { ok: false, issue: "too_large" }
      : parseSkillUpload(upload.name, upload.bytes);
  }
  if (text.trim() === "") return null;
  const parsed = parseSkillMarkdown(text);
  return parsed.ok
    ? { ok: true, parsed: { ...parsed.parsed, dropped: [], droppedReferenced: [] } }
    : parsed;
}

function ImportForm({
  session,
  initialUpload,
  onDone,
}: {
  readonly session: BotOwnerSession;
  readonly initialUpload: SkillUploadSource | null;
  readonly onDone: () => void;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const library = useBotSkills(session, DEMAND).data ?? [];
  const usage = useBotSkillUsage(session, DEMAND).data ?? null;
  const importSkill = useImportBotSkill(session);
  const [text, setText] = useState("");
  const [upload, setUpload] = useState<SkillUploadSource | null>(initialUpload);
  const [nameEdit, setNameEdit] = useState<string | null>(null);
  const [overwrite, setOverwrite] = useState(false);

  const parsed = parseSource(upload, text);
  const fileDraft = parsed?.ok === true ? parsed.parsed.draft : null;
  const name = nameEdit ?? fileDraft?.name ?? "";
  const draft = fileDraft === null ? null : { ...fileDraft, name };
  const validation = draft === null ? null : validateSkillDraft(draft);
  const scan =
    validation?.ok === true ? scanSkillDraft(validation.draft, { trusted: false }) : null;
  const existing = findByName(library, name);
  const overwriting = existing !== null && overwrite;
  // 覆盖同名时拿被覆盖 skill 的当前内容量算导入后的库容量
  const replaced = useBotSkill(session, overwriting ? existing.skillId : null, DEMAND).data;
  const capacity =
    draft === null || usage === null
      ? null
      : skillImportCapacity({
          draft,
          usage,
          replacedChars: overwriting
            ? replaced === undefined
              ? 0
              : skillContentChars(replaced)
            : null,
        });
  const nameIssue =
    validation?.ok === false
      ? (validation.issues.find((issue) => issue.field === "name") ?? null)
      : null;
  const blocking =
    validation === null ||
    !validation.ok ||
    scan?.verdict === "rejected" ||
    (existing !== null && !overwrite);
  const error = importSkill.error instanceof BotSkillError ? importSkill.error : null;

  const resetTarget = () => {
    setNameEdit(null);
    setOverwrite(false);
    importSkill.reset();
  };

  const takeFile = async (file: File) => {
    const source = await readSkillUpload(file);
    setUpload(source);
    resetTarget();
  };

  const submit = () => {
    if (draft === null) return;
    const source =
      upload?.bytes != null
        ? { file: { name: upload.name, base64: bytesToBase64(upload.bytes) } }
        : { text };
    importSkill.mutate(
      {
        ...source,
        ...(nameEdit === null ? {} : { name }),
        ...(overwriting && existing !== null
          ? { overwrite: { skillId: existing.skillId, baseVersion: existing.currentVersion } }
          : {}),
      },
      {
        onSuccess: (skill) => {
          toast.success(
            i18n._(
              msg({ message: `Imported ${skill.name}. It’s turned off until you review it.` }),
            ),
          );
          onDone();
          void navigate({
            to: "/$locale/bot/skills/$skillId",
            params: { locale, skillId: skill.skillId },
          });
        },
        onError: (failure) => {
          // 服务端撞名（列表还没刷到）：带建议名，改名后再导
          if (failure instanceof BotSkillError && failure.suggestedName !== null) {
            setNameEdit(failure.suggestedName);
          }
        },
      },
    );
  };

  return (
    <>
      <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto">
        <SkillUploadDropZone
          upload={upload}
          onFile={(file) => void takeFile(file)}
          onRemove={() => {
            setUpload(null);
            resetTarget();
          }}
        />

        {upload === null && (
          <Field>
            <FieldLabel htmlFor="skill-import-text">{t`Or paste SKILL.md`}</FieldLabel>
            <Textarea
              id="skill-import-text"
              data-testid="bot-skill-import-text"
              className="min-h-40 font-mono"
              placeholder={t`Paste the full SKILL.md here, starting with the --- block.`}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                resetTarget();
              }}
            />
          </Field>
        )}
        {parsed?.ok === false && (
          <FieldError data-testid="bot-skill-import-issue">
            {i18n._(SKILL_IMPORT_ISSUE_COPY[parsed.issue])}
          </FieldError>
        )}

        {draft !== null && parsed?.ok === true && (
          <div className="flex flex-col gap-4" data-testid="bot-skill-import-preview">
            <Field>
              <FieldLabel htmlFor="skill-import-name">{t`Name`}</FieldLabel>
              <Input
                id="skill-import-name"
                data-testid="bot-skill-import-name"
                value={name}
                onChange={(event) => setNameEdit(event.target.value)}
              />
              {nameIssue !== null && (
                <FieldError>{i18n._(SKILL_ISSUE_COPY[nameIssue.code])}</FieldError>
              )}
              {existing !== null && (
                <div className="flex flex-col gap-2" data-testid="bot-skill-import-name-taken">
                  <FieldDescription>
                    {t`You already have a skill with this name. Rename this one, or replace that skill’s content with a new version.`}
                  </FieldDescription>
                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      variant="secondary"
                      size="small"
                      data-testid="bot-skill-import-suggest"
                      onClick={() => {
                        setNameEdit(
                          suggestSkillName(
                            name,
                            (candidate) => findByName(library, candidate) !== null,
                          ),
                        );
                        setOverwrite(false);
                      }}
                    >
                      {t`Use a new name`}
                    </Button>
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id="skill-import-overwrite"
                        data-testid="bot-skill-import-overwrite"
                        checked={overwrite}
                        onCheckedChange={(checked) => setOverwrite(checked === true)}
                      />
                      <Label htmlFor="skill-import-overwrite">{t`Replace it with a new version`}</Label>
                    </div>
                  </div>
                </div>
              )}
            </Field>

            <PreviewRow label={t`Description (as written in the file)`}>
              <span data-testid="bot-skill-import-description">{draft.description || "—"}</span>
            </PreviewRow>
            {draft.title !== "" && <PreviewRow label={t`Title`}>{draft.title}</PreviewRow>}
            <PreviewRow label={t`Instructions`}>
              <pre className="bg-muted text-label rounded-container max-h-48 overflow-auto p-3 whitespace-pre-wrap">
                {draft.body}
              </pre>
            </PreviewRow>
            <ImportReferencesRow references={draft.references} />
            {validation?.ok === false && (
              <ul className="text-destructive text-label list-disc pl-5" role="alert">
                {validation.issues.flatMap((issue) =>
                  issue.field === "name"
                    ? []
                    : [
                        <li
                          key={`${issue.field}-${issue.code}-${issue.path ?? issue.connector ?? issue.key ?? ""}`}
                        >
                          {`${issue.path ?? issue.key ?? issue.field}: ${i18n._(SKILL_ISSUE_COPY[issue.code])}`}
                        </li>,
                      ],
                )}
              </ul>
            )}

            {parsed.parsed.ignored.length > 0 && (
              <PreviewRow label={t`Ignored`}>
                <ul className="flex flex-col gap-1" data-testid="bot-skill-import-ignored">
                  {parsed.parsed.ignored.map((item) => (
                    <li key={item.key} className="text-label flex items-center gap-2">
                      <code>{item.key}</code>
                      <span className="text-muted-foreground">
                        {i18n._(SKILL_IGNORED_REASON_COPY[item.reason])}
                      </span>
                    </li>
                  ))}
                </ul>
              </PreviewRow>
            )}

            <ImportDroppedRow
              dropped={parsed.parsed.dropped}
              referenced={parsed.parsed.droppedReferenced}
            />

            {scan !== null && <ImportScanRow scan={scan} />}

            {capacity !== null && <ImportCapacityRow capacity={capacity} />}
          </div>
        )}

        {importSkill.isError && (
          <div className="text-destructive text-label flex flex-col gap-1" role="alert">
            <span data-testid="bot-skill-import-error">
              {error?.importIssue == null
                ? skillFailureText(i18n, error)
                : i18n._(SKILL_IMPORT_ISSUE_COPY[error.importIssue])}
            </span>
            {error?.findings.map((finding) => (
              <span key={`${finding.rule}-${finding.location}-${String(finding.line)}`}>
                {skillScanFindingText(i18n, finding)}
              </span>
            ))}
          </div>
        )}
      </div>
      <DialogFooter>
        <Button variant="secondary" onClick={onDone}>
          {t`Cancel`}
        </Button>
        <Button
          variant="primary"
          data-testid="bot-skill-import-confirm"
          disabled={blocking}
          loading={importSkill.isPending}
          onClick={submit}
        >
          {overwriting ? t`Import as new version` : t`Import`}
        </Button>
      </DialogFooter>
    </>
  );
}

/** 库里同名（不分大小写）的 skill；没有 → null。 */
function findByName(library: readonly SkillSummary[], name: string): SkillSummary | null {
  const lower = name.trim().toLowerCase();
  return lower === ""
    ? null
    : (library.find((skill) => skill.name.toLowerCase() === lower) ?? null);
}
