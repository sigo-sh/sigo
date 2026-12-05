import { formatBotRelativeTime, partitionSidebarBots, type BotSummary } from "@sigo/bots/contract";
import { Link } from "@tanstack/react-router";
import { Pause, Plus } from "lucide-react";
import { useState } from "react";

import {
  BotAvatar,
  cn,
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
  UnreadTitle,
  type SplitSidebarSection,
} from "../../ui/index.ts";
import { useNow } from "../workbench/use-now.ts";
import { botLink } from "./bot-links.ts";

function BotRow({ bot, selected, now }: { bot: BotSummary; selected: boolean; now: number }) {
  const isPaused = bot.status === "paused" || bot.status === "quota_exhausted";
  const unread = bot.unread && !selected;
  const preview = bot.lastMessagePreview || (isPaused ? "Paused" : "Ready");
  const timeLabel = formatBotRelativeTime(bot.lastActivityAt, now);

  return (
    <Link
      {...botLink(bot.environmentId, bot.id)}
      data-slot="bot-row"
      data-bot-id={bot.id}
      data-status={bot.status}
      data-unread={unread ? "true" : "false"}
      aria-current={selected ? "page" : undefined}
      aria-label={`${bot.name}${isPaused ? ", paused" : ""}${unread ? ", unread" : ""}`}
      aria-description={preview}
      title={preview}
      className={cn(
        "flex h-8.5 items-center gap-2.5 rounded-row px-2 text-body-lg no-underline! transition-colors outline-none focus-visible:ring-2 focus-visible:ring-line-focus",
        selected
          ? "bg-fill-selected text-fg!"
          : isPaused
            ? "text-fg-muted! hover:bg-fill-hover"
            : "text-fg! hover:bg-fill-hover",
      )}
    >
      <BotAvatar seed={bot.avatar.seed} tone={bot.avatar.tone} size="sm" muted={isPaused} />
      <UnreadTitle
        unread={unread}
        className={cn("min-w-0 flex-1 truncate", selected && "font-semibold")}
      >
        {bot.name}
      </UnreadTitle>
      {isPaused && (
        <Pause
          aria-label="Paused"
          role="img"
          className="size-3 flex-none fill-current text-fg-subtle"
        />
      )}
      {bot.needsYouCount > 0 ? (
        <span
          aria-label={`${bot.needsYouCount} ${bot.needsYouCount === 1 ? "item needs you" : "items need you"}`}
          className="grid h-4.5 min-w-4.5 flex-none place-items-center rounded-capsule bg-status-attention px-1.25 text-caption font-semibold text-fg-on-accent"
        >
          {bot.needsYouCount}
        </span>
      ) : (
        <span className="flex-none text-label text-fg-subtle">{timeLabel}</span>
      )}
    </Link>
  );
}

/** Content inside the sidebar `Bots` section (DeskShell `bots` axis, Decision 0051). */
export function BotsSidebarContent({
  bots,
  selectedBotId,
  onNewBot,
}: {
  bots: readonly BotSummary[];
  selectedBotId: string | undefined;
  onNewBot: () => void;
}) {
  const [pausedExpanded, setPausedExpanded] = useState(false);
  const now = useNow();

  if (bots.length === 0) {
    return (
      <button
        type="button"
        data-slot="bots-empty-new"
        onClick={onNewBot}
        className="flex h-8.5 w-full cursor-pointer items-center gap-2.5 rounded-row border-0 bg-transparent px-2 text-left text-body-lg text-fg-subtle transition-colors outline-none hover:bg-fill-hover hover:text-fg-muted focus-visible:ring-2 focus-visible:ring-line-focus"
      >
        <svg
          width="22"
          height="22"
          viewBox="0 0 32 32"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeDasharray="3 2.4"
          aria-hidden="true"
          className="flex-none"
        >
          <circle cx="16" cy="16" r="14" />
          <path d="M16 10v12M10 16h12" strokeDasharray="none" strokeLinecap="round" />
        </svg>
        <span>New Bot</span>
      </button>
    );
  }

  const { visible, pausedFolded } = partitionSidebarBots(bots, selectedBotId);

  return (
    <div className="flex flex-col gap-0.5">
      {visible.map((bot) => (
        <BotRow key={bot.id} bot={bot} selected={bot.id === selectedBotId} now={now} />
      ))}
      {pausedFolded.length > 0 && (
        <>
          <button
            type="button"
            data-slot="bots-paused-toggle"
            aria-expanded={pausedExpanded}
            onClick={() => setPausedExpanded((open) => !open)}
            className="flex h-6.5 w-full cursor-pointer items-center gap-2.5 rounded-row border-0 bg-transparent px-2 text-left text-label text-fg-subtle transition-colors outline-none hover:bg-fill-hover hover:text-fg-muted focus-visible:ring-2 focus-visible:ring-line-focus"
          >
            <span className="grid w-5.5 flex-none place-items-center">
              <Pause aria-hidden="true" className="size-3 fill-current" />
            </span>
            <span>{pausedExpanded ? "Collapse paused" : `Paused ${pausedFolded.length}`}</span>
          </button>
          {pausedExpanded &&
            pausedFolded.map((bot) => (
              <BotRow key={bot.id} bot={bot} selected={bot.id === selectedBotId} now={now} />
            ))}
        </>
      )}
    </div>
  );
}

/** Build the collapsible `SplitSidebarSection` descriptor for the sidebar `Bots` section. */
export function buildBotsSidebarSection({
  bots,
  selectedBotId,
  open,
  onOpenChange,
  onNewBot,
  onHide,
}: {
  bots: readonly BotSummary[];
  selectedBotId: string | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNewBot: () => void;
  onHide: () => void;
}): SplitSidebarSection {
  return {
    slot: "sidebar-bots",
    title: "Bots",
    open,
    onOpenChange,
    wrapHeader: (header) => (
      <ContextMenu>
        <ContextMenuTrigger asChild>{header}</ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem onSelect={onNewBot}>New Bot</ContextMenuItem>
          <ContextMenuItem onSelect={onHide}>Hide from sidebar</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    ),
    action: (
      <button
        type="button"
        data-slot="bots-add-button"
        aria-label="New Bot"
        title="New Bot"
        onClick={onNewBot}
        className="grid size-5.5 flex-none cursor-pointer place-items-center rounded-capsule border-0 bg-transparent text-fg-subtle transition-colors outline-none hover:bg-fill-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-line-focus"
      >
        <Plus aria-hidden="true" className="size-3.5" />
      </button>
    ),
    content: <BotsSidebarContent bots={bots} selectedBotId={selectedBotId} onNewBot={onNewBot} />,
  };
}
