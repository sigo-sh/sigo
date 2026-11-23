// 线程回放里的点名 chip（SIGLA-2496 / SIGLA-2494；输入框已迁统一 Composer，SIG-249）。
// `SkillRefChips`：用户消息上的 chip，点开看**钉住版本**的只读视图（skill 已删 / 版本被裁剪显示 `[skill removed]`）。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Sparkles } from "lucide-react";

import type { SkillRef } from "@sigla/agent-tooling";
import type { BotOwnerSession } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useBotSkillVersion } from "@sigla/skills";
import { SKILL_MENTION_REMOVED } from "@sigla/skills/shell";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

/** 选中的一项：chip 上显示的名字是选的那一刻的（线程回放按钉住版本现取）。 */
export interface PickedSkill extends SkillRef {
  readonly label: string;
}

/** 线程回放里用户消息上的点名 chip：点开看钉住版本的只读视图。 */
export function SkillRefChips({
  session,
  refs,
}: {
  readonly session: BotOwnerSession;
  readonly refs: readonly SkillRef[];
}) {
  if (refs.length === 0) return null;
  return (
    <div className="flex flex-wrap justify-end gap-1.5" data-testid="bot-chat-skill-chips">
      {refs.map((ref) => (
        <SkillRefChip key={ref.skillId} session={session} skillRef={ref} />
      ))}
    </div>
  );
}

function SkillRefChip({
  session,
  skillRef,
}: {
  readonly session: BotOwnerSession;
  readonly skillRef: SkillRef;
}) {
  const { t, i18n } = useLingui();
  const [open, setOpen] = useState(false);
  const pinned = useBotSkillVersion(session, skillRef.skillId, skillRef.version, DEMAND);
  const removed = pinned.isError;
  const label = removed
    ? SKILL_MENTION_REMOVED
    : pinned.data === undefined
      ? t`Skill`
      : (pinned.data.title ?? pinned.data.name);
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="small"
        disabled={removed}
        data-testid="bot-chat-skill-chip"
        className="bg-fill-2 rounded-control text-label h-6 gap-1.5 px-2"
        onClick={() => setOpen(true)}
      >
        <Sparkles className="text-muted-foreground size-3" aria-hidden />
        <span>{label}</span>
        {!removed && (
          <span className="text-muted-foreground">{`v${String(skillRef.version)}`}</span>
        )}
      </Button>
      {pinned.data !== undefined && (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent size="lg" data-testid="bot-chat-skill-dialog">
            <DialogHeader>
              <DialogTitle>{pinned.data.title ?? pinned.data.name}</DialogTitle>
              <DialogDescription>
                {i18n._(
                  msg({
                    message: `The version pinned when you sent this message (v${ph({ version: pinned.data.version })}). Read-only.`,
                  }),
                )}
              </DialogDescription>
            </DialogHeader>
            <pre className="text-body max-h-[60vh] overflow-auto leading-6 break-words whitespace-pre-wrap">
              {pinned.data.body}
            </pre>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
