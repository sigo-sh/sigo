// History tab 的版本弹窗（SIGLA-2484，ADR-0307 §7.3）：View（只读看那一版）/ Compare with current（那一版 → 当前）/ Restore 与 Undo（先列将
// 跳过的版本与「当前 → 目标」diff，确认后复制成新版本）。版本内容按需取（不可变，取过不重拉）。
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND, type MarketDataDemand } from "@sigla/shared-kernel";
import {
  useBotSkillVersion,
  useRestoreBotSkill,
  type SkillDetail,
  type SkillVersionContent,
  type SkillVersionSummary,
} from "@sigla/skills";
import { BotSkillError, skillReferenceFileName, skillRestoreSkips } from "@sigla/skills/shell";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { toast } from "@sigla/uikit/ui/sonner";

import { skillFailureText } from "../skillEditorCopy";
import { SkillDiffView } from "./SkillDiffView";

const DEMAND: MarketDataDemand = ACTIVE_MARKET_DATA_DEMAND;

export type SkillVersionAction =
  | { readonly kind: "view"; readonly version: number }
  | { readonly kind: "compare"; readonly version: number }
  /** 恢复到 `version`；undo = 恢复到当前版本的父版本。 */
  | { readonly kind: "restore" | "undo"; readonly version: number };

export function SkillVersionDialog({
  session,
  skill,
  history,
  action,
  onClose,
}: {
  readonly session: BotOwnerSession;
  readonly skill: SkillDetail;
  readonly history: readonly SkillVersionSummary[];
  readonly action: SkillVersionAction;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const target = useBotSkillVersion(session, skill.skillId, action.version, DEMAND);
  const restore = useRestoreBotSkill(session);
  const version = String(action.version);
  const current = String(skill.currentVersion);
  const title =
    action.kind === "view"
      ? i18n._(msg({ message: `Version ${version}` }))
      : action.kind === "compare"
        ? i18n._(msg({ message: `v${version} compared with current (v${current})` }))
        : action.kind === "undo"
          ? i18n._(msg({ message: `Undo v${current}?` }))
          : i18n._(msg({ message: `Restore v${version}?` }));
  const confirm = () =>
    restore.mutate(
      { skillId: skill.skillId, version: action.version, baseVersion: skill.currentVersion },
      {
        onSuccess: () => {
          toast.success(i18n._(msg({ message: `Restored v${version} as a new version` })));
          onClose();
        },
      },
    );
  const restoring = action.kind === "restore" || action.kind === "undo";
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="lg" data-testid={`bot-skill-version-dialog-${action.kind}`}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {restoring && (
            <DialogDescription>
              {i18n._(
                msg({
                  message: `This copies v${version} into a new version. Nothing is deleted: every version stays in history.`,
                }),
              )}
            </DialogDescription>
          )}
        </DialogHeader>
        <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto">
          {target.data !== undefined ? (
            <DialogBody action={action} skill={skill} history={history} target={target.data} />
          ) : target.isError ? (
            <p className="text-muted-foreground text-body" role="alert">
              {t`This version’s content has been cleared.`}
            </p>
          ) : (
            <Skeleton className="h-40 w-full" />
          )}
        </div>
        {restore.error !== null && (
          <p
            className="text-destructive text-label"
            role="alert"
            data-testid="bot-skill-restore-error"
          >
            {skillFailureText(i18n, restore.error instanceof BotSkillError ? restore.error : null)}
          </p>
        )}
        {restoring && (
          <DialogFooter>
            <Button variant="outline" disabled={restore.isPending} onClick={onClose}>
              {t`Cancel`}
            </Button>
            <Button
              variant="primary"
              data-testid="bot-skill-restore-confirm"
              disabled={target.data === undefined}
              loading={restore.isPending}
              onClick={confirm}
            >
              {action.kind === "undo" ? t`Undo` : t`Restore`}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DialogBody({
  action,
  skill,
  history,
  target,
}: {
  readonly action: SkillVersionAction;
  readonly skill: SkillDetail;
  readonly history: readonly SkillVersionSummary[];
  readonly target: SkillVersionContent;
}) {
  const { t, i18n } = useLingui();
  if (action.kind === "view") return <VersionContent content={target} />;
  if (action.kind === "compare") {
    return <SkillDiffView older={target} newer={skill} testId="bot-skill-version-diff" />;
  }
  const skipped = skillRestoreSkips(
    history.map((item) => item.version),
    action.version,
    skill.currentVersion,
  );
  const skippedList = skipped.map((item) => `v${String(item)}`).join(", ");
  return (
    <>
      {skipped.length > 0 && (
        <p className="text-warning text-label" data-testid="bot-skill-restore-skipped">
          {i18n._(
            msg({
              message: `These newer versions are skipped (they stay in history): ${skippedList}`,
            }),
          )}
        </p>
      )}
      <span className="text-label font-medium">{t`What changes`}</span>
      <SkillDiffView older={skill} newer={target} testId="bot-skill-restore-diff" />
    </>
  );
}

export function VersionContent({ content }: { readonly content: SkillVersionContent }) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-3" data-testid="bot-skill-version-content">
      <div className="flex flex-col gap-0.5">
        <span className="text-body font-medium">{content.title ?? content.name}</span>
        <span className="text-muted-foreground text-label">{content.name}</span>
      </div>
      <p className="text-body">{content.description}</p>
      <pre className="text-label border-border rounded-container border p-3 font-mono break-words whitespace-pre-wrap">
        {content.body}
      </pre>
      {content.references.map((reference) => (
        <section key={reference.path} className="flex flex-col gap-1">
          <span className="text-label font-medium">
            {skillReferenceFileName(reference.path) ?? reference.path}
          </span>
          <pre className="text-label border-border rounded-container border p-3 font-mono break-words whitespace-pre-wrap">
            {reference.content || t`(empty)`}
          </pre>
        </section>
      ))}
    </div>
  );
}
