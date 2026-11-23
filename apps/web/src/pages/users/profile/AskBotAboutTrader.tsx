// 「问 Bot」入口（SIGLA-2089 ← SIGLA-2090 交接，SIGLA-2110 起也服务匿名地址）：进该账户的默认 Bot 对话，
// 输入框预填草稿，首条消息带对方地址卡。有 Sigla 身份（username）时草稿点名 @用户名、按钮读屏名也带用户名；
// 匿名地址（只有 address）用「this trader」措辞。`userId` 可选，只用于 chip 回查展示资料。
// 只在能拿到地址时出现；本人主页不出现。未登录先登录，登录后补执行（会话 + bot 列表到齐才跳）。
// 偏差：web 每个 bot 恒一条线程（无「新对话」），进的是现有线程；地址卡随首条消息发出，草稿不自动发送。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";

import { useBots } from "@sigla/bot";
import { defaultComposerBot } from "@sigla/bot/shell";
import { ACTIVE_MARKET_DATA_DEMAND, type Address } from "@sigla/shared-kernel";
import { Button } from "@sigla/uikit/ui/button";
import { toast } from "@sigla/uikit/ui/sonner";

import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";
import { useResumeAfterLogin } from "@/platform/auth/useResumeAfterLogin";
import { useBotOwnerSession } from "@/platform/bot/useBotOwnerSession";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

export function AskBotAboutTrader({
  userId,
  username,
  address,
}: {
  readonly userId?: string;
  /** 没有 Sigla 身份就是匿名地址页。 */
  readonly username?: string;
  readonly address: Address;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const openLogin = useOpenLoginDialog();
  const { session } = useBotOwnerSession();
  const bots = useBots(session ?? null, DEMAND);
  const signedIn = session !== null && session !== undefined;
  const loaded = signedIn && bots.data !== undefined;
  const analyzeDraft =
    username === undefined
      ? i18n._(msg`Analyze this trader’s trading style and current positions`)
      : i18n._(
          msg({ message: `Analyze @${ph({ username })}’s trading style and current positions` }),
        );
  const askLabel =
    username === undefined
      ? i18n._(msg`Ask Bot about this trader`)
      : i18n._(msg({ message: `Ask Bot about @${ph({ username })}` }));

  const go = (list: typeof bots.data) => {
    const target = list === undefined ? undefined : defaultComposerBot(list);
    if (target === undefined) {
      // 还没有 Bot：落 Bot 首页（那里负责创建 / 开通），不伪造对话
      void navigate({ to: "/$locale/bot", params: { locale } });
      return;
    }
    void navigate({
      to: "/$locale/bot/$botId",
      params: { locale, botId: target.botId },
      search: {
        draft: analyzeDraft,
        ...(userId === undefined ? {} : { traderUserId: userId }),
        traderAddress: address,
      },
    });
  };

  // 登录回流：等 bot 会话与列表到齐再跳一次。
  const resume = useResumeAfterLogin(loaded, () => go(bots.data));

  return (
    <Button
      type="button"
      variant="secondary"
      className="flex-1"
      aria-label={askLabel}
      data-testid="public-user-ask-bot"
      onClick={() => {
        if (loaded) go(bots.data);
        else if (bots.isError)
          toast.error(t`Couldn’t reach Bot. Check your connection and try again.`);
        else if (signedIn) resume.arm();
        else openLogin(resume.arm);
      }}
    >
      {t`Ask Bot`}
    </Button>
  );
}
