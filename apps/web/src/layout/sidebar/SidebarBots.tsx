/**
 * Sidebar 的 Bots 分区（SIGLA-1815，设计稿 web-sidebar `active-bot` / `no-bots`）：
 * 展开态「Bots + 新建」头 + 一行一个 bot（头像 / 名 / 未读点 / 模型失效黄点）；图标栏只剩头像，状态靠 tooltip。
 * 未登录 / 会话恢复中 / 维护中等不可用态整段不渲染；已登录但没有 bot（`no-bots`）只留头 + 新建钮。
 */
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { Plus, Sparkles } from "lucide-react";

import type { KeyFailure } from "@sigla/agent-tooling";
import {
  useBots,
  usePrefetchThread,
  usePreloadThreadReplicas,
  type BotOwnerSession,
  type BotView,
} from "@sigla/bot";
import { botKeyFailure } from "@sigla/model-access/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";

import { BotFormDialog } from "@/pages/bot/BotFormDialog";
import { BotAvatar } from "@/platform/bot/BotAvatar";
import { useTradeBotDock } from "@/platform/bot/tradeBotDock";
import { useBotTab } from "@/platform/bot/useBotTab";

import { RailTip } from "./SidebarItems";

function useActiveBotId(): string | undefined {
  const params = useParams({ strict: false });
  return params.botId;
}

