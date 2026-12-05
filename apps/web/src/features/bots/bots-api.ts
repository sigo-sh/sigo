import {
  answerDecisionCard,
  correctDelegatedAnswer,
  createBot,
  deleteBot,
  getBot,
  getProofDiff,
  listBotInbox,
  listBots,
  markBotRead,
  openLivePreview,
  replyDecisionCard,
  saveBotDocument,
  sendBotMessage,
  streamBots,
  updateBot,
  updateBotPolicy,
  updateBotTask,
  wakeLivePreview,
  type BotApiTransport,
} from "@sigo/bots/client";
import type {
  BotDecisionAnswer,
  BotDocumentKind,
  BotStreamEvent,
  BotSummary,
  BotTaskInboxEntry,
  CreateBotRequest,
  GetBotResponse,
  UpdateBotPolicyRequest,
  UpdateBotRequest,
  UpdateBotTaskRequest,
} from "@sigo/bots/contract";
import {
  applyBotConversationEvent,
  initialBotConversationViewState,
  type BotConversationViewState,
} from "@sigo/bots/headless";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import {
  environmentKey,
  workbenchProof,
  type EnvironmentClient,
} from "../environment/environment-api.ts";
import { computerClient } from "../environment/environment-api.ts";
import { useWorkbench } from "../workbench/workbench-context.ts";

const BOTS_SIDEBAR_HIDDEN_KEY = "sigo:bots-sidebar-hidden";
const STREAM_RECONNECT_BASE_MS = 1_000;
const STREAM_RECONNECT_MAX_MS = 15_000;

export function botsListQueryKey(client: EnvironmentClient) {
  return ["bots", "list", environmentKey(client.target)] as const;
}

export function botDetailQueryKey(client: EnvironmentClient, botId: string) {
  return ["bots", "detail", environmentKey(client.target), botId] as const;
}

export function botInboxQueryKey(client: EnvironmentClient) {
  return ["bots", "inbox", environmentKey(client.target)] as const;
}

/** Build a `BotApiTransport` over an `EnvironmentClient` (proof-free for local owner, `bots` proof via Relay). */
export function createWebBotTransport(client: EnvironmentClient): BotApiTransport {
  return {
    async postJson(path, body, signal) {
      const { proof, lease } = await workbenchProof(client, "bots", signal, { join: true });
      return lease.api
        .post(path, {
          json: { ...proof, ...body },
          ...(signal && { signal }),
        })
        .json();
    },
    async openStream(path, body, signal) {
      const { proof, lease } = await workbenchProof(client, "bots", signal, { join: true });
      return lease.api.post(path, {
        json: { ...proof, ...body },
        ...(signal && { signal }),
        timeout: false,
      });
    },
  };
}

function readStoredSidebarHidden(): boolean {
  try {
    return localStorage.getItem(BOTS_SIDEBAR_HIDDEN_KEY) === "true";
  } catch {
    // Storage disabled: default to showing the Bots section.
    return false;
  }
}

/** Device-local preference controlling `"Hide from sidebar"` for the sidebar `Bots` section (`sigo:bots-sidebar-hidden`). */
export function useBotsSidebarHidden() {
  const [hidden, setHidden] = useState(readStoredSidebarHidden);

  function setStored(next: boolean) {
    setHidden(next);
    try {
      localStorage.setItem(BOTS_SIDEBAR_HIDDEN_KEY, String(next));
    } catch {
      // Non-fatal if persistence is disabled.
    }
  }

  return {
    hidden,
    hide: () => setStored(true),
    show: () => setStored(false),
  };
}

/** Background NDJSON stream loop updating React Query caches across tabs and trusted devices. */
async function runBotStreamLoop(
  transport: BotApiTransport,
  botId: string | undefined,
  signal: AbortSignal,
  onEvent: (event: BotStreamEvent) => void,
): Promise<void> {
  let attempt = 0;
  while (!signal.aborted) {
    try {
      await streamBots(transport, {
        ...(botId && { botId }),
        signal,
        onEvent(event) {
          attempt = 0;
          onEvent(event);
        },
      });
    } catch {
      if (signal.aborted) return;
    }
    if (signal.aborted) return;
    const delay = Math.min(STREAM_RECONNECT_MAX_MS, STREAM_RECONNECT_BASE_MS * 2 ** attempt);
    attempt = Math.min(attempt + 1, 5);
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, delay);
      signal.addEventListener(
        "abort",
        () => {
          window.clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });
  }
}

