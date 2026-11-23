/**
 * 下单栏 `Bot` tab 内容（SIGLA-1816，稿 `web-bot-dock` 的 `tab` 形态，ADR-0201 §1）：
 * 顶部切 bot + 「在 Bot 页打开」、线程（复用 Bot 页的 `BotThread` 窄栏排版）、输入框上方的上下文 chip。
 * 上下文只带领域 ID（ADR-0197 §3）：当前 coin 自动带，持仓 / 挂单行入口追加；发出后一次性附件清空。
 */
import { useState } from "react";
import { useLingui } from "@lingui/react/macro";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { Check, ChevronDown, ChevronLeft, ExternalLink, X } from "lucide-react";

import { useBots, type BotOwnerSession, type BotView, type ChatAttachment } from "@sigla/bot";
import { useActiveCoin } from "@sigla/perps";
import { ACTIVE_MARKET_DATA_DEMAND, shortenAddress } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";

import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";
import { BotAvatar } from "@/platform/bot/BotAvatar";
import { DesktopNodesPanel } from "@/platform/bot/desktop-nodes/DesktopNodesPanel";
import { BotAccessDevDiagnosis } from "@/platform/bot/dev/BotAccessDevDiagnosis";
import { BotThread } from "@/platform/bot/thread/BotThread";
import { attachmentKey, useTradeBotDock } from "@/platform/bot/tradeBotDock";
import { useBotTab } from "@/platform/bot/useBotTab";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

function Panel({
  testId,
  message,
  children,
}: {
  testId: string;
  message: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      data-testid={testId}
      className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center"
    >
      <p className="text-muted-foreground text-body max-w-sm leading-5">{message}</p>
      {children}
    </div>
  );
}

export function TradeBotDock() {
  const { t } = useLingui();
  const openLogin = useOpenLoginDialog();
  const tab = useBotTab(DEMAND);
  const { state } = tab;

  switch (state.kind) {
    case "loading":
      return <div className="h-full" data-testid="trade-bot-loading" />;
    case "guest":
    case "signIn":
    case "unavailable":
      return (
        <Panel testId="trade-bot-signed-out" message={t`Log in to chat with your bots.`}>
          <Button type="button" size="small" variant="primary" onClick={() => openLogin()}>
            {t`Log in`}
          </Button>
        </Panel>
      );
    case "accessError":
      return (
        <Panel
          testId="trade-bot-access-error"
          message={t`Couldn’t reach Bot. Check your connection and try again.`}
        >
          <Button type="button" size="small" variant="outline" onClick={tab.retry}>
            {t`Retry`}
          </Button>
          <BotAccessDevDiagnosis failure={tab.accessFailure} />
        </Panel>
      );
    case "paused":
      return (
        <Panel
          testId="trade-bot-paused"
          message={t`Bot is down for maintenance. It will be back shortly.`}
        >
          <Button type="button" size="small" variant="outline" onClick={tab.retry}>
            {t`Retry`}
          </Button>
        </Panel>
      );
    case "chat":
      return tab.session === null ? null : <DockBody session={tab.session} />;
  }
}

function DockBody({ session }: { session: BotOwnerSession }) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const bots = useBots(session, DEMAND);
  const storedBotId = useTradeBotDock((state) => state.botId);
  const selectBot = useTradeBotDock((state) => state.selectBot);

  if (bots.isError && bots.data === undefined)
    return (
      <Panel
        testId="trade-bot-error"
        message={t`Couldn’t load your bots. Check your connection and try again.`}
      >
        <Button type="button" size="small" variant="outline" onClick={() => void bots.refetch()}>
          {t`Retry`}
        </Button>
      </Panel>
    );
  if (bots.data === undefined) return <div className="h-full" data-testid="trade-bot-loading" />;
  // 记住的 bot 被删了：回落到第一个
  const bot = bots.data.find((item) => item.botId === storedBotId) ?? bots.data[0];
  if (bot === undefined)
    return (
      <Panel testId="trade-bot-no-bots" message={t`Create a bot to chat with it here.`}>
        <Button asChild size="small" variant="primary">
          <Link to="/$locale/bot" params={{ locale }}>
            {t`Go to Bot`}
          </Link>
        </Button>
      </Panel>
    );

  return <DockBodyWithComputers bots={bots.data} bot={bot} session={session} onPick={selectBot} />;
}

/**
 * 线程 + 就地压栈的「Where bots run」（SIGLA-2264，稿 `web-bot-dock-execution`）：错误卡上的「Open your computers」不再跳
 * 整页 Bot 设置，而是在侧栏里换一屏；顶部返回线程，右上角去完整的 Bot 设置。
 */
