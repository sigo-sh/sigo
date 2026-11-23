// bot 自写 skill 的确认卡（SIGLA-2490，ADR-0307 §8 / §7.6；`persistent_change`，24 h 截止）：新建显示全文（默认折叠前 20 行）、修改显示相对
// `baseVersion` 的字段 diff；`changeNote`、谁提的、写出后的信任与污染来源、不可训练标记。将让已启用的可信 skill 变不可信且没有目录描述时，
// 事先写明「将被停用」并给目录描述输入框（填了即保持启用）；新建不可信的同样可补。不支持带修改批准。web 直接确认（不动钱，同画像卡）。
// 读模型在 `@sigla/bot` 的 `skillWriteCardModel`，这里只渲染。界面文字是草稿，设计稿交付时由大佬过目（ADR-0307 §11）。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  EyeOff,
  ShieldAlert,
  Sparkles,
  XCircle,
} from "lucide-react";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useBotSkill,
  useBotSkillVersion,
  type SkillWriteCard,
  type SkillWriteCardStatus,
} from "@sigla/skills";
import {
  normalizeCatalogDescription,
  SKILL_DESCRIPTION_MAX_CHARS,
  skillWriteBodyPreview,
  skillWriteCardView,
} from "@sigla/skills/shell";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@sigla/uikit/ui/field";
import { Spinner } from "@sigla/uikit/ui/spinner";
import { Textarea } from "@sigla/uikit/ui/textarea";

import { SkillDiffView } from "@/pages/bot/settings/skills/history/SkillDiffView";

import { useApprovalSession } from "./approvalSession";
import { ApprovalSourceBlock } from "./ApprovalSourceBlock";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

export function BotSkillWriteCard({
  card,
  botName,
  answering,
  error,
  onAnswer,
}: {
  readonly card: SkillWriteCard;
  readonly botName: string;
  /** 这张卡的答复正在提交：批准 / 拒绝（另一键禁用）；没在提交 → null。 */
  readonly answering: "approve" | "decline" | null;
  readonly error: string | null;
  /** `catalogDescription` = 卡上补的目录描述（只随批准）。 */
  readonly onAnswer: (approved: boolean, catalogDescription?: string) => void;
}) {
  const { t, i18n } = useLingui();
  const session = useApprovalSession();
  const update = card.target.op === "update" ? card.target : null;
  const pending = card.status.kind === "pending";
  // 修改卡判「将被停用」要这份 skill 此刻的库状态；只在待确认时取
  const current = useBotSkill(session, pending ? (update?.skillId ?? null) : null, DEMAND).data;
  const view = skillWriteCardView(card, current ?? null);
  const [catalog, setCatalog] = useState("");
  const normalized = catalog.trim() === "" ? null : normalizeCatalogDescription(catalog);
  const invalid = catalog.trim() !== "" && normalized === null;
  const name = card.draft.title === "" ? card.draft.name : card.draft.title;
  const max = i18n.number(SKILL_DESCRIPTION_MAX_CHARS);

  return (
    <section
      data-testid={`bot-skill-write-card-${card.toolCallId}`}
      className="border-border rounded-container flex max-w-[560px] flex-col gap-3 border p-4"
    >
      <span className="text-muted-foreground text-label leading-4">
        {update === null ? t`Save this skill?` : t`Update this skill?`}
      </span>
      <ApprovalSourceBlock
        executionTargets={[]}
        readThirdPartyText={card.reasonCodes.includes("tainted_context")}
        taintSources={card.taintSources}
        skillsInContext={card.skillsInContext}
        untrustedDomains={null}
      />
      <div className="flex items-center gap-3">
        <span className="bg-fill-2 rounded-container flex size-9 shrink-0 items-center justify-center">
          <Sparkles className="size-[18px]" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span
            className="text-body block leading-5 font-medium break-words"
            data-testid="skill-write-name"
          >
            {name}
          </span>
          <span className="text-muted-foreground text-label block leading-4">
            {update === null
              ? i18n._(msg({ message: `New skill · ${ph({ name: card.draft.name })}` }))
              : i18n._(
                  msg({
                    message: `${ph({ name: card.draft.name })} · v${ph({ from: update.baseVersion })} → v${ph({ to: update.baseVersion + 1 })}`,
                    comment: "Skill update card, e.g. “funding-review · v3 → v4”",
                  }),
                )}
          </span>
        </span>
        <Badge
          variant="secondary"
          color={view.writtenTrust === "trusted" ? "default" : "orange"}
          data-testid="skill-write-trust"
        >
          {view.writtenTrust === "trusted" ? t`Trusted` : t`Unverified`}
        </Badge>
      </div>
      <p className="text-body leading-5 break-words" data-testid="skill-write-change-note">
        {card.changeNote}
      </p>
      <span className="text-muted-foreground text-label leading-4">
        {card.origin === "user_requested"
          ? t`You asked for this in this conversation.`
          : i18n._(msg({ message: `${ph({ botName })} suggested this in this conversation.` }))}
      </span>
      {update === null ? (
        <NewSkillBody body={card.draft.body} />
      ) : (
        <UpdateDiff card={card} skillId={update.skillId} baseVersion={update.baseVersion} />
      )}
      {view.writtenTrust === "untrusted" && (
        <Notice icon="shield" testId="skill-write-untrusted-note">
          {t`It will be saved as unverified because this conversation read third-party content. Approving doesn’t make it trusted.`}
        </Notice>
      )}
      {view.noTraining && (
        <Notice icon="eye" testId="skill-write-no-training">
          {t`This version can’t be read by models that may retain or train on data.`}
        </Notice>
      )}
      {pending && view.willDisable && (
        <Notice icon="alert" testId="skill-write-will-disable">
          {t`This skill will be turned off: it becomes unverified and has no catalog description. Add one below to keep it on.`}
        </Notice>
      )}
      {pending && view.offersCatalogDescription && (
        <Field>
          <FieldLabel htmlFor={`skill-write-catalog-${card.approvalId}`}>
            {t`Catalog description`}
          </FieldLabel>
          <Textarea
            id={`skill-write-catalog-${card.approvalId}`}
            data-testid="skill-write-catalog-input"
            value={catalog}
            placeholder={t`In your own words: what this skill does and when bots should use it.`}
            onChange={(event) => setCatalog(event.target.value)}
          />
          <FieldDescription>
            {view.willDisable
              ? t`Optional. With it, the skill stays on.`
              : t`Optional. Without it, the new skill is saved turned off.`}
          </FieldDescription>
          {invalid && (
            <FieldError>
              {i18n._(msg({ message: `Write up to ${ph({ max })} characters.` }))}
            </FieldError>
          )}
        </Field>
      )}
      {pending ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="small"
            variant="primary"
            loading={answering === "approve"}
            disabled={answering === "decline" || invalid}
            onClick={() => onAnswer(true, normalized ?? undefined)}
            data-testid="skill-write-confirm"
          >
            {update === null ? t`Save skill` : t`Update skill`}
          </Button>
          <Button
            type="button"
            size="small"
            variant="ghost"
            loading={answering === "decline"}
            disabled={answering === "approve"}
            onClick={() => onAnswer(false)}
            data-testid="skill-write-decline"
          >
            {t`Decline`}
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-2" data-testid="skill-write-status">
          <StatusLine status={card.status} />
        </div>
      )}
      {error !== null && (
        <span role="alert" className="text-destructive text-label leading-4">
          {error}
        </span>
      )}
    </section>
  );
}

