// 「问 Bot」入口（SIGLA-2088 ← SIGLA-2090 交接，SIGLA-2108 起也服务匿名地址）：进该账户的 Bot 对话，输入框预填草稿，首条消息带上对方地址卡。
// 有 Sigla 身份（username）时草稿点名 @用户名、按钮读屏名也带用户名；匿名地址（只有 address）用「this trader」措辞。
// 只在能拿到地址时出现；本人主页不出现。`userId` 可选，只用于 chip 回查展示资料。
// 偏差：mobile 每个 bot 恒一条线程（无「新对话」），所以进的是现有线程、不是新线程——地址卡随首条消息发出，
// 与线程里旧消息并存；草稿预填不自动发送，用户可改再发。
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useBots } from "@sigla/bot";
import type { Address } from "@sigla/shared-kernel";

import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { Button } from "../../ui";
import { useBotOwnerSession } from "../bot/useBotOwnerSession";

export function AskBotAboutTrader({
  userId,
  username,
  address,
  testID,
}: {
  readonly userId?: string;
  /** 没有 Sigla 身份就是匿名地址页。 */
  readonly username?: string;
  readonly address: Address;
  readonly testID: string;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const session = useBotOwnerSession();
  const bots = useBots(session, useScreenDemand());
  if (session === null || session === undefined) return null;
  const botId = bots.data?.[0]?.botId;
  const anonymous = username === undefined;
  return (
    <Button
      testID={testID}
      variant="secondary"
      size="small"
      leftIcon="chatbubbles-outline"
      accessibilityLabel={
        anonymous
          ? t`Ask Bot about this trader`
          : i18n._(msg({ message: `Ask Bot about @${ph({ username })}` }))
      }
      onPress={() => {
        if (botId === undefined) {
          // 还没有 Bot：落 Bot tab（那里负责创建 / 开通），不伪造对话
          router.push("/(tabs)/bot");
          return;
        }
        router.push({
          pathname: "/bot-chat",
          params: {
            bot: botId,
            draft: anonymous
              ? t`Analyze this trader’s trading style and current positions`
              : i18n._(
                  msg({
                    message: `Analyze @${ph({ username })}’s trading style and current positions`,
                  }),
                ),
            ...(userId === undefined ? {} : { traderUserId: userId }),
            traderAddress: address,
          },
        });
      }}
    >
      {t`Ask Bot`}
    </Button>
  );
}
