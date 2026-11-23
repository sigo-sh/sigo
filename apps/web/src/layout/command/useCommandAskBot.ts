// ⌘K 里的「Ask a bot」（SIGLA-2111）：与交易员页的 Ask Bot 同一结局——
// 有默认 bot 就带着草稿进对话（地址类意图再带 trader 附件），没有 bot / 未登录按既有门处理。
import { useRef } from "react";
import { useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";

import { useBots } from "@sigla/bot";
import { defaultComposerBot } from "@sigla/bot/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { toast } from "@sigla/uikit/ui/sonner";

import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";
import { useResumeAfterLogin } from "@/platform/auth/useResumeAfterLogin";
import { useBotOwnerSession } from "@/platform/bot/useBotOwnerSession";

import type { AskBotRequest } from "./commandAsk";

export function useCommandAskBot(): (request: AskBotRequest) => void {
  const { t } = useLingui();
  const navigate = useNavigate();
  const { locale } = useParams({ from: "/$locale" });
  const openLogin = useOpenLoginDialog();
  const { session } = useBotOwnerSession();
  const bots = useBots(session ?? null, ACTIVE_MARKET_DATA_DEMAND);
  const pending = useRef<AskBotRequest | null>(null);
  const signedIn = session !== null && session !== undefined;
  const loaded = signedIn && bots.data !== undefined;

  const run = () => {
    const request = pending.current;
    if (request === null) return;
    pending.current = null;
    const target = bots.data === undefined ? undefined : defaultComposerBot(bots.data);
    if (target === undefined) {
      // 还没有 Bot：落 Bot 首页（那里负责创建 / 开通），不伪造对话。
      void navigate({ to: "/$locale/bot", params: { locale } });
      return;
    }
    void navigate({
      to: "/$locale/bot/$botId",
      params: { locale, botId: target.botId },
      search: {
        draft: request.prompt,
        ...(request.trader === undefined
          ? {}
          : {
              traderAddress: request.trader.address,
              ...(request.trader.userId === undefined
                ? {}
                : { traderUserId: request.trader.userId }),
            }),
      },
    });
  };

  // 登录回流：等 bot 会话与列表到齐再跳一次。
  const resume = useResumeAfterLogin(loaded, run);

  return (request) => {
    pending.current = request;
    if (loaded) run();
    else if (bots.isError) toast.error(t`Couldn’t reach Bot. Check your connection and try again.`);
    else if (signedIn) resume.arm();
    else openLogin(resume.arm);
  };
}
