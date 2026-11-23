/**
 * Sidebar 的会话区（ADR-0252 §10，SIGLA-2140）：Bots 与私信住在同一块，顶部 All / Bot / People / Groups / Requests 筛选；
 * 列表头「新建私信」是用户选择器。展开态完整呈现，图标栏保持两段原有形态（64px 放不下筛选）。
 */
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { MessageSquarePlus, UsersRound } from "lucide-react";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useDmInbox, useDmSession } from "@sigla/social";
import { Button } from "@sigla/uikit/ui/button";
import {
  SegmentedToggleGroup,
  SegmentedToggleGroupItem,
} from "@sigla/uikit/ui/segmented-toggle-group";

import { NewGroupDialog } from "./NewGroupDialog";
import { NewMessageDialog } from "./NewMessageDialog";
import { SidebarBots } from "./SidebarBots";
import { SidebarMessages } from "./SidebarMessages";

type ChatFilter = "all" | "bot" | "people" | "groups" | "requests";

export function SidebarChats({
  rail,
  onNavigate,
}: {
  readonly rail: boolean;
  readonly onNavigate?: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const session = useDmSession();
  const [filter, setFilter] = useState<ChatFilter>("all");
  const [newMessageOpen, setNewMessageOpen] = useState(false);
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const inbox = useDmInbox(session, ACTIVE_MARKET_DATA_DEMAND);
  // Requests 计数 = 群邀请 + 请求 + 可能是垃圾三段合计（ADR-0281 §2，稿 `web-chats-groups-requests`）。
  const requestCount =
    inbox.groups.filter((entry) => entry.state === "invited").length +
    inbox.requests.length +
    inbox.spam.length;
  const recentPeerIds = [
    ...new Set(inbox.primary.flatMap((entry) => (entry.peerId === null ? [] : [entry.peerId]))),
  ];

  if (rail)
    return (
      <>
        <SidebarBots rail onNavigate={onNavigate} />
        <SidebarMessages rail mode="all" onNavigate={onNavigate} />
      </>
    );

  const newMessageButton =
    session === null ? null : (
      <>
        <Button
          type="button"
          variant="ghost"
          aria-label={t`New group`}
          data-testid="sidebar-new-group"
          onClick={() => setNewGroupOpen(true)}
          className="text-muted-foreground hover:text-foreground rounded-control size-6 p-0"
        >
          <UsersRound className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          aria-label={t`New message`}
          data-testid="sidebar-new-message"
          onClick={() => setNewMessageOpen(true)}
          className="text-muted-foreground hover:text-foreground rounded-control size-6 p-0"
        >
          <MessageSquarePlus className="size-3.5" />
        </Button>
      </>
    );

  return (
    <>
      <div
        className="mt-4 flex min-h-0 flex-1 flex-col overflow-y-auto"
        data-testid="sidebar-chats"
      >
        <div className="flex h-7 items-center pr-1 pl-2.5">
          <span className="text-muted-foreground text-label flex-1">{t`Chats`}</span>
          {newMessageButton}
        </div>
        {session !== null && (
          <div className="mb-1 px-2" data-testid="sidebar-chat-filter">
            <SegmentedToggleGroup
              type="single"
              className="w-full"
              value={filter}
              onValueChange={(value) => {
                if (
                  value === "all" ||
                  value === "bot" ||
                  value === "people" ||
                  value === "groups" ||
                  value === "requests"
                )
                  setFilter(value);
              }}
            >
              <SegmentedToggleGroupItem
                value="all"
                className="text-caption flex-auto px-1"
                data-testid="sidebar-chat-filter-all"
              >
                {t`All`}
              </SegmentedToggleGroupItem>
              <SegmentedToggleGroupItem
                value="bot"
                className="text-caption flex-auto px-1"
                data-testid="sidebar-chat-filter-bot"
              >
                {t`Bot`}
              </SegmentedToggleGroupItem>
              <SegmentedToggleGroupItem
                value="people"
                className="text-caption flex-auto px-1"
                data-testid="sidebar-chat-filter-people"
              >
                {t`People`}
              </SegmentedToggleGroupItem>
              <SegmentedToggleGroupItem
                value="groups"
                className="text-caption flex-auto px-1"
                data-testid="sidebar-chat-filter-groups"
              >
                {t`Groups`}
              </SegmentedToggleGroupItem>
              <SegmentedToggleGroupItem
                value="requests"
                className="text-caption flex-auto gap-1 px-1"
                data-testid="sidebar-chat-filter-requests"
              >
                {t`Requests`}
                {requestCount > 0 && <span className="text-muted-foreground">{requestCount}</span>}
              </SegmentedToggleGroupItem>
            </SegmentedToggleGroup>
          </div>
        )}
        <SidebarBots
          rail={false}
          visible={filter === "all" || filter === "bot"}
          onNavigate={onNavigate}
        />
        <SidebarMessages
          rail={false}
          mode={
            filter === "requests"
              ? "requests"
              : filter === "people"
                ? "people"
                : filter === "groups"
                  ? "groups"
                  : "all"
          }
          visible={
            filter === "all" || filter === "people" || filter === "groups" || filter === "requests"
          }
          onNavigate={onNavigate}
        />
      </div>
      {session !== null && <NewGroupDialog open={newGroupOpen} onOpenChange={setNewGroupOpen} />}
      {session !== null && (
        <NewMessageDialog
          open={newMessageOpen}
          onOpenChange={setNewMessageOpen}
          recentPeerIds={recentPeerIds}
        />
      )}
    </>
  );
}