/**
 * Subscribe to Bots across all visible computers (flat account-level list per Decision 0051).
 * Streams live updates from each online computer so read/unread bold state and timestamps stay synced across devices.
 */
export function useAccountBots(environmentIds: readonly string[]) {
  const workbench = useWorkbench();
  const queryClient = useQueryClient();
  const clients = environmentIds.map((id) => computerClient(workbench, id));

  const queries = useQueries({
    queries: clients.map((client) => ({
      queryKey: botsListQueryKey(client),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        listBots(createWebBotTransport(client), signal),
      staleTime: 10_000,
      retry: false,
    })),
  });

  const idsKey = environmentIds.join("\n");
  useEffect(() => {
    if (clients.length === 0) return;
    const controller = new AbortController();
    for (const client of clients) {
      const transport = createWebBotTransport(client);
      const listKey = botsListQueryKey(client);
      void runBotStreamLoop(transport, undefined, controller.signal, (event) => {
        if (controller.signal.aborted) return;
        if (event.kind === "snapshot") {
          queryClient.setQueryData(listKey, {
            environmentId: event.environmentId,
            revision: event.revision,
            bots: event.bots,
          });
          void queryClient.invalidateQueries({ queryKey: botInboxQueryKey(client) });
        } else if (
          event.kind === "bots_updated" ||
          event.kind === "task_updated" ||
          event.kind === "decision_card_updated"
        ) {
          if (event.kind === "bots_updated") {
            queryClient.setQueryData(
              listKey,
              (
                prev:
                  | { environmentId: string; revision: number; bots: readonly BotSummary[] }
                  | undefined,
              ) => ({
                environmentId: prev?.environmentId ?? client.target.environmentId,
                revision: event.revision,
                bots: event.bots,
              }),
            );
          }
          void queryClient.invalidateQueries({ queryKey: botInboxQueryKey(client) });
        }
      });
    }
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on stable environmentIds string
  }, [idsKey, queryClient]);

  const bots: BotSummary[] = [];
  for (const query of queries) {
    if (query.data?.bots) {
      bots.push(...query.data.bots);
    }
  }
  bots.sort((a, b) => b.lastActivityAt - a.lastActivityAt || b.createdAt - a.createdAt);

  return {
    bots,
    isLoading: queries.length > 0 && queries.every((q) => q.isPending),
  };
}

/**
 * Projected active BotTask Inbox rows across all visible computers (Decision 0049):
 * `Needs you`, `In progress` (including `Waiting`), and unread `Done`, never listing child Runs.
 */
export function useAccountBotInbox(environmentIds: readonly string[]) {
  const workbench = useWorkbench();
  const clients = environmentIds.map((id) => computerClient(workbench, id));

  const queries = useQueries({
    queries: clients.map((client) => ({
      queryKey: botInboxQueryKey(client),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        listBotInbox(createWebBotTransport(client), signal),
      staleTime: 5_000,
      retry: false,
    })),
  });

  const entries: BotTaskInboxEntry[] = [];
  for (const query of queries) {
    if (query.data?.entries) {
      entries.push(...query.data.entries);
    }
  }
  const order = { attention: 0, active: 1, done: 2 } as const;
  entries.sort(
    (a, b) =>
      order[a.inboxGroup] - order[b.inboxGroup] ||
      b.updatedAt - a.updatedAt ||
      b.taskNumber - a.taskNumber,
  );

  return { entries };
}

