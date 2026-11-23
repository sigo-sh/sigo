// Bot 站内提示（ADR-0197 §4）：页面打开时，Routine 命中 / 新回复以 toast 呈现。浏览器 web 不发系统通知；
// 桌面壳（`shellAdapter().systemNotifications` 非空）额外发 OS 系统通知——不注册离线推送，应用没跑就没有。
// apps/bot 只有 per-bot 聊天 WS（没有所有者级事件流），且为每个 bot 各开一条 WS 与「一壳一条连接」冲突，
// 故轮询 bot 列表（已含账户级 `unread` / `lastMessageAt`）判新产出；标签页不可见时不拉（demand 闸）。
import { useEffect, useRef } from "react";
import { useLingui } from "@lingui/react/macro";
import { useLocation, useNavigate, useParams } from "@tanstack/react-router";

import { useBots, type BotView } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { toast } from "@sigla/uikit/ui/sonner";

import { shellAdapter } from "@/platform/shell-adapter/shellAdapter";

import { botNewOutputs } from "./botNewOutputs";
import { useBotTab } from "./useBotTab";

const POLL_MS = 30_000;

export function BotInAppNotices() {
  const tab = useBotTab(ACTIVE_MARKET_DATA_DEMAND);
  if (tab.state.kind !== "chat" || tab.session === null) return null;
  return <Watcher session={tab.session} />;
}

function Watcher({
  session,
}: {
  readonly session: NonNullable<ReturnType<typeof useBotTab>["session"]>;
}) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const params = useParams({ strict: false });
  const pathname = useLocation().pathname;
  const viewingBotId = /\/bot\/[^/]+\/?$/.test(pathname) ? (params.botId ?? null) : null;
  const systemNotifications = shellAdapter().systemNotifications;
  const bots = useBots(session, ACTIVE_MARKET_DATA_DEMAND, {
    refetchInterval: POLL_MS,
    // 桌面窗口最小化 / 隐藏时 document 不可见，不继续拉就收不到系统通知
    refetchInBackground: systemNotifications !== null,
  });
  const previous = useRef<readonly BotView[] | undefined>(undefined);
  const locale = params.locale;

  useEffect(() => {
    const next = bots.data;
    if (next === undefined) return;
    const all = botNewOutputs(previous.current, next, null);
    const fresh = all.filter((bot) => bot.botId !== viewingBotId);
    // 系统通知不排除正看着的线程：窗口聚焦时壳自己静默丢弃（聚焦且正看着 = 只走站内），失焦时用户看不到站内
    if (systemNotifications !== null) {
      for (const bot of all) {
        // route 不含 locale 段；点击回传后由 `FillSystemNotifications` 挂的全局 `onActivate` 统一导航
        systemNotifications.show({
          title: bot.name,
          body: bot.lastMessagePreview || t`New update from your bot.`,
          route: `/bot/${bot.botId}`,
        });
      }
    }
    previous.current = next;
    for (const bot of fresh) {
      toast(bot.name, {
        id: `bot-output-${bot.botId}`,
        description: bot.lastMessagePreview ?? t`New update from your bot.`,
        action:
          locale === undefined
            ? undefined
            : {
                label: t({ message: "Open", context: "open-action" }),
                onClick: () =>
                  void navigate({
                    to: "/$locale/bot/$botId",
                    params: { locale, botId: bot.botId },
                  }),
              },
      });
    }
  }, [bots.data, viewingBotId, locale, navigate, t, systemNotifications]);

  return null;
}
