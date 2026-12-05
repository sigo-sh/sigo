import {
  answerDecisionCard,
  createBot,
  listBotInbox,
  listBots,
  replyDecisionCard,
} from "@sigo/bots/client";
import type {
  AnswerDecisionCardRequest,
  BotSummary,
  BotTaskInboxEntry,
  CreateBotRequest,
  ReplyDecisionCardRequest,
} from "@sigo/bots/contract";
import { useEffect, useState } from "react";

import { createMobileBotTransport } from "../environment-api.ts";
import { relayConnectionFor } from "../environment/relay.ts";
import type { AccountComputer } from "../inbox/account-inbox-feed.ts";
import type { AccountBotEntry } from "./bot-preferences.ts";

export interface AccountBotsSnapshot {
  readonly entries: readonly AccountBotEntry[];
  readonly inboxTasks: readonly BotTaskInboxEntry[];
  readonly loading: boolean;
  readonly refresh: () => void;
  readonly createBotOnEnvironment: (
    environmentId: string,
    request: CreateBotRequest,
  ) => Promise<BotSummary>;
  readonly answerBotDecision: (
    environmentId: string,
    request: AnswerDecisionCardRequest,
  ) => ReturnType<typeof answerDecisionCard>;
  readonly replyBotDecision: (
    environmentId: string,
    request: ReplyDecisionCardRequest,
  ) => ReturnType<typeof replyDecisionCard>;
}

interface PerEnvironmentBots {
  readonly bots: readonly BotSummary[];
  readonly inbox: readonly BotTaskInboxEntry[];
  readonly online: boolean;
  readonly environmentName: string;
}

const POLL_INTERVAL_MS = 10_000;

/**
 * Aggregates Bots and Bot Inbox tasks across all computers in the account over Relay.
 * Preserves the last fetched Bots list for offline local computers so they remain visible and desaturated.
 */
export function useAccountBots(
  service: URL,
  computers: readonly AccountComputer[] | undefined,
  active: boolean,
): AccountBotsSnapshot {
  const [byEnv, setByEnv] = useState<ReadonlyMap<string, PerEnvironmentBots>>(() => new Map());
  const [loading, setLoading] = useState(true);
  const [refreshNonce, setRefreshNonce] = useState(0);

  useEffect(() => {
    if (!active || !computers) return;
    let disposed = false;
    const controller = new AbortController();

    async function fetchAll() {
      if (!computers) return;
      const results = await Promise.all(
        computers.map(async (computer) => {
          if (!computer.online) {
            return { computer, ok: false as const };
          }
          try {
            const transport = createMobileBotTransport(relayConnectionFor(service, computer.id));
            const [botsRes, inboxRes] = await Promise.all([
              listBots(transport, controller.signal),
              listBotInbox(transport, controller.signal),
            ]);
            return {
              computer,
              ok: true as const,
              bots: botsRes.bots,
              inbox: inboxRes.entries,
            };
          } catch {
            return { computer, ok: false as const };
          }
        }),
      );
      if (disposed || controller.signal.aborted) return;
      setByEnv((previous) => {
        const next = new Map<string, PerEnvironmentBots>();
        for (const item of results) {
          if (item.ok) {
            next.set(item.computer.id, {
              bots: item.bots,
              inbox: item.inbox,
              online: true,
              environmentName: item.computer.name,
            });
          } else {
            const cached = previous.get(item.computer.id);
            next.set(item.computer.id, {
              bots: cached?.bots ?? [],
              inbox: cached?.inbox ?? [],
              online: false,
              environmentName: item.computer.name,
            });
          }
        }
        return next;
      });
      setLoading(false);
    }

    void fetchAll();
    const timer = setInterval(() => {
      void fetchAll();
    }, POLL_INTERVAL_MS);

    return () => {
      disposed = true;
      clearInterval(timer);
      controller.abort();
    };
  }, [service, computers, active, refreshNonce]);

  const entries: AccountBotEntry[] = [];
  const inboxTasks: BotTaskInboxEntry[] = [];
  for (const [environmentId, state] of byEnv) {
    for (const bot of state.bots) {
      entries.push({
        environmentId,
        environmentName: state.environmentName,
        online: state.online,
        bot,
      });
    }
    if (state.online) {
      inboxTasks.push(...state.inbox);
    }
  }

  return {
    entries,
    inboxTasks,
    loading,
    refresh: () => setRefreshNonce((value) => value + 1),
    async createBotOnEnvironment(environmentId, request) {
      const transport = createMobileBotTransport(relayConnectionFor(service, environmentId));
      const created = await createBot(transport, request, AbortSignal.timeout(25_000));
      setRefreshNonce((value) => value + 1);
      return created.bot;
    },
    async answerBotDecision(environmentId, request) {
      const transport = createMobileBotTransport(relayConnectionFor(service, environmentId));
      const result = await answerDecisionCard(transport, request, AbortSignal.timeout(25_000));
      setRefreshNonce((value) => value + 1);
      return result;
    },
    async replyBotDecision(environmentId, request) {
      const transport = createMobileBotTransport(relayConnectionFor(service, environmentId));
      const result = await replyDecisionCard(transport, request, AbortSignal.timeout(25_000));
      setRefreshNonce((value) => value + 1);
      return result;
    },
  };
}
