// Skill 谱系与级联撤销（SIGLA-2491，ADR-0307 §7.4）：
// - `SkillRevocationDialog`：撤销预览 + 确认。根 = 这个 skill（危险区「Revoke and trace descendants」）或一个污染来源（来源与信任面板
//   「Find skills from this source」）；列各受影响 skill 回到哪版或停用，确认后服务端一个事务落地。预览之后库变了，服务端拒并带新预览，
//   这里提示后重拉（「因此不生效的 Routine」随 Routine 引用票补）；
// - `SkillRevocationSteps`：步骤列表（删除确认框列后代也用它）；
// - `SkillDerivedFromList`：「派生自」行，点开看对应版本；被删的 skill 只剩 id + 版本 + hash 快照。
// 视觉以设计稿票为准；界面文字是草稿。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND, type MarketDataDemand } from "@sigla/shared-kernel";
import {
  useBotSkillRevocationPreview,
  useBotSkillVersion,
  useRevokeBotSkills,
  type SkillDerivationView,
  type SkillRevocationRoot,
  type SkillRevocationStepView,
} from "@sigla/skills";
import { BotSkillError } from "@sigla/skills/shell";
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
import { Skeleton } from "@sigla/uikit/ui/skeleton";
import { toast } from "@sigla/uikit/ui/sonner";

import { officialSkillCopyOf } from "@/platform/bot/officialSkillCopy";

import { skillFailureText } from "../skillEditorCopy";
import { VersionContent } from "./SkillVersionDialog";

const DEMAND: MarketDataDemand = ACTIVE_MARKET_DATA_DEMAND;

/** 一步的处置文字：根停用 / 回到 vN / 停用（没有可回的版本）。 */
function StepRow({ step }: { readonly step: SkillRevocationStepView }) {
  const { t, i18n } = useLingui();
  const from = String(step.fromVersion);
  const to = step.action === "revert" ? String(step.toVersion) : "";
  const outcome =
    step.action === "revert"
      ? i18n._(msg({ message: `Back to v${to} from v${from}` }))
      : step.root
        ? t`Turned off`
        : t`Turned off (no earlier version without it)`;
  return (
    <li
      className="flex items-center justify-between gap-3 px-4 py-3"
      data-testid={`bot-skill-revocation-step-${step.skillId}`}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="text-body truncate">{step.label}</span>
        {!step.enabled && <Badge variant="secondary">{t`Disabled`}</Badge>}
      </span>
      <span className="text-muted-foreground text-label flex shrink-0 items-center gap-2">
        {outcome}
        {step.action === "revert" && step.toTrust === "untrusted" && (
          <Badge variant="secondary" color="orange">
            {t`Unverified`}
          </Badge>
        )}
      </span>
    </li>
  );
}

export function SkillRevocationSteps({
  steps,
}: {
  readonly steps: readonly SkillRevocationStepView[];
}) {
  return (
    <ul
      className="border-border rounded-container divide-border flex flex-col divide-y border"
      data-testid="bot-skill-revocation-steps"
    >
      {steps.map((step) => (
        <StepRow key={step.skillId} step={step} />
      ))}
    </ul>
  );
}

