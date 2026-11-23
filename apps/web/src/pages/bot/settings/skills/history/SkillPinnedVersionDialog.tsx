// 钉住版本的只读弹窗（SIGLA-2492，ADR-0307 §9.1 / §9.2）：Routine 表单与提议卡上「看正文」（一个版本）/「看改动」（钉住的旧版 → 新版的
// 字段 diff）。版本内容不可变，按需取。
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { BotOwnerSession } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useBotSkillVersion } from "@sigla/skills";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { SkillDiffView } from "./SkillDiffView";
import { VersionContent } from "./SkillVersionDialog";

export interface SkillPinnedVersionTarget {
  readonly skillId: string;
  /** 显示名（标题或 name）。 */
  readonly label: string;
  /** 要看的版本；给了 `from` 即看 `from → version` 的改动。 */
  readonly version: number;
  readonly from?: number;
}

export function SkillPinnedVersionDialog({
  session,
  target,
  onClose,
}: {
  readonly session: BotOwnerSession;
  readonly target: SkillPinnedVersionTarget;
  readonly onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const newer = useBotSkillVersion(
    session,
    target.skillId,
    target.version,
    ACTIVE_MARKET_DATA_DEMAND,
  );
  const older = useBotSkillVersion(
    session,
    target.skillId,
    target.from ?? null,
    ACTIVE_MARKET_DATA_DEMAND,
  );
  const comparing = target.from !== undefined;
  const label = target.label;
  const version = String(target.version);
  const from = String(target.from ?? "");
  const loading = newer.isPending || (comparing && older.isPending);
  const failed = newer.isError || (comparing && older.isError);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="lg" data-testid="routine-skill-version-dialog">
        <DialogHeader>
          <DialogTitle>
            {comparing
              ? i18n._(msg({ message: `${label}: v${from} → v${version}` }))
              : i18n._(msg({ message: `${label} · v${version}` }))}
          </DialogTitle>
          <DialogDescription>
            {comparing
              ? t`What changes if the routine uses the newer version.`
              : t`This is the exact version the routine runs with.`}
          </DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto">
          {failed ? (
            <p className="text-muted-foreground text-body" role="alert">
              {t`This version’s content has been cleared.`}
            </p>
          ) : loading || newer.data === undefined ? (
            <Skeleton className="h-40 w-full" />
          ) : comparing && older.data !== undefined ? (
            <SkillDiffView
              older={older.data}
              newer={newer.data}
              testId="routine-skill-version-diff"
            />
          ) : (
            <VersionContent content={newer.data} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