function DockBodyWithComputers({
  bots,
  bot,
  session,
  onPick,
}: {
  bots: readonly BotView[];
  bot: BotView;
  session: BotOwnerSession;
  onPick: (botId: string) => void;
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const [view, setView] = useState<"chat" | "computers">("chat");
  if (view === "computers") {
    return (
      <div className="flex h-full min-h-0 flex-col" data-testid="trade-bot-dock-computers">
        <header className="flex h-12 shrink-0 items-center gap-1 px-2">
          <Button
            type="button"
            variant="ghost"
            size="small"
            iconOnly
            aria-label={t`Back to chat`}
            title={t`Back to chat`}
            data-testid="trade-bot-dock-computers-back"
            onClick={() => setView("chat")}
            className="text-muted-foreground size-[30px]"
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </Button>
          <span className="text-body-lg min-w-0 flex-1 truncate font-medium">{t`Where bots run`}</span>
          <Button
            asChild
            variant="ghost"
            size="regular"
            iconOnly
            aria-label={t`Open in Bot settings`}
            title={t`Open in Bot settings`}
            className="text-muted-foreground size-[30px]"
          >
            <Link
              to="/$locale/bot/settings"
              params={{ locale }}
              hash="execution"
              data-testid="trade-bot-dock-computers-settings"
            >
              <ExternalLink className="size-4" />
            </Link>
          </Button>
        </header>
        <div data-thin-scroll className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-8">
          <DesktopNodesPanel
            session={session}
            demand={DEMAND}
            narrow
            showTitle={false}
            showDescription
          />
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="trade-bot-dock">
      <DockHeader bots={bots} bot={bot} onPick={onPick} />
      {/* 换 bot 即换一条连接：按 botId 重挂 */}
      <DockThread
        key={bot.botId}
        session={session}
        bot={bot}
        onOpenComputers={() => setView("computers")}
      />
    </div>
  );
}

function DockHeader({
  bots,
  bot,
  onPick,
}: {
  bots: readonly BotView[];
  bot: BotView;
  onPick: (botId: string) => void;
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <header className="flex h-11 shrink-0 items-center gap-1 px-2.5">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            aria-label={t`Switch bot`}
            data-testid="trade-bot-switch"
            className="h-[34px] min-w-0 gap-2 px-1.5"
          >
            <BotAvatar avatar={bot.avatar} size={22} />
            <span className="text-body truncate font-medium">{bot.name}</span>
            <ChevronDown className="text-muted-foreground size-3.5 shrink-0" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-[220px]">
          {bots.map((item) => (
            <DropdownMenuItem
              key={item.botId}
              data-testid={`trade-bot-option-${item.botId}`}
              onSelect={() => onPick(item.botId)}
            >
              <BotAvatar avatar={item.avatar} size={20} />
              <span className="flex-1 truncate">{item.name}</span>
              {item.botId === bot.botId && <Check className="size-3.5" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="flex-1" />
      <Button
        asChild
        variant="ghost"
        size="regular"
        iconOnly
        aria-label={t`Open in Bot`}
        title={t`Open in Bot`}
        className="text-muted-foreground size-[30px]"
      >
        <Link to="/$locale/bot/$botId" params={{ locale, botId: bot.botId }}>
          <ExternalLink className="size-[15px]" />
        </Link>
      </Button>
    </header>
  );
}

function DockThread({
  session,
  bot,
  onOpenComputers,
}: {
  session: BotOwnerSession;
  bot: BotView;
  onOpenComputers: () => void;
}) {
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const coin = useActiveCoin();
  const explicit = useTradeBotDock((state) => state.attachments);
  const removeAttachment = useTradeBotDock((state) => state.removeAttachment);
  const clearAttachments = useTradeBotDock((state) => state.clearAttachments);
  // 当前 coin 的附件可被用户摘掉；换币即重新带上（摘的是「这个币」）
  const [droppedCoin, setDroppedCoin] = useState<string | null>(null);

  const coinAttachment: ChatAttachment | null =
    coin === null || droppedCoin === coin ? null : { kind: "coin", coin };
  const attachments = coinAttachment === null ? explicit : [coinAttachment, ...explicit];

  return (
    <BotThread
      session={session}
      bot={bot}
      compact
      attachments={attachments}
      chips={
        attachments.length === 0 ? null : (
          <AttachmentChips
            attachments={attachments}
            onRemove={(attachment) => {
              if (attachment.kind === "coin") setDroppedCoin(attachment.coin);
              else removeAttachment(attachmentKey(attachment));
            }}
          />
        )
      }
      onSent={clearAttachments}
      onOpenComputers={onOpenComputers}
      // 确认卡「Edit first」的弹层住 Bot 页：带去完整页
      onEditRoutine={() =>
        void navigate({ to: "/$locale/bot/$botId", params: { locale, botId: bot.botId } })
      }
    />
  );
}

function AttachmentChips({
  attachments,
  onRemove,
}: {
  attachments: readonly ChatAttachment[];
  onRemove: (attachment: ChatAttachment) => void;
}) {
  const { t } = useLingui();
  const kindLabel = (attachment: ChatAttachment): string => {
    switch (attachment.kind) {
      case "coin":
        return t`Market`;
      case "position":
        return t`Position`;
      case "order":
        return t({ message: "Order", context: "order-noun" });
      case "trader":
        return t`Trader`;
    }
  };
  return (
    <div className="flex flex-wrap gap-1.5" data-testid="trade-bot-chips">
      {attachments.map((attachment) => (
        <span
          key={attachmentKey(attachment)}
          data-testid="trade-bot-chip"
          className="bg-fill-2 rounded-control text-label inline-flex h-6 items-center gap-1.5 pr-1 pl-2"
        >
          <span className="text-muted-foreground">{kindLabel(attachment)}</span>
          <span>
            {attachment.kind === "trader" ? shortenAddress(attachment.address) : attachment.coin}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="regular"
            iconOnly
            aria-label={t`Remove`}
            className="text-muted-foreground rounded-control size-4 p-0"
            onClick={() => onRemove(attachment)}
          >
            <X className="size-3" />
          </Button>
        </span>
      ))}
    </div>
  );
}
