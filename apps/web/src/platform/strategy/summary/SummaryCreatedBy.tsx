import { useLingui } from "@lingui/react/macro";

import type { BotView } from "@sigla/bot";
import { formatDate } from "@sigla/shared-kernel";
import type { StrategyDetail } from "@sigla/strategy";

import { BotAvatar } from "@/platform/bot/BotAvatar";

/**
 * 出处一行 + 策略说明：「Created by <Bot> · <日期>」（最多两段）；Bot 已删写「a deleted bot」，不是 Bot 建的不出这一行。Bot 列表还没到
 *（`bot` 为 undefined）也先不出，免得把「还在加载」说成「已删」。
 */
export function SummaryCreatedBy({
  detail,
  bot,
}: {
  readonly detail: StrategyDetail;
  /** 建它的 Bot；null = 已删；undefined = Bot 列表还没到。 */
  readonly bot: BotView | null | undefined;
}) {
  const { t, i18n } = useLingui();
  const created = formatDate(detail.script.createdAt, i18n.locale);
  return (
    <div className="flex flex-col gap-2">
      {detail.bot === null || bot === undefined ? null : (
        <span className="text-label flex items-center gap-2">
          {bot === null ? (
            <span className="text-muted-foreground">{t`Created by a deleted bot`}</span>
          ) : (
            <>
              <BotAvatar avatar={bot.avatar} size={20} />
              <span className="text-muted-foreground">{t`Created by`}</span>
              <span className="font-medium">{bot.name}</span>
            </>
          )}
          <span className="text-muted-foreground">{`· ${created}`}</span>
        </span>
      )}
      {detail.script.description === "" ? null : (
        <p className="text-muted-foreground text-body m-0">{detail.script.description}</p>
      )}
    </div>
  );
}
