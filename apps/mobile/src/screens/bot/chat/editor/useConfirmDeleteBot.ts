// 删除 bot 的唯一入口（SIGLA-1680，稿 `mobile-bot-sheet-delete`）：列表行（左滑 / 长按）、编辑表单与资料页共用——
// 先过系统 action sheet 确认才调服务端；删除在途时再确认不重发。落地 / 失败各一次触觉（白名单登记见 feel-layer-FINDINGS §4.2），失败另提示一次。
// 它建的策略（SIGLA-2190）：策略归所有者、删 bot 不停它们（ADR-0224）。确认前先拉这个 bot 建的策略里在跑的部署：有的话说明里写明会继续运行，
// 并多给一个「Delete bot and stop strategies」（系统 action sheet 放不下勾选框）——逐个停完（实盘按平仓）才删，有一个停不了就不删。
// 拉不到按没有处理：照原样删，策略照常运行。拉取在途时再点不重复弹确认。
import { useRef } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useDeleteBot, type BotView } from "@sigla/bot";
import {
  useBotDeployments,
  type BotRunningDeployment,
  type BotRunningDeployments,
} from "@sigla/strategy";

import { notify } from "../../../../platform/feedback/feedback";
import { hapticError, hapticSuccess } from "../../../../platform/haptics/haptics";
import type { UserSessionMetadata } from "../../../../platform/users/userSessionAccess";
import { useConfirmDestructive } from "../../../../ui";

export function useConfirmDeleteBot(session: UserSessionMetadata) {
  const { t, i18n } = useLingui();
  const remove = useDeleteBot(session);
  const deployments = useBotDeployments(session);
  const confirmDestructive = useConfirmDestructive();
  const opening = useRef(false);
  const deleteBot = (bot: BotView, onDeleted?: () => void) => {
    if (remove.isPending) return;
    remove.mutate(bot.botId, {
      onSuccess: ({ disabledSkills }) => {
        hapticSuccess();
        onDeleted?.();
        // 只给这个 bot 用的 skill 因此被自动停用（ADR-0307 §3.3，SIGLA-2495）：站内提示，去库页重新指定
        const count = disabledSkills.length;
        if (count > 0) {
          const name = bot.name;
          notify(
            count === 1
              ? i18n._(
                  msg({
                    message: `A skill only for ${ph({ name })} was turned off. Pick other bots for it in Skills to use it again.`,
                    comment: "Toast after deleting a bot",
                  }),
                )
              : i18n._(
                  msg({
                    message: `${ph({ count })} skills only for ${ph({ name })} were turned off. Pick other bots for them in Skills to use them again.`,
                    comment: "Toast after deleting a bot",
                  }),
                ),
            "info",
          );
        }
      },
      onError: () => {
        hapticError();
        // 编辑表单开着时也立即提示（默认会等 sheet 关掉）
        notify(t`Couldn’t delete this bot. Please try again.`, "error", {
          whileSheetOpen: "show",
        });
      },
    });
  };
  const stopThenDelete = (
    bot: BotView,
    running: readonly BotRunningDeployment[],
    onDeleted?: () => void,
  ) => {
    if (deployments.stopAll.isPending) return;
    deployments.stopAll.mutate(running, {
      onSuccess: () => deleteBot(bot, onDeleted),
      onError: () => {
        hapticError();
        notify(
          t`Couldn’t stop this bot’s strategies, so the bot wasn’t deleted. Please try again.`,
          "error",
          { whileSheetOpen: "show" },
        );
      },
    });
  };
  const show = (bot: BotView, running: BotRunningDeployments, onDeleted?: () => void) => {
    const name = bot.name;
    const { deployments: deployed, live } = running.counts;
    const base = i18n._(
      msg({
        // 云电脑是所有者级、名下 bot 共用，删单个 bot 不动它（SIGLA-2211，规格 §9.5，稿 `mobile-bot-sheet-delete`）
        message: `Delete “${ph({ name })}”? Its conversation and routines are deleted too. This can’t be undone.\n\nFiles on your computer aren’t affected. To clear them, reset your computer in Bot settings.`,
      }),
    );
    const strategies =
      live > 0
        ? i18n._(
            msg({
              message: `Strategies it created keep running (${ph({ deployed })} deployed, ${ph({ live })} live). Stopping closes live positions at market.`,
            }),
          )
        : i18n._(
            msg({ message: `Strategies it created keep running (${ph({ deployed })} deployed).` }),
          );
    confirmDestructive({
      message: deployed > 0 ? `${base}\n\n${strategies}` : base,
      confirmLabel: deployed > 0 ? t`Delete bot, keep strategies` : t`Delete bot`,
      onConfirm: () => deleteBot(bot, onDeleted),
      ...(deployed > 0
        ? {
            alternative: {
              label: t`Delete bot and stop strategies`,
              onPress: () => stopThenDelete(bot, running.deployments, onDeleted),
            },
          }
        : {}),
    });
  };
  const confirmDelete = (bot: BotView, onDeleted?: () => void) => {
    if (opening.current) return;
    opening.current = true;
    void deployments
      .fetchRunning(bot.botId)
      .catch((): BotRunningDeployments => ({
        deployments: [],
        counts: { deployments: 0, strategies: 0, live: 0 },
      }))
      .then((running) => {
        opening.current = false;
        show(bot, running, onDeleted);
      });
  };
  return { confirmDelete, isDeleting: remove.isPending || deployments.stopAll.isPending };
}
