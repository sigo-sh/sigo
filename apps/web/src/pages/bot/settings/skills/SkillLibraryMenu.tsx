// 库页菜单（ADR-0307 §11）：所有者级开关「允许 bot 写 skill」（SIGLA-2489，§8，缺省开）——关掉即下一 Run 起不挂 `save_skill`，平台规则的自写段
// 也不出现；「Browse official skills」打开官方目录（SIGLA-2494）。视觉以设计稿票为准。
import { useLingui } from "@lingui/react/macro";
import { BookOpen, MoreHorizontal } from "lucide-react";

import type { BotOwnerSession } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useBotSkillWritesEnabled, useSetBotSkillSettings } from "@sigla/skills";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { toast } from "@sigla/uikit/ui/sonner";

export function SkillLibraryMenu({
  session,
  onBrowseOfficial,
}: {
  readonly session: BotOwnerSession;
  readonly onBrowseOfficial: () => void;
}) {
  const { t } = useLingui();
  const writesEnabled = useBotSkillWritesEnabled(session, ACTIVE_MARKET_DATA_DEMAND);
  const setSettings = useSetBotSkillSettings(session);
  const enabled = writesEnabled.data ?? true;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="small"
          iconOnly
          aria-label={t`More skill options`}
          data-testid="bot-skills-menu"
        >
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuItem onSelect={onBrowseOfficial} data-testid="bot-skills-menu-official">
          <BookOpen />
          {t`Browse official skills`}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={enabled}
          disabled={writesEnabled.data === undefined || setSettings.isPending}
          data-testid="bot-skills-allow-bot-writes"
          onCheckedChange={(checked) =>
            setSettings.mutate(
              { botWritesEnabled: checked },
              {
                onError: () => toast.error(t`Couldn’t save. Check your connection and try again.`),
              },
            )
          }
        >
          <span className="flex flex-col gap-0.5">
            <span>{t`Allow bots to write skills`}</span>
            <span className="text-muted-foreground text-label">
              {t`Bots can save and update skills when you ask. You can undo each change.`}
            </span>
          </span>
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
