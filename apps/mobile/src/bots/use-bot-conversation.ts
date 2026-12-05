import {
  answerDecisionCard,
  correctDelegatedAnswer,
  deleteBot,
  getBot,
  getProofDiff,
  markBotRead,
  openLivePreview,
  replyDecisionCard,
  saveBotDocument,
  sendBotMessage,
  streamBots,
  updateBot,
  updateBotPolicy,
  wakeLivePreview,
} from "@sigo/bots/client";
import type {
  BotDecisionAnswer,
  BotDocumentKind,
  GetProofDiffResponse,
  OpenLivePreviewResponse,
  UpdateBotPolicyRequest,
  UpdateBotRequest,
} from "@sigo/bots/contract";
import {
  applyBotConversationEvent,
  initialBotConversationViewState,
  type BotConversationViewState,
} from "@sigo/bots/headless";
import { randomUUID } from "expo-crypto";
import { useEffect, useMemo, useState } from "react";

import { createMobileBotTransport } from "../environment-api.ts";
import { mobileDeviceLabel } from "../environment/device-label.ts";
import { relayConnectionFor } from "../environment/relay.ts";

export interface BotConversationActions {
  readonly state: BotConversationViewState;
  readonly loading: boolean;
  readonly error: string | null;
  readonly sending: boolean;
  readonly answeringCardId: string | null;
  readonly previewBusy: boolean;
  readonly sendMessage: (text: string) => Promise<void>;
  readonly answerCard: (
    cardId: string,
    expectedVersion: number,
    answer: BotDecisionAnswer,
  ) => Promise<Awaited<ReturnType<typeof answerDecisionCard>>>;
  readonly replyCard: (cardId: string, text: string) => Promise<void>;
  readonly correctDelegated: (delegatedAnswerId: string, correction: string) => Promise<void>;
  readonly updateBotAction: (action: UpdateBotRequest["action"], name?: string) => Promise<void>;
  readonly updatePolicy: (input: Omit<UpdateBotPolicyRequest, "botId">) => Promise<void>;
  readonly saveDocument: (kind: BotDocumentKind, content: string) => Promise<void>;
  readonly removeBot: () => Promise<void>;
  readonly openPreview: (proofId: string, wake?: boolean) => Promise<OpenLivePreviewResponse>;
  readonly fetchDiff: (proofId: string, filePath?: string) => Promise<GetProofDiffResponse>;
}

/**
 * Live streaming mobile BotConversation hook backed by `@sigo/bots/client` (`streamBots`) and `@sigo/bots/headless`.
 * Automatically reconnects on foreground resume or transient Relay interruptions.
 */
