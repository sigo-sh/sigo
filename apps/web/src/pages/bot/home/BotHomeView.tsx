// Bot 首页（稿 `web-bot` home）：输入框 + bot 选择、建议问题、「Latest from your bots」未读列表。
// 发送 = 带着草稿进该 bot 的线程（线程页读 `?draft=` 预填输入框，用户再按发送）。
import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";

import type { KeyFailure } from "@sigla/agent-tooling";
import type { BotView } from "@sigla/bot";
import { defaultComposerBot } from "@sigla/bot/shell";
import { botRowKeyReason } from "@sigla/model-access/copy";
import { botKeyFailure } from "@sigla/model-access/shell";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";

import { BotAvatar } from "@/platform/bot/BotAvatar";
import { useLocaleLang } from "@/platform/i18n/localeStore";

import { BotHomeComposer } from "./BotHomeComposer";
import { latestBots, unreadCount } from "./botHomeModel";
import { formatBotListTime } from "./botListTime";

export function BotHomeView({
  bots,
  keyFailures,
}: {
  readonly bots: readonly BotView[];
  /** 失效且在用的 key；null = 没有自带 key 在用（托管模式，照常可聊）。 */
  readonly keyFailures: readonly KeyFailure[] | null;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const lang = useLocaleLang();
  const navigate = useNavigate();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [text, setText] = useState("");
  const selected = bots.find((bot) => bot.botId === selectedId) ?? defaultComposerBot(bots);
  const latest = latestBots(bots);
  const unread = unreadCount(bots);

  const send = () => {
    const draft = text.trim();
    if (selected === undefined || draft.length === 0) return;
    void navigate({
      to: "/$locale/bot/$botId",
      params: { locale, botId: selected.botId },
      search: { draft },
    });
  };

  return (
    <div
      className="mx-auto flex w-full max-w-[720px] flex-col gap-7 px-6 pt-28 pb-12"
      data-testid="bot-home"
    >
      <h1 className="text-display-sm text-center font-semibold tracking-tight">
        {t`What should your bots look into?`}
      </h1>

      <BotHomeComposer
        text={text}
        onTextChange={setText}
        onSend={send}
        canSend={selected !== undefined}
        picker={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="secondary"
                size="small"
                data-testid="bot-home-picker"
                className="text-label h-[30px] gap-1.5 px-2"
              >
                {selected ? <BotAvatar avatar={selected.avatar} size={18} /> : null}
                {selected?.name}
                <ChevronDown className="text-muted-foreground size-3" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {bots.map((bot) => (
                <DropdownMenuItem key={bot.botId} onSelect={() => setSelectedId(bot.botId)}>
                  <BotAvatar avatar={bot.avatar} size={18} />
                  {bot.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />

      {latest.length > 0 ? (
        <section className="mt-5 flex flex-col gap-1.5" data-testid="bot-home-latest">
          <div className="flex items-center px-1 pb-1">
            <h2 className="text-body flex-1 font-medium">{t`Latest from your bots`}</h2>
            {unread > 0 ? (
              <span className="text-muted-foreground text-label">
                <Trans>{unread} unread</Trans>
              </span>
            ) : null}
          </div>
          {latest.map((bot) => {
            const failure = botKeyFailure(keyFailures, bot.botId);
            const pausedReason =
              failure === null ? null : botRowKeyReason(i18n, failure, { badge: true });
            return (
              <Link
                key={bot.botId}
                to="/$locale/bot/$botId"
                params={{ locale, botId: bot.botId }}
                data-testid={`bot-home-row-${bot.botId}`}
                className="hover:bg-fill-2 rounded-container flex gap-3 p-3"
              >
                <BotAvatar avatar={bot.avatar} size={32} className="shrink-0" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-center gap-2">
                    <span className="text-body font-medium">{bot.name}</span>
                    {pausedReason !== null ? (
                      <span className="bg-warning/15 text-warning rounded-control text-caption px-1.5 leading-4">
                        {t`Paused`}
                      </span>
                    ) : bot.unread ? (
                      <span
                        role="img"
                        aria-label={t`Unread`}
                        className="bg-info size-1.5 rounded-full"
                      />
                    ) : null}
                    <span className="flex-1" />
                    <span className="text-muted-foreground text-label">
                      {bot.lastMessageAt
                        ? formatBotListTime(bot.lastMessageAt, lang, t`Yesterday`)
                        : null}
                    </span>
                  </span>
                  <span className="text-muted-foreground text-body truncate">
                    {pausedReason ?? bot.lastMessagePreview}
                  </span>
                </span>
              </Link>
            );
          })}
        </section>
      ) : null}
    </div>
  );
}
