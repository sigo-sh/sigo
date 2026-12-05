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
import type { CloudUsageSummary } from "@sigo/cloud-environments/contract";
import { useEffect, useState } from "react";

import { createMobileBotTransport } from "../environment-api.ts";
import { relayConnectionFor } from "../environment/relay.ts";
import type { AccountComputer } from "../inbox/account-inbox-feed.ts";
import type { AccountBotEntry } from "./bot-preferences.ts";
import {
  fetchMobileCloudUsage,
  fetchMobileDecryptedPresence,
  provisionMobileCloudEnvironment,
  syncMobileSnapshotKey,
} from "./cloud-snapshots.ts";

export interface AccountBotsSnapshot {
  readonly entries: readonly AccountBotEntry[];
  readonly inboxTasks: readonly BotTaskInboxEntry[];
  readonly cloudUsage: CloudUsageSummary | undefined;
  readonly loading: boolean;
  readonly refresh: () => void;
  readonly provisionCloudEnvironment: () => Promise<string>;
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
  readonly queuedEvents: number;
  readonly quotaExhausted: boolean;
}

const POLL_INTERVAL_MS = 10_000;

/**
 * Aggregates Bots and Bot Inbox tasks across all computers in the account over Relay.
 * Uses E2E-encrypted `BotPresenceSnapshot` with ZERO container wakes for offline local computers
 * and Hibernated/quota-exhausted Cloud environments.
 */
export function useAccountBots(
  service: URL,
  computers: readonly AccountComputer[] | undefined,
  active: boolean,
): AccountBotsSnapshot {
  const [byEnv, setByEnv] = useState<ReadonlyMap<string, PerEnvironmentBots>>(() => new Map());
  const [cloudUsage, setCloudUsage] = useState<CloudUsageSummary | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [refreshNonce, setRefreshNonce] = useState(0);

  useEffect(() => {
    if (!active || !computers) return;
    let disposed = false;
    const controller = new AbortController();

    async function fetchAll() {
      if (!computers) return;
      const usage = await fetchMobileCloudUsage(service);
      if (disposed || controller.signal.aborted) return;
      if (usage) setCloudUsage(usage);

      const cloudById = new Map((usage?.environments ?? []).map((env) => [env.environmentId, env]));
      const allTargets: readonly AccountComputer[] = [
        ...computers,
        ...(usage?.environments ?? [])
          .filter((env) => !computers.some((c) => c.id === env.environmentId))
          .map((env) => ({
            id: env.environmentId,
            name: env.name,
            online: env.state === "running" && !usage?.exhausted,
          })),
      ];

      const results = await Promise.all(
        allTargets.map(async (computer) => {
          const cloudEnv = cloudById.get(computer.id);
          const quotaExhausted = Boolean(cloudEnv && usage?.exhausted);
          const avoidWake =
            !computer.online ||
            quotaExhausted ||
            (cloudEnv !== undefined && cloudEnv.state !== "running");

          if (avoidWake) {
            const presence = await fetchMobileDecryptedPresence(service, computer.id);
            return {
              computer,
              ok: false as const,
              snapshotBots: presence?.plaintext?.bots,
              snapshotName: presence?.plaintext?.environmentName,
              queuedEvents: presence?.queuedCount ?? 0,
              quotaExhausted: quotaExhausted || Boolean(presence?.quotaExhausted),
            };
          }
          try {
            const transport = createMobileBotTransport(relayConnectionFor(service, computer.id));
            const [botsRes, inboxRes] = await Promise.all([
              listBots(transport, controller.signal),
              listBotInbox(transport, controller.signal),
            ]);
            void syncMobileSnapshotKey(computer.id, transport);
            return {
              computer,
              ok: true as const,
              bots: botsRes.bots,
              inbox: inboxRes.entries,
              queuedEvents: 0,
              quotaExhausted: false,
            };
          } catch {
            const presence = await fetchMobileDecryptedPresence(service, computer.id);
            return {
              computer,
              ok: false as const,
              snapshotBots: presence?.plaintext?.bots,
              snapshotName: presence?.plaintext?.environmentName,
              queuedEvents: presence?.queuedCount ?? 0,
              quotaExhausted: quotaExhausted || Boolean(presence?.quotaExhausted),
            };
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
              queuedEvents: 0,
              quotaExhausted: false,
            });
          } else {
            const cached = previous.get(item.computer.id);
            next.set(item.computer.id, {
              bots: item.snapshotBots ?? cached?.bots ?? [],
              inbox: cached?.inbox ?? [],
              online: false,
              environmentName: item.snapshotName ?? item.computer.name,
              queuedEvents: item.queuedEvents,
              quotaExhausted: item.quotaExhausted,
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
        queuedEvents: state.queuedEvents,
        quotaExhausted: state.quotaExhausted || bot.status === "quota_exhausted",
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
    cloudUsage,
    loading,
    refresh: () => setRefreshNonce((value) => value + 1),
    async provisionCloudEnvironment() {
      const created = await provisionMobileCloudEnvironment(service);
      setRefreshNonce((value) => value + 1);
      return created.environmentId;
    },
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