function BotsSection({
  session,
  keyFailures,
  rail,
  onNavigate,
}: {
  readonly session: BotOwnerSession;
  /** 模型凭证失效：所有 bot 都停跑，行上给黄点。 */
  readonly keyFailures: readonly KeyFailure[] | null;
  readonly rail: boolean;
  readonly onNavigate?: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const activeBotId = useActiveBotId();
  const bots = useBots(session, ACTIVE_MARKET_DATA_DEMAND);
  const prefetch = usePrefetchThread(session);
  usePreloadThreadReplicas(
    session,
    bots.data?.map((bot) => bot.botId),
  );
  const [creating, setCreating] = useState(false);

  const newBotLabel = t`New bot`;
  // 「+」弹菜单（SIGLA-1955）：New bot 开新建弹窗，Browse templates 去模板页
  const newBot = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          aria-label={newBotLabel}
          data-testid="sidebar-new-bot"
          className={cn(
            "text-muted-foreground hover:text-foreground p-0",
            rail ? "rounded-container h-9 w-10" : "rounded-control size-6",
          )}
        >
          <Plus className={rail ? "size-4" : "size-3.5"} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={rail ? "start" : "end"} side={rail ? "right" : "bottom"}>
        <DropdownMenuItem data-testid="sidebar-new-bot-create" onSelect={() => setCreating(true)}>
          <Plus />
          {newBotLabel}
        </DropdownMenuItem>
        <DropdownMenuItem
          data-testid="sidebar-browse-templates"
          onSelect={() => {
            onNavigate?.();
            void navigate({ to: "/$locale/bot/templates", params: { locale } });
          }}
        >
          <Sparkles />
          {t`Browse templates`}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const rows = (bots.data ?? []).map((bot) => (
    <BotRow
      key={bot.botId}
      bot={bot}
      active={bot.botId === activeBotId}
      paused={botKeyFailure(keyFailures, bot.botId) !== null}
      rail={rail}
      onNavigate={onNavigate}
      // 正看着的线程连接已建好，不再预换票
      onIntent={() => {
        if (bot.botId !== activeBotId) prefetch(bot.botId);
      }}
    />
  ));

  return (
    <>
      {rail ? (
        <>
          <div className="my-2.5 h-px w-6 bg-[var(--border)]" aria-hidden="true" />
          <div
            className="flex min-h-0 flex-col items-center gap-1.5 overflow-y-auto"
            data-testid="sidebar-bots"
          >
            {rows}
            {/* 菜单触发钮自带 aria-label；Tooltip 与 DropdownMenu 的 asChild 不能叠，收起态不再挂 tooltip */}
            {newBot}
          </div>
        </>
      ) : (
        <div className="mt-4 flex min-h-0 flex-col" data-testid="sidebar-bots">
          <div className="flex h-7 items-center pr-1 pl-2.5">
            <span className="text-muted-foreground text-label flex-1">{t`Bots`}</span>
            {newBot}
          </div>
          <div className="flex min-h-0 flex-col gap-px overflow-y-auto">{rows}</div>
        </div>
      )}
      <BotFormDialog
        session={session}
        open={creating}
        onOpenChange={setCreating}
        onSaved={(botId) => {
          onNavigate?.();
          void navigate({ to: "/$locale/bot/$botId", params: { locale, botId } });
        }}
      />
    </>
  );
}

function BotRow({
  bot,
  active,
  paused,
  rail,
  onNavigate,
  onIntent,
}: {
  readonly bot: BotView;
  readonly active: boolean;
  readonly paused: boolean;
  readonly rail: boolean;
  readonly onNavigate?: (() => void) | undefined;
  /** 悬停 / 按下：意图预取线程（读副本 + 预换票，ADR-0229 §1）。 */
  readonly onIntent: () => void;
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const entriesEnabled = useTradeBotDock((state) => state.entriesEnabled);
  const openBot = useTradeBotDock((state) => state.openBot);
  // 正看着的线程不算未读
  const unread = bot.unread && !active;
  const status = paused ? t`Paused` : unread ? t`Unread` : "";
  const label = status ? `${bot.name} · ${status}` : bot.name;
  const link = (
    <Link
      to="/$locale/bot/$botId"
      params={{ locale, botId: bot.botId }}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      data-testid={`sidebar-bot-${bot.botId}`}
      onPointerEnter={onIntent}
      onPointerDown={onIntent}
      onClick={(event) => {
        // 交易页（入口放开时）：不离开页面，切到下单栏 Bot tab 并选中该 bot（ADR-0201 §1）；其余页面进 Bot 页线程
        if (entriesEnabled) {
          event.preventDefault();
          openBot({ botId: bot.botId });
        }
        onNavigate?.();
      }}
      className={cn(
        "hover:bg-fill focus-visible:ring-ring/50 rounded-control text-body relative flex items-center focus-visible:ring-2",
        rail ? "rounded-container h-9 w-10 justify-center" : "h-[34px] gap-2.5 pr-2.5 pl-2",
        active && "bg-fill",
      )}
    >
      <BotAvatar avatar={bot.avatar} size={rail ? 26 : 20} className="shrink-0" />
      {rail ? null : (
        <span className={cn("min-w-0 flex-1 truncate", unread ? "font-medium" : "font-normal")}>
          {bot.name}
        </span>
      )}
      {paused || unread ? (
        <span
          aria-hidden="true"
          className={cn(
            "rounded-full",
            paused ? "bg-warning" : "bg-info",
            rail ? "ring-background absolute top-[5px] right-[6px] size-[7px] ring-2" : "size-1.5",
          )}
        />
      ) : null}
    </Link>
  );
  return rail ? (
    <RailTip label={bot.name} meta={status || undefined}>
      {link}
    </RailTip>
  ) : (
    link
  );
}

export function SidebarBots({
  rail,
  visible = true,
  onNavigate,
}: {
  readonly rail: boolean;
  /** 「Chats」筛选：false = 当前筛选不看 Bot（仍保留 hook 顺序）。 */
  readonly visible?: boolean;
  readonly onNavigate?: (() => void) | undefined;
}) {
  const { state, session } = useBotTab(ACTIVE_MARKET_DATA_DEMAND);
  // 只有对话态有所有者可列 bot
  if (session === null || !visible) return null;
  return (
    <BotsSection
      session={session}
      // 按 bot 判：只有用到失效 key 的 bot 算暂停（ADR-0241 §2）；托管（null）照常可聊（ADR-0239 §9）
      keyFailures={state.kind === "chat" ? state.keyFailures : null}
      rail={rail}
      onNavigate={onNavigate}
    />
  );
}