export function useBotConversation({
  service,
  environmentId,
  botId,
  active,
}: {
  readonly service: URL;
  readonly environmentId: string;
  readonly botId: string;
  readonly active: boolean;
}): BotConversationActions {
  const [state, setState] = useState<BotConversationViewState>(() =>
    initialBotConversationViewState(),
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [answeringCardId, setAnsweringCardId] = useState<string | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);

  const transport = useMemo(
    () => createMobileBotTransport(relayConnectionFor(service, environmentId)),
    [service, environmentId],
  );

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();

    async function connectLoop() {
      let attempt = 0;
      while (!controller.signal.aborted) {
        try {
          if (attempt === 0) {
            const initial = await getBot(transport, botId, controller.signal);
            if (!controller.signal.aborted) {
              setState(initialBotConversationViewState(initial));
              setLoading(false);
              setError(null);
            }
          }
          await streamBots(transport, {
            botId,
            signal: controller.signal,
            onEvent: (event) => {
              if (controller.signal.aborted) return;
              setState((current) => applyBotConversationEvent(current, botId, event));
              setLoading(false);
              setError(null);
            },
          });
          attempt = 0;
        } catch {
          if (controller.signal.aborted) break;
          attempt += 1;
          setError("Connection paused. Reconnecting…");
          setLoading(false);
          const delayMs = Math.min(8000, 1000 * attempt);
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, delayMs);
            controller.signal.addEventListener(
              "abort",
              () => {
                clearTimeout(timer);
                resolve();
              },
              { once: true },
            );
          });
        }
      }
    }

    void connectLoop();
    return () => {
      controller.abort();
    };
  }, [transport, botId, active]);

  // Mark conversation read whenever new messages arrive while visible.
  const hasBot = state.bot !== undefined;
  const latestSeq = state.bot?.lastMessageSeq ?? 0;
  const readSeq = state.bot?.readSeq ?? 0;
  useEffect(() => {
    if (!active || !hasBot || latestSeq <= readSeq) return;
    void markBotRead(transport, botId, latestSeq, AbortSignal.timeout(10_000)).catch(
      () => undefined,
    );
  }, [active, hasBot, transport, botId, latestSeq, readSeq]);

  return {
    state,
    loading,
    error,
    sending,
    answeringCardId,
    previewBusy,
    async sendMessage(text) {
      const trimmed = text.trim();
      if (!trimmed) return;
      setSending(true);
      try {
        const res = await sendBotMessage(
          transport,
          { botId, text: trimmed, operationId: randomUUID() },
          AbortSignal.timeout(25_000),
        );
        setState((current) => ({
          ...current,
          bot: res.bot,
          items: current.items.some((item) => item.seq === res.userItem.seq)
            ? current.items
            : [...current.items, res.userItem].sort((a, b) => a.seq - b.seq),
        }));
      } finally {
        setSending(false);
      }
    },
    async answerCard(cardId, expectedVersion, answer) {
      setAnsweringCardId(cardId);
      try {
        return await answerDecisionCard(
          transport,
          {
            botId,
            cardId,
            expectedVersion,
            answer,
            deviceLabel: mobileDeviceLabel().name,
          },
          AbortSignal.timeout(25_000),
        );
      } finally {
        setAnsweringCardId(null);
      }
    },
    async replyCard(cardId, text) {
      await replyDecisionCard(
        transport,
        { botId, cardId, text: text.trim(), operationId: randomUUID() },
        AbortSignal.timeout(25_000),
      );
    },
    async correctDelegated(delegatedAnswerId, correction) {
      const result = await correctDelegatedAnswer(
        transport,
        { botId, delegatedAnswerId, correction: correction.trim() },
        AbortSignal.timeout(25_000),
      );
      setState((current) => ({
        ...current,
        bot: result.bot,
        delegatedAnswers: current.delegatedAnswers.map((entry) =>
          entry.id === result.delegatedAnswer.id ? result.delegatedAnswer : entry,
        ),
      }));
    },
    async updateBotAction(action, name) {
      const res = await updateBot(
        transport,
        { botId, action, ...(name !== undefined && { name }) },
        AbortSignal.timeout(20_000),
      );
      setState((current) => ({ ...current, bot: res.bot }));
    },
    async updatePolicy(input) {
      const res = await updateBotPolicy(
        transport,
        { botId, ...input },
        AbortSignal.timeout(20_000),
      );
      setState((current) => ({ ...current, bot: res.bot }));
    },
    async saveDocument(kind, content) {
      const res = await saveBotDocument(
        transport,
        botId,
        kind,
        content,
        AbortSignal.timeout(20_000),
      );
      setState((current) => ({
        ...current,
        bot: res.bot,
        documents: current.documents.map((doc) =>
          doc.kind === res.document.kind ? res.document : doc,
        ),
      }));
    },
    async removeBot() {
      await deleteBot(transport, botId, AbortSignal.timeout(20_000));
      setState((current) => ({ ...current, deleted: true }));
    },
    async openPreview(proofId, wake = false) {
      setPreviewBusy(true);
      try {
        return wake
          ? await wakeLivePreview(transport, botId, proofId, AbortSignal.timeout(30_000))
          : await openLivePreview(transport, { botId, proofId }, AbortSignal.timeout(25_000));
      } finally {
        setPreviewBusy(false);
      }
    },
    async fetchDiff(proofId, filePath) {
      return getProofDiff(
        transport,
        { botId, proofId, ...(filePath !== undefined && { filePath }) },
        AbortSignal.timeout(25_000),
      );
    },
  };
}