/** Mark a BotTask read or settle a Bot DecisionCard from Inbox / Queue mode across any visible computer. */
export function useBotInboxActions() {
  const workbench = useWorkbench();
  const queryClient = useQueryClient();

  const markTaskRead = useMutation({
    mutationFn: ({
      environmentId,
      botId,
      taskId,
    }: {
      environmentId: string;
      botId: string;
      taskId: string;
    }) => {
      const client = computerClient(workbench, environmentId);
      return updateBotTask(createWebBotTransport(client), { botId, taskId, action: "mark_read" });
    },
    onSuccess(_res, vars) {
      const client = computerClient(workbench, vars.environmentId);
      void queryClient.invalidateQueries({ queryKey: botInboxQueryKey(client) });
      void queryClient.invalidateQueries({ queryKey: botsListQueryKey(client) });
    },
  });

  const answerCard = useMutation({
    mutationFn: ({
      environmentId,
      botId,
      cardId,
      expectedVersion,
      answer,
      deviceLabel,
    }: {
      environmentId: string;
      botId: string;
      cardId: string;
      expectedVersion: number;
      answer: BotDecisionAnswer;
      deviceLabel?: string | undefined;
    }) => {
      const client = computerClient(workbench, environmentId);
      return answerDecisionCard(createWebBotTransport(client), {
        botId,
        cardId,
        expectedVersion,
        answer,
        ...(deviceLabel !== undefined && { deviceLabel }),
      });
    },
    onSuccess(_res, vars) {
      const client = computerClient(workbench, vars.environmentId);
      void queryClient.invalidateQueries({ queryKey: botInboxQueryKey(client) });
      void queryClient.invalidateQueries({ queryKey: botsListQueryKey(client) });
      void queryClient.invalidateQueries({ queryKey: botDetailQueryKey(client, vars.botId) });
    },
  });

  const replyCard = useMutation({
    mutationFn: ({
      environmentId,
      botId,
      cardId,
      text,
    }: {
      environmentId: string;
      botId: string;
      cardId: string;
      text: string;
    }) => {
      const client = computerClient(workbench, environmentId);
      return replyDecisionCard(createWebBotTransport(client), {
        botId,
        cardId,
        text,
        operationId: `queue_${crypto.randomUUID()}`,
      });
    },
    onSuccess(_res, vars) {
      const client = computerClient(workbench, vars.environmentId);
      void queryClient.invalidateQueries({ queryKey: botDetailQueryKey(client, vars.botId) });
    },
  });

  const openPreview = useMutation({
    mutationFn: ({
      environmentId,
      botId,
      proofId,
      wake,
    }: {
      environmentId: string;
      botId: string;
      proofId: string;
      wake?: boolean | undefined;
    }) => {
      const client = computerClient(workbench, environmentId);
      const transport = createWebBotTransport(client);
      return wake
        ? wakeLivePreview(transport, botId, proofId)
        : openLivePreview(transport, { botId, proofId });
    },
    onSuccess(_res, vars) {
      if (vars.wake) {
        const client = computerClient(workbench, vars.environmentId);
        void queryClient.invalidateQueries({ queryKey: botDetailQueryKey(client, vars.botId) });
        void queryClient.invalidateQueries({ queryKey: botInboxQueryKey(client) });
      }
    },
  });

  const fetchProofDiff = (input: {
    environmentId: string;
    botId: string;
    proofId: string;
    filePath?: string | undefined;
  }) => {
    const client = computerClient(workbench, input.environmentId);
    return getProofDiff(createWebBotTransport(client), {
      botId: input.botId,
      proofId: input.proofId,
      ...(input.filePath !== undefined && { filePath: input.filePath }),
    });
  };

  return { markTaskRead, answerCard, replyCard, openPreview, fetchProofDiff };
}

/** Create a new Bot on the target computer and update its Bots list cache immediately. */
export function useCreateBotMutation(environmentId: string) {
  const workbench = useWorkbench();
  const queryClient = useQueryClient();
  const client = computerClient(workbench, environmentId);
  const transport = createWebBotTransport(client);

  return useMutation({
    mutationFn: (request: CreateBotRequest) => createBot(transport, request),
    onSuccess(created) {
      const detail: GetBotResponse = {
        bot: created.bot,
        items: created.items,
        documents: created.documents,
        tasks: [],
        decisionCards: [],
        delegatedAnswers: [],
        proofs: [],
        activeTurn: null,
      };
      queryClient.setQueryData(botDetailQueryKey(client, created.bot.id), detail);
      void queryClient.invalidateQueries({ queryKey: botsListQueryKey(client) });
    },
  });
}

/**
 * Live Bot conversation hook: loads initial detail, streams live deltas/items/memory receipts via `/api/bots/stream`,
 * and exposes mutations for messaging, read-state syncing, pause/resume, SOUL/MEMORY editing, and Bot deletion.
 */
