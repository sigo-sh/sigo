// Skill 详情的 History tab（SIGLA-2484，ADR-0307 §7.1–§7.3）：版本行（vN、来源、写入者、时间、Change note、信任徽章），每行 View / Compare with
// current / Restore to this version；当前版本且父版本仍有内容时给 Undo。被保留策略裁掉的版本只剩元数据，显示「内容已清理」。
// 恢复 = 复制旧版本成新版本（信任复制自目标）；恢复到非父版本先列将跳过的版本与 diff。视觉以设计稿票为准。
import { useState } from "react";
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { RotateCcw, Undo2 } from "lucide-react";

import type { SkillOrigin } from "@sigla/agent-tooling";
import type { BotOwnerSession } from "@sigla/bot";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  formatDateTime,
  type MarketDataDemand,
} from "@sigla/shared-kernel";
import { useBotSkillVersions, type SkillDetail, type SkillVersionSummary } from "@sigla/skills";
import { skillUndoTarget } from "@sigla/skills/shell";
import { SettingsGroup } from "@sigla/uikit";
import { Badge } from "@sigla/uikit/ui/badge";
import { Button } from "@sigla/uikit/ui/button";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { SkillVersionDialog, type SkillVersionAction } from "./SkillVersionDialog";

const DEMAND: MarketDataDemand = ACTIVE_MARKET_DATA_DEMAND;

const ORIGIN_COPY: Readonly<Record<SkillOrigin, MessageDescriptor>> = {
  owner_edit: msg`Edited`,
  import: msg`Imported`,
  bot_write: msg`Written by a bot`,
  copy_official: msg`Copied from an official skill`,
  restore: msg`Restored`,
  cascade_revoke: msg`Rolled back`,
};

export function SkillHistoryTab({
  session,
  skill,
}: {
  readonly session: BotOwnerSession;
  readonly skill: SkillDetail;
}) {
  const { t } = useLingui();
  const versions = useBotSkillVersions(session, skill.skillId, DEMAND);
  const [action, setAction] = useState<SkillVersionAction | null>(null);
  if (versions.data === undefined) {
    return versions.isError ? (
      <p className="text-muted-foreground text-body" role="alert">
        {t`Couldn’t load this skill’s history. Check your connection and try again.`}
      </p>
    ) : (
      <Skeleton className="h-48 w-full" />
    );
  }
  const history = versions.data;
  const undoTarget = skillUndoTarget(history, skill.currentVersion);
  return (
    <>
      <SettingsGroup data-testid="bot-skill-history">
        {history.map((item) => (
          <VersionRow
            key={item.version}
            item={item}
            current={item.version === skill.currentVersion}
            undoTarget={item.version === skill.currentVersion ? undoTarget : null}
            onAction={setAction}
          />
        ))}
      </SettingsGroup>
      {action !== null && (
        <SkillVersionDialog
          session={session}
          skill={skill}
          history={history}
          action={action}
          onClose={() => setAction(null)}
        />
      )}
    </>
  );
}

function VersionRow({
  item,
  current,
  undoTarget,
  onAction,
}: {
  readonly item: SkillVersionSummary;
  readonly current: boolean;
  readonly undoTarget: number | null;
  readonly onAction: (action: SkillVersionAction) => void;
}) {
  const { t, i18n } = useLingui();
  const from = item.restoredFrom === null ? null : String(item.restoredFrom);
  const origin =
    item.origin === "restore" && from !== null
      ? i18n._(msg({ message: `Restored from v${from}` }))
      : i18n._(ORIGIN_COPY[item.origin]);
  const actor = item.actor.kind === "owner" ? t`You` : (item.actor.botName ?? t`A deleted bot`);
  // bot 写的版本：写它的线程已删（删 bot 连带删线程）时显示「来自已删除的对话」，bot 名用版本上的快照（ADR-0307 §3.3）
  const conversation =
    item.actor.kind === "bot" && item.actor.conversationDeleted
      ? t`From a deleted conversation`
      : null;
  const version = item.version;
  return (
    <div
      className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-start sm:justify-between"
      data-testid={`bot-skill-version-${String(version)}`}
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-body flex flex-wrap items-center gap-2 font-medium">
          {`v${String(version)}`}
          {current && (
            <Badge variant="secondary">{t({ message: "Current", context: "version-badge" })}</Badge>
          )}
          <Badge
            variant="secondary"
            className={item.trust === "untrusted" ? "text-warning" : undefined}
            data-testid={`bot-skill-version-trust-${String(version)}`}
          >
            {item.trust === "trusted" ? t`Trusted` : t`Untrusted`}
          </Badge>
          {item.contentPruned && <Badge variant="secondary">{t`Content cleared`}</Badge>}
        </span>
        <span className="text-muted-foreground text-label">
          {[origin, actor, conversation, formatDateTime(Date.parse(item.createdAt), i18n.locale)]
            .filter((part) => part !== null)
            .join(" · ")}
        </span>
        {item.changeNote !== null && (
          <span className="text-label break-words">{item.changeNote}</span>
        )}
      </div>
      {!item.contentPruned && (
        <div className="flex shrink-0 flex-wrap gap-1.5">
          <Button
            variant="ghost"
            size="small"
            data-testid={`bot-skill-version-view-${String(version)}`}
            onClick={() => onAction({ kind: "view", version })}
          >
            {t`View`}
          </Button>
          {!current && (
            <>
              <Button
                variant="ghost"
                size="small"
                data-testid={`bot-skill-version-compare-${String(version)}`}
                onClick={() => onAction({ kind: "compare", version })}
              >
                {t`Compare with current`}
              </Button>
              <Button
                variant="secondary"
                size="small"
                leftIcon={<RotateCcw />}
                data-testid={`bot-skill-version-restore-${String(version)}`}
                onClick={() => onAction({ kind: "restore", version })}
              >
                {t`Restore to this version`}
              </Button>
            </>
          )}
          {undoTarget !== null && (
            <Button
              variant="secondary"
              size="small"
              leftIcon={<Undo2 />}
              data-testid="bot-skill-version-undo"
              onClick={() => onAction({ kind: "undo", version: undoTarget })}
            >
              {t`Undo`}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