/** 新建：全文，超过 20 行默认折叠。 */
function NewSkillBody({ body }: { readonly body: string }) {
  const { i18n } = useLingui();
  const [expanded, setExpanded] = useState(false);
  const { preview, hiddenLines } = skillWriteBodyPreview(body);
  return (
    <div className="flex flex-col gap-1.5">
      <pre
        className="bg-fill-2 rounded-control text-caption px-2.5 py-2 font-mono break-words whitespace-pre-wrap"
        data-testid="skill-write-body"
      >
        {expanded ? body : preview}
      </pre>
      {hiddenLines > 0 && (
        <Button
          type="button"
          size="small"
          variant="ghost"
          className="self-start"
          onClick={() => setExpanded((open) => !open)}
          data-testid="skill-write-body-toggle"
        >
          {expanded
            ? i18n._(msg`Show less`)
            : i18n._(msg({ message: `Show ${ph({ count: hiddenLines })} more lines` }))}
        </Button>
      )}
    </div>
  );
}

/** 修改：相对 `baseVersion` 的字段 diff（那一版内容现取；版本不可变，取过不再拉）。 */
function UpdateDiff({
  card,
  skillId,
  baseVersion,
}: {
  readonly card: SkillWriteCard;
  readonly skillId: string;
  readonly baseVersion: number;
}) {
  const { t } = useLingui();
  const base = useBotSkillVersion(useApprovalSession(), skillId, baseVersion, DEMAND);
  if (base.data === undefined) {
    return base.isError ? (
      <span className="text-muted-foreground text-label">{t`The earlier version is no longer available.`}</span>
    ) : (
      <Spinner />
    );
  }
  return (
    <SkillDiffView
      older={base.data}
      newer={{ ...card.draft, title: card.draft.title === "" ? null : card.draft.title }}
      testId="skill-write-diff"
    />
  );
}

function Notice({
  icon,
  testId,
  children,
}: {
  readonly icon: "shield" | "eye" | "alert";
  readonly testId: string;
  readonly children: string;
}) {
  const Icon = icon === "shield" ? ShieldAlert : icon === "eye" ? EyeOff : AlertCircle;
  return (
    <div
      className="bg-fill-2 rounded-control flex items-start gap-2 px-2.5 py-2"
      data-testid={testId}
    >
      <Icon className="text-warning mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span className="text-label leading-4">{children}</span>
    </div>
  );
}

function StatusLine({ status }: { readonly status: SkillWriteCardStatus }) {
  const { t, i18n } = useLingui();
  switch (status.kind) {
    case "pending":
      return null;
    case "saved":
      return (
        <>
          <CheckCircle2 className="text-long size-3.5 shrink-0" aria-hidden="true" />
          <span className="text-muted-foreground text-label leading-4">
            {i18n._(
              msg({
                message: `Saved · ${ph({ name: status.change.name })} v${ph({ version: status.change.version })}`,
              }),
            )}
          </span>
        </>
      );
    case "declined":
      return (
        <>
          <XCircle className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
          <span className="text-muted-foreground text-label leading-4">{t`Declined`}</span>
        </>
      );
    case "expired":
      return (
        <>
          <Clock className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
          <span className="text-muted-foreground text-label leading-4">
            {t`Expired. Nothing was changed.`}
          </span>
        </>
      );
    case "failed":
      return (
        <>
          <AlertCircle className="text-muted-foreground size-3.5 shrink-0" aria-hidden="true" />
          <span className="text-muted-foreground text-label leading-4">
            {status.error === "skill_changed"
              ? t`Not saved: the skill changed before you approved. Ask again if you still want it.`
              : t`Couldn’t save this`}
          </span>
        </>
      );
  }
}
