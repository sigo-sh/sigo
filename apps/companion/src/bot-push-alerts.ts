import type { BotDecisionCardView } from "@sigo/bots/contract";
import type { BotService } from "@sigo/bots/server";
import type { BotPushCategory } from "@sigo/notifications/contract";
import type {
  BotLiveActivitySummary,
  BotPushAlert,
  BotPushSource,
} from "@sigo/notifications/server";

function isPushableKind(kind: BotDecisionCardView["kind"]): kind is BotPushCategory {
  return kind === "guardrail" || kind === "delivery" || kind === "error" || kind === "question";
}

function formatBotAlertSubtitle(card: BotDecisionCardView): string {
  const prefix = card.taskNumber !== undefined ? `#${card.taskNumber} ` : "";
  const suffix =
    card.kind === "guardrail"
      ? "Guardrail"
      : card.kind === "delivery"
        ? "delivery"
        : card.kind === "error"
          ? "failed"
          : "question";
  return `${prefix}${card.payload.title} · ${suffix}`;
}

function formatBotAlertTail(card: BotDecisionCardView): readonly string[] {
  if (card.kind === "guardrail") {
    return [card.payload.detail ?? card.payload.ruleLabel, "Open Sigo to review, then approve."];
  }
  if (card.kind === "delivery") {
    const first = card.payload.summary[0];
    return [first ? `${first} Ready for your review.` : "Ready for your review."];
  }
  if (card.kind === "error") {
    return [card.payload.summary];
  }
  if (card.kind === "question") {
    return [card.payload.prompt];
  }
  return [];
}

/**
 * Bridges `BotService` DecisionCards and task counts into `Notifications` so Companion delivers
 * end-to-end encrypted Bot alerts across all four categories and drives iOS Live Activities (SIGO-378).
 */
export function createBotPushSource(bots: BotService): BotPushSource {
  return {
    listAlerts(): readonly BotPushAlert[] {
      const alerts: BotPushAlert[] = [];
      for (const bot of bots.listBots()) {
        for (const card of bots.listDecisionCards(bot.id)) {
          if (!isPushableKind(card.kind)) continue;
          const category: BotPushCategory = card.kind;
          const options =
            card.kind === "question"
              ? card.payload.options.slice(0, 3).map((option) => ({
                  key: option.key,
                  label: option.label,
                }))
              : undefined;
          alerts.push({
            key: `bot:${bots.environmentId}:${bot.id}:${card.id}`,
            category,
            environmentId: bots.environmentId,
            botId: bot.id,
            botName: bot.name,
            cardId: card.id,
            cardVersion: card.version,
            ...(card.taskId !== undefined && { taskId: card.taskId }),
            ...(card.taskNumber !== undefined && { taskNumber: card.taskNumber }),
            title: bot.name,
            message: formatBotAlertSubtitle(card),
            tail: formatBotAlertTail(card),
            ...(options !== undefined && options.length > 0 && { options }),
            createdAt: card.createdAt,
            resolved: card.status !== "pending",
          });
        }
      }
      return alerts;
    },

    liveActivity(): BotLiveActivitySummary {
      let running = 0;
      let waiting = 0;
      let latestSince: number | undefined;
      let frontTitle: string | undefined;
      let frontMessage: string | undefined;
      for (const bot of bots.listBots()) {
        for (const task of bots.listTasks(bot.id)) {
          if (task.status === "in_progress" || task.status === "waiting") {
            running += 1;
          } else if (task.status === "needs_you") {
            waiting += 1;
            if (latestSince === undefined || task.updatedAt > latestSince) {
              latestSince = task.updatedAt;
              frontTitle = bot.name;
              frontMessage = `#${task.number} ${task.title}`;
            }
          }
        }
      }
      return {
        running,
        waiting,
        ...(frontTitle !== undefined && { frontTitle }),
        ...(frontMessage !== undefined && { frontMessage }),
        ...(latestSince !== undefined && { frontSince: latestSince }),
      };
    },

    subscribe(listener: () => void): () => void {
      return bots.subscribe((event) => {
        if (
          event.kind === "decision_card_updated" ||
          event.kind === "task_updated" ||
          event.kind === "bots_updated" ||
          event.kind === "bot_deleted"
        ) {
          listener();
        }
      });
    },
  };
}
