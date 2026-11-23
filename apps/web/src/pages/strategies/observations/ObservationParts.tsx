// 观察点库页几处共用的小件：引用的策略数、回 Bot 改这条观察点的「Edit with AI」。
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { Bot } from "lucide-react";

import type { BotView } from "@sigla/bot";
import type { Provenance } from "@sigla/strategy";
import { Button } from "@sigla/uikit/ui/button";

/** 「N strategies」；一条都没用到写 Not used。 */
export function StrategyCount({ count }: { readonly count: number }) {
  const { t } = useLingui();
  return (
    <span className="text-muted-foreground text-label font-sans">
      {count === 0 ? t`Not used` : <Plural value={count} one="# strategy" other="# strategies" />}
    </span>
  );
}

/**
 * 修改只经 AI：回到存这个修订的 Bot、预填一句带观察点名的草稿（Bot 侧还没有「观察点附件」，同策略页的 Edit with AI）；
 * 不知道是哪个 Bot（所有者自己存的 / 来源缺失 / Bot 已删）就去 Bot 首页。
 */
export function EditWithAi({
  name,
  provenance,
  bots,
  size,
}: {
  readonly name: string;
  readonly provenance: Provenance | null;
  readonly bots: ReadonlyMap<string, BotView>;
  readonly size?: "small";
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const bot = provenance?.kind === "bot" ? (bots.get(provenance.botId) ?? null) : null;
  return (
    <Button
      asChild
      variant="secondary"
      {...(size === undefined ? {} : { size })}
      leftIcon={<Bot aria-hidden="true" />}
    >
      {bot === null ? (
        <Link to="/$locale/bot" params={{ locale }} data-testid="observation-edit-with-ai">
          {t`Edit with AI`}
        </Link>
      ) : (
        <Link
          to="/$locale/bot/$botId"
          params={{ locale, botId: bot.botId }}
          search={{
            // 末尾空格留在代码里拼：译文里尾随空白会被 i18n 质量闸判错
            draft: `${i18n._(msg({ message: `Let’s improve my observation “${ph({ name })}”:` }))} `,
          }}
          title={i18n._(msg({ message: `Continue in ${ph({ name: bot.name })}’s chat` }))}
          data-testid="observation-edit-with-ai"
        >
          {t`Edit with AI`}
        </Link>
      )}
    </Button>
  );
}
