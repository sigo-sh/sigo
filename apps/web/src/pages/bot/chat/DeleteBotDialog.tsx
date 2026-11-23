// 删 bot 确认（稿 `web-bot-chat` dialog = deleteBot / deleteBotRunning，SIGLA-2190）：策略归所有者、删 bot 不停它们（ADR-0224）。
// 这个 bot 建的策略还有部署在跑时，写明会继续运行、列出在跑的部署，并给「Also stop them」：勾上就逐个停完（实盘按平仓、模拟按
// 最近价）才删，有一个停不了就不删。没有在跑的只提一句策略留在 Strategies。列表还没拉到时先不让删，免得漏掉提示；关掉再开
// 「Also stop them」回到不勾（同稿）。云电脑是所有者级、所有 bot 共用，删 bot 不动它（SIGLA-2206，规格 §9.5）。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { AlertCircle } from "lucide-react";

import { useDeleteBot, type BotOwnerSession, type BotView } from "@sigla/bot";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useBotDeployments, useStrategies } from "@sigla/strategy";
import { botRunningDeploymentsOf } from "@sigla/strategy/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Checkbox } from "@sigla/uikit/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";
import { toast } from "@sigla/uikit/ui/sonner";

import { ModeBadge } from "@/platform/strategy/StrategyBadges";
import { pnlTone, signedPct } from "@/platform/strategy/strategyDisplay";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

export function DeleteBotDialog({
  open,
  onOpenChange,
  session,
  bot,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  session: BotOwnerSession;
  bot: BotView;
  onDeleted: () => void;
}) {
  const { t, i18n } = useLingui();
  const remove = useDeleteBot(session);
  const deployments = useBotDeployments(session);
  const strategies = useStrategies(session, DEMAND, { botId: bot.botId });
  const list = strategies.data;
  const { deployments: running, counts } = botRunningDeploymentsOf(list);
  const [alsoStop, setAlsoStop] = useState(false);
  const name = bot.name;
  const { deployments: count, strategies: strategyCount, live } = counts;
  const stopping = alsoStop && count > 0;
  const busy = remove.isPending || deployments.stopAll.isPending;
  const changeOpen = (next: boolean) => {
    if (!next) setAlsoStop(false);
    onOpenChange(next);
  };

  const deleteBot = () =>
    remove.mutate(bot.botId, {
      onSuccess: ({ disabledSkills }) => {
        changeOpen(false);
        onDeleted();
        // 只给这个 bot 用的 skill 因此被自动停用（ADR-0307 §3.3）：站内提示，去库页重新指定
        const count = disabledSkills.length;
        if (count > 0) {
          toast(
            count === 1
              ? i18n._(
                  msg({
                    message: `A skill only for ${ph({ name })} was turned off`,
                    comment: "Toast after deleting a bot",
                  }),
                )
              : i18n._(
                  msg({
                    message: `${ph({ count })} skills only for ${ph({ name })} were turned off`,
                    comment: "Toast after deleting a bot",
                  }),
                ),
            {
              id: `bot-delete-skills-${bot.botId}`,
              description:
                count === 1
                  ? t`Pick other bots for it in Skills to use it again.`
                  : t`Pick other bots for them in Skills to use them again.`,
            },
          );
        }
      },
      onError: () => toast.error(t`Couldn’t delete this bot. Please try again.`),
    });
  const submit = () => {
    if (busy || strategies.isLoading) return;
    if (!stopping) return deleteBot();
    deployments.stopAll.mutate(running, {
      onSuccess: deleteBot,
      onError: () =>
        toast.error(
          t`Couldn’t stop this bot’s strategies, so the bot wasn’t deleted. Please try again.`,
        ),
    });
  };

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent size="default" data-testid="bot-delete-dialog">
        <DialogHeader>
          <DialogTitle>{i18n._(msg({ message: `Delete ${ph({ name })}?` }))}</DialogTitle>
          <DialogDescription>
            {t`Deletes this chat, its routines and run history. Can’t be undone.`}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <span className="text-muted-foreground text-label leading-4">
            {t`Files on your computer aren’t affected. To clear them, reset your computer in Bot settings.`}
          </span>
          {count > 0 ? (
            <>
              <div
                className="bg-warning/10 rounded-container flex flex-col gap-2.5 p-3"
                data-testid="bot-delete-running"
              >
                <span className="flex items-start gap-2">
                  <AlertCircle className="text-warning mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span className="flex flex-col gap-0.5">
                    <span className="text-warning text-body leading-5 font-medium">
                      {live > 0 ? (
                        <Trans>
                          {name} created{" "}
                          <Plural
                            value={strategyCount}
                            one="# strategy that is still deployed"
                            other="# strategies that are still deployed"
                          />{" "}
                          ({live} live)
                        </Trans>
                      ) : (
                        <Trans>
                          {name} created{" "}
                          <Plural
                            value={strategyCount}
                            one="# strategy that is still deployed"
                            other="# strategies that are still deployed"
                          />
                        </Trans>
                      )}
                    </span>
                    <span className="text-muted-foreground text-label leading-4">
                      {t`They keep running after you delete this bot.`}
                    </span>
                  </span>
                </span>
                <ul className="flex flex-col gap-1.5 pl-6">
                  {running.map((deployment) => (
                    <li
                      key={deployment.deploymentId}
                      className="text-label flex items-center gap-2 leading-4"
                    >
                      <span className="min-w-0 flex-1 truncate">{deployment.scriptName}</span>
                      <ModeBadge mode={deployment.mode} />
                      <span
                        className={cn(
                          "w-16",
                          deployment.status === "paused" ? "text-warning" : "text-muted-foreground",
                        )}
                      >
                        {deployment.status === "paused" ? t`Paused` : t`Running`}
                      </span>
                      <span
                        className={cn(
                          "w-14 text-right font-medium tabular-nums",
                          pnlTone(deployment.returnPct),
                        )}
                      >
                        {signedPct(deployment.returnPct)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
              <label className="flex cursor-pointer items-start gap-2">
                <Checkbox
                  checked={alsoStop}
                  onCheckedChange={(checked) => setAlsoStop(checked === true)}
                  className="mt-0.5"
                  data-testid="bot-delete-also-stop"
                />
                <span className="flex flex-col gap-0.5">
                  <span className="text-body leading-5">{t`Also stop them`}</span>
                  <span className="text-muted-foreground text-label leading-4">
                    {t`Closes them now: live at market, paper at the latest price.`}
                  </span>
                </span>
              </label>
            </>
          ) : list !== undefined && list.scripts.length > 0 ? (
            <span className="text-muted-foreground text-label leading-4">
              {t`Its strategies stay in Strategies. None are running.`}
            </span>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => changeOpen(false)}>
            {t`Cancel`}
          </Button>
          <Button
            type="button"
            variant="destructive"
            loading={busy}
            disabled={strategies.isLoading}
            onClick={submit}
            data-testid="bot-delete-confirm"
          >
            {stopping
              ? i18n._(msg({ message: `Delete and stop ${ph({ count })}` }))
              : t({ message: "Delete", context: "bot-delete" })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