/** 预览 + 确认。`root` 为 null = 关着。 */
export function SkillRevocationDialog({
  session,
  root,
  onClose,
}: {
  readonly session: BotOwnerSession;
  readonly root: SkillRevocationRoot | null;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const preview = useBotSkillRevocationPreview(session, root, DEMAND);
  const revoke = useRevokeBotSkills(session);
  const error = revoke.error instanceof BotSkillError ? revoke.error : null;
  const steps = preview.data?.steps ?? [];
  const fromSkill = root?.kind === "skill";
  return (
    <Dialog
      open={root !== null}
      onOpenChange={(open) => {
        if (!open) {
          revoke.reset();
          onClose();
        }
      }}
    >
      <DialogContent size="lg" data-testid="bot-skill-revocation-dialog">
        <DialogHeader>
          <DialogTitle>
            {fromSkill ? t`Revoke and trace descendants` : t`Skills from this source`}
          </DialogTitle>
          <DialogDescription>
            {fromSkill
              ? t`This skill is turned off. Skills made from it go back to their last version without it, or are turned off if there isn’t one.`
              : t`Skills that came from this source go back to their last version without it, or are turned off if there isn’t one.`}
          </DialogDescription>
        </DialogHeader>
        {preview.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : preview.isError ? (
          <p className="text-destructive text-label" role="alert">
            {t`Couldn’t check which skills are affected. Try again.`}
          </p>
        ) : steps.length === 0 ? (
          <p className="text-muted-foreground text-body" data-testid="bot-skill-revocation-empty">
            {t`No skills in your library come from this source.`}
          </p>
        ) : (
          <>
            <SkillRevocationSteps steps={steps} />
          </>
        )}
        {revoke.isError && (
          <p className="text-destructive text-label" role="alert">
            {skillFailureText(i18n, error)}
          </p>
        )}
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            {t`Cancel`}
          </Button>
          <Button
            variant="destructive"
            data-testid="bot-skill-revocation-confirm"
            // 不随后台重拉置灰（失焦回来重拉时会吞点击）：预览过期由服务端重解比对兜底（`revocation_changed`）
            disabled={root === null || steps.length === 0}
            loading={revoke.isPending}
            onClick={() => {
              if (root === null) return;
              revoke.mutate(
                { root, expected: steps },
                {
                  onSuccess: (result) => {
                    const count = i18n.number(result.steps.length);
                    toast.success(i18n._(msg({ message: `Rolled back ${count} skills` })));
                    onClose();
                  },
                },
              );
            }}
          >
            {t`Roll back`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 「派生自」：现有 skill 可点开看那一版；已删的只剩快照。 */
export function SkillDerivedFromList({
  session,
  derivedFrom,
}: {
  readonly session: BotOwnerSession;
  readonly derivedFrom: readonly SkillDerivationView[];
}) {
  const { t, i18n } = useLingui();
  const [open, setOpen] = useState<SkillDerivationView | null>(null);
  // 复制为我的派生自官方 skill（SIGLA-2494）：显示官方标题（本地化）+「Official」
  const derivationLabel = (item: SkillDerivationView) => {
    const copy = item.officialKey === null ? null : officialSkillCopyOf(item.officialKey);
    return copy === null
      ? (item.label ?? "")
      : i18n._(msg({ message: `${ph({ title: i18n._(copy.title) })} (Official)` }));
  };
  return (
    <>
      <ul className="flex flex-col gap-1" data-testid="bot-skill-derived-from">
        {derivedFrom.map((item) => {
          const version = String(item.version);
          const hash = (item.contentHash ?? "").slice(0, 12);
          return (
            <li key={`${item.skillId}@${version}`} className="flex items-center gap-2">
              {item.label === null ? (
                <span className="text-muted-foreground break-all">
                  {i18n._(
                    msg({
                      message: `Deleted skill · v${version} · ${hash}`,
                    }),
                  )}
                </span>
              ) : (
                <Button
                  variant="link"
                  size="small"
                  className="h-auto p-0"
                  data-testid={`bot-skill-derived-from-item-${item.skillId}`}
                  onClick={() => setOpen(item)}
                >
                  {`${derivationLabel(item)} · v${version}`}
                </Button>
              )}
              {item.trust === "untrusted" && (
                <Badge variant="secondary" color="orange">
                  {t`Unverified`}
                </Badge>
              )}
            </li>
          );
        })}
      </ul>
      {open !== null && (
        <DerivedVersionDialog session={session} item={open} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

function DerivedVersionDialog({
  session,
  item,
  onClose,
}: {
  readonly session: BotOwnerSession;
  readonly item: SkillDerivationView;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const content = useBotSkillVersion(session, item.skillId, item.version, DEMAND);
  const version = String(item.version);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="lg" data-testid="bot-skill-derived-version-dialog">
        <DialogHeader>
          <DialogTitle>{i18n._(msg({ message: `Version ${version}` }))}</DialogTitle>
        </DialogHeader>
        {content.data !== undefined ? (
          <VersionContent content={content.data} />
        ) : content.isError ? (
          <p className="text-muted-foreground text-body">{t`This version’s content has been cleared.`}</p>
        ) : (
          <Skeleton className="h-40 w-full" />
        )}
      </DialogContent>
    </Dialog>
  );
}
