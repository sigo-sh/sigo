// Skill 详情的危险区（SIGLA-2485，ADR-0307 §3.3 / §7.3）：所有者手建的 skill 只有删除（不做 undo）——按钮 → 页内确认框（二次确认）→
// 硬删。服务端同一事务删条目与全部版本，线程里的副本换成 `[skill removed]`，bot 据此写的回复保留。成功后回库页。
// 级联撤销（SIGLA-2491，§7.4）：危险区「Revoke and trace descendants」；确认框列出派生自它的 skill，可勾「同时连带撤销」（同一事务）。
// 引用它的 Routine（SIGLA-2492，§9.4）：确认框列「这些 Routine 将不再运行」。视觉以设计稿票为准。
import { useState } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";

import type { BotOwnerSession } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useBotSkillRevocationPreview, useDeleteBotSkill, type SkillDetail } from "@sigla/skills";
import { skillDisplayLabel, skillRevocationDescendants } from "@sigla/skills/shell";
import { SettingsSection } from "@sigla/uikit";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@sigla/uikit/ui/alert-dialog";
import { Button } from "@sigla/uikit/ui/button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import { Label } from "@sigla/uikit/ui/label";
import { toast } from "@sigla/uikit/ui/sonner";

import { SkillRevocationDialog, SkillRevocationSteps } from "./history/SkillLineage";

export function SkillDeleteSection({
  session,
  skill,
}: {
  readonly session: BotOwnerSession;
  readonly skill: SkillDetail;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const [revoking, setRevoking] = useState(false);
  return (
    <SettingsSection title={t`Danger zone`} data-testid="bot-skill-danger-zone">
      <div className="flex items-start justify-between gap-4">
        <span className="flex flex-col gap-0.5">
          <span className="text-body-lg font-medium">{t`Revoke and trace descendants`}</span>
          <span className="text-muted-foreground text-label">
            {t`Turns this skill off and rolls back skills your bots made from it.`}
          </span>
        </span>
        <Button
          variant="secondary"
          data-testid="bot-skill-revoke"
          onClick={() => setRevoking(true)}
        >
          {t`Revoke…`}
        </Button>
      </div>
      <SkillRevocationDialog
        session={session}
        root={revoking ? { kind: "skill", skillId: skill.skillId } : null}
        onClose={() => setRevoking(false)}
      />
      <div className="flex items-start justify-between gap-4">
        <span className="flex flex-col gap-0.5">
          <span className="text-body-lg font-medium">{t`Delete skill`}</span>
          <span className="text-muted-foreground text-label">
            {t`Deletes this skill and all its versions. This can’t be undone.`}
          </span>
        </span>
        <Button variant="destructive" data-testid="bot-skill-delete" onClick={() => setOpen(true)}>
          {t`Delete…`}
        </Button>
      </div>
      <SkillDeleteDialog session={session} skill={skill} open={open} onOpenChange={setOpen} />
    </SettingsSection>
  );
}

function SkillDeleteDialog({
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
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const remove = useDeleteBotSkill(session);
  const label = skillDisplayLabel(skill);
  const [cascade, setCascade] = useState(false);
  // 派生自它的 skill（§7.4）：同一份级联撤销求解，去掉根自己（它要被删）
  const preview = useBotSkillRevocationPreview(
    session,
    open ? { kind: "skill", skillId: skill.skillId } : null,
    ACTIVE_MARKET_DATA_DEMAND,
  );
  const descendants = skillRevocationDescendants(preview.data?.steps ?? []);
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent size="sm" draggable={false} data-testid="bot-skill-delete-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>{i18n._(msg({ message: `Delete ${label}?` }))}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-2">
              <span>{t`The skill and all its versions are deleted. This can’t be undone.`}</span>
              <span data-testid="bot-skill-delete-thread-note">
                {t`Where bots read it or you used it in chats, it shows as “skill removed”. Replies your bots already wrote stay.`}
              </span>
              {descendants.length > 0 && (
                <div className="flex flex-col gap-2" data-testid="bot-skill-delete-descendants">
                  <span>{t`These skills were made from it:`}</span>
                  <SkillRevocationSteps steps={descendants} />
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="skill-delete-cascade"
                      data-testid="bot-skill-delete-cascade"
                      checked={cascade}
                      onCheckedChange={(checked) => setCascade(checked === true)}
                    />
                    <Label htmlFor="skill-delete-cascade">{t`Also roll these back`}</Label>
                  </div>
                </div>
              )}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel size="small" disabled={remove.isPending}>
            {t`Cancel`}
          </AlertDialogCancel>
          <AlertDialogAction
            size="small"
            variant="destructive"
            disabled={remove.isPending}
            data-testid="bot-skill-delete-confirm"
            onClick={(event) => {
              event.preventDefault();
              // mutateAsync：成功后详情被移出库、本对话框随详情卸载，逐次 mutate 回调不再触发——后续动作挂在 Promise 上
              void remove
                .mutateAsync({ skillId: skill.skillId, cascade: cascade && descendants.length > 0 })
                .then(
                  () => {
                    onOpenChange(false);
                    toast.success(i18n._(msg({ message: `Deleted ${label}` })));
                    void navigate({ to: "/$locale/bot/skills", params: { locale } });
                  },
                  () => toast.error(t`Couldn’t delete this skill. Please try again.`),
                );
            }}
          >
            {t`Delete`}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