export function useBotConversation(environmentId: string, botId: string) {
  const workbench = useWorkbench();
  const queryClient = useQueryClient();
  const client = computerClient(workbench, environmentId);
  const transport = createWebBotTransport(client);
  const detailKey = botDetailQueryKey(client, botId);
  const listKey = botsListQueryKey(client);

  const query = useQuery({
    queryKey: detailKey,
    queryFn: ({ signal }) => getBot(transport, botId, signal),
    retry: false,
  });

  const currentKey = `${environmentId}:${botId}`;
  const [streamRecord, setStreamRecord] = useState<
    { readonly key: string; readonly state: BotConversationViewState } | undefined
  >(undefined);
  const streamState = streamRecord?.key === currentKey ? streamRecord.state : undefined;

  useEffect(() => {
    const controller = new AbortController();
    void runBotStreamLoop(transport, botId, controller.signal, (event) => {
      if (controller.signal.aborted) return;
      if (event.kind === "bots_updated") {
        queryClient.setQueryData(
          listKey,
          (
            prev:
              | { environmentId: string; revision: number; bots: readonly BotSummary[] }
              | undefined,
          ) => ({
            environmentId: prev?.environmentId ?? environmentId,
            revision: event.revision,
            bots: event.bots,
          }),
        );
      }
      setStreamRecord((prev) => {
        const base =
          prev?.key === currentKey
            ? prev.state
            : initialBotConversationViewState(queryClient.getQueryData(detailKey));
        return { key: currentKey, state: applyBotConversationEvent(base, botId, event) };
      });
    });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- resubscribe only when environmentId or botId changes
  }, [environmentId, botId, queryClient]);

  const view: BotConversationViewState = streamState ?? initialBotConversationViewState(query.data);

  const sendMessageMutation = useMutation({
    mutationFn: (text: string) =>
      sendBotMessage(transport, {
        botId,
        text,
        operationId: `web_${crypto.randomUUID()}`,
      }),
    onSuccess(response) {
      setStreamRecord((prev) => {
        const base =
          prev?.key === currentKey ? prev.state : initialBotConversationViewState(query.data);
        const alreadyHas = base.items.some((item) => item.seq === response.userItem.seq);
        return {
          key: currentKey,
          state: {
            ...base,
            bot: response.bot,
            items: alreadyHas ? base.items : [...base.items, response.userItem],
          },
        };
      });
    },
  });

  const markReadMutation = useMutation({
    mutationFn: (readSeq: number) => markBotRead(transport, botId, readSeq),
    onSuccess(response) {
      setStreamRecord((prev) =>
        prev?.key === currentKey
          ? { key: currentKey, state: { ...prev.state, bot: response.bot } }
          : prev,
      );
      void queryClient.invalidateQueries({ queryKey: listKey });
    },
  });

  const updateBotMutation = useMutation({
    mutationFn: (request: Omit<UpdateBotRequest, "botId">) =>
      updateBot(transport, { botId, ...request }),
    onSuccess(response) {
      setStreamRecord((prev) =>
        prev?.key === currentKey
          ? { key: currentKey, state: { ...prev.state, bot: response.bot } }
          : prev,
      );
      void queryClient.invalidateQueries({ queryKey: listKey });
    },
  });

  const saveDocumentMutation = useMutation({
    mutationFn: ({ kind, content }: { kind: BotDocumentKind; content: string }) =>
      saveBotDocument(transport, botId, kind, content),
    onSuccess(response) {
      setStreamRecord((prev) => {
        const base =
          prev?.key === currentKey ? prev.state : initialBotConversationViewState(query.data);
        const docs = base.documents.map((doc) =>
          doc.kind === response.document.kind ? response.document : doc,
        );
        return { key: currentKey, state: { ...base, bot: response.bot, documents: docs } };
      });
      void queryClient.invalidateQueries({ queryKey: listKey });
    },
  });

  const deleteBotMutation = useMutation({
    mutationFn: () => deleteBot(transport, botId),
    onSuccess() {
      queryClient.removeQueries({ queryKey: detailKey });
      void queryClient.invalidateQueries({ queryKey: listKey });
      void queryClient.invalidateQueries({ queryKey: botInboxQueryKey(client) });
    },
  });

  const answerDecisionMutation = useMutation({
    mutationFn: (input: {
      readonly cardId: string;
      readonly expectedVersion: number;
      readonly answer: BotDecisionAnswer;
      readonly deviceLabel?: string | undefined;
    }) =>
      answerDecisionCard(transport, {
        botId,
        cardId: input.cardId,
        expectedVersion: input.expectedVersion,
        answer: input.answer,
        ...(input.deviceLabel !== undefined && { deviceLabel: input.deviceLabel }),
      }),
    onSuccess(response) {
      if (response.ok) {
        setStreamRecord((prev) => {
          const base =
            prev?.key === currentKey ? prev.state : initialBotConversationViewState(query.data);
          const cards = base.decisionCards.some((c) => c.id === response.card.id)
            ? base.decisionCards.map((c) => (c.id === response.card.id ? response.card : c))
            : [...base.decisionCards, response.card];
          const tasks = response.task
            ? base.tasks.map((t) => (t.id === response.task?.id ? response.task : t))
            : base.tasks;
          return {
            key: currentKey,
            state: { ...base, bot: response.bot, decisionCards: cards, tasks },
          };
        });
      } else if (response.card) {
        const latestCard = response.card;
        setStreamRecord((prev) => {
          const base =
            prev?.key === currentKey ? prev.state : initialBotConversationViewState(query.data);
          const cards = base.decisionCards.map((c) => (c.id === latestCard.id ? latestCard : c));
          return { key: currentKey, state: { ...base, decisionCards: cards } };
        });
      }
      void queryClient.invalidateQueries({ queryKey: listKey });
      void queryClient.invalidateQueries({ queryKey: botInboxQueryKey(client) });
    },
  });

  const replyDecisionMutation = useMutation({
    mutationFn: (input: { readonly cardId: string; readonly text: string }) =>
      replyDecisionCard(transport, {
        botId,
        cardId: input.cardId,
        text: input.text,
        operationId: `web_reply_${crypto.randomUUID()}`,
      }),
    onSuccess(response) {
      setStreamRecord((prev) => {
        const base =
          prev?.key === currentKey ? prev.state : initialBotConversationViewState(query.data);
        const alreadyHas = base.items.some((item) => item.seq === response.userItem.seq);
        return {
          key: currentKey,
          state: {
            ...base,
            bot: response.bot,
            items: alreadyHas ? base.items : [...base.items, response.userItem],
          },
        };
      });
    },
  });

  const correctDelegatedMutation = useMutation({
    mutationFn: (input: { readonly delegatedAnswerId: string; readonly correction: string }) =>
      correctDelegatedAnswer(transport, {
        botId,
        delegatedAnswerId: input.delegatedAnswerId,
        correction: input.correction,
      }),
    onSuccess(response) {
      setStreamRecord((prev) => {
        const base =
          prev?.key === currentKey ? prev.state : initialBotConversationViewState(query.data);
        const delegatedAnswers = base.delegatedAnswers.map((d) =>
          d.id === response.delegatedAnswer.id ? response.delegatedAnswer : d,
        );
        return { key: currentKey, state: { ...base, bot: response.bot, delegatedAnswers } };
      });
      void queryClient.invalidateQueries({ queryKey: detailKey });
    },
  });

  const updateTaskMutation = useMutation({
    mutationFn: (request: Omit<UpdateBotTaskRequest, "botId">) =>
      updateBotTask(transport, { botId, ...request }),
    onSuccess(response) {
      setStreamRecord((prev) => {
        const base =
          prev?.key === currentKey ? prev.state : initialBotConversationViewState(query.data);
        const tasks = base.tasks.map((t) => (t.id === response.task.id ? response.task : t));
        return { key: currentKey, state: { ...base, bot: response.bot, tasks } };
      });
      void queryClient.invalidateQueries({ queryKey: listKey });
      void queryClient.invalidateQueries({ queryKey: botInboxQueryKey(client) });
    },
  });

  const updatePolicyMutation = useMutation({
    mutationFn: (request: Omit<UpdateBotPolicyRequest, "botId">) =>
      updateBotPolicy(transport, { botId, ...request }),
    onSuccess(response) {
      setStreamRecord((prev) =>
        prev?.key === currentKey
          ? { key: currentKey, state: { ...prev.state, bot: response.bot } }
          : prev,
      );
      void queryClient.invalidateQueries({ queryKey: listKey });
    },
  });

  const openPreviewMutation = useMutation({
    mutationFn: ({
      proofId,
      wake,
    }: {
      readonly proofId: string;
      readonly wake?: boolean | undefined;
    }) =>
      wake
        ? wakeLivePreview(transport, botId, proofId)
        : openLivePreview(transport, { botId, proofId }),
    onSuccess(_res, vars) {
      if (vars.wake) {
        void queryClient.invalidateQueries({ queryKey: detailKey });
      }
    },
  });

  const fetchProofDiff = (proofId: string, filePath?: string) =>
    getProofDiff(transport, {
      botId,
      proofId,
      ...(filePath !== undefined && { filePath }),
    });

  return {
    view,
    isLoading: query.isPending && !streamState,
    isError: query.isError && !streamState,
    sendMessage: sendMessageMutation,
    markRead: markReadMutation,
    updateBot: updateBotMutation,
    saveDocument: saveDocumentMutation,
    deleteBot: deleteBotMutation,
    answerDecision: answerDecisionMutation,
    replyDecision: replyDecisionMutation,
    correctDelegated: correctDelegatedMutation,
    updateTask: updateTaskMutation,
    updatePolicy: updatePolicyMutation,
    openPreview: openPreviewMutation,
    fetchProofDiff,
  };
}
