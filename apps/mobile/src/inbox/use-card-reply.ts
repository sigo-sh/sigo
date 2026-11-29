import type { InboxEntry, QuickReplyKey } from "@sigo/terminals/contract";
import { useEffect, useRef, useState } from "react";

import { previewInboxRequest, replyInboxRequest } from "../environment-api.ts";
import { relayConnectionFor } from "../environment/relay.ts";
import { sendCardReply, type CardReplyOutcome } from "./card-reply.ts";

/** 回复经中继要核对、发送两次往返；文本粘贴后 core 还要等约 5 秒判断这一轮是否开始。 */
const REPLY_TIMEOUT_MS = 25_000;

export type CardReplyState = CardReplyOutcome | { kind: "idle" } | { kind: "checking" };

export interface CardReply {
  state: CardReplyState;
  /** 正在发送的键；有值时所有回复键都按不动。 */
  sending: QuickReplyKey | undefined;
  /** 按一个回复键：先向电脑核对请求仍有效，再发送；过期、核对失败都不发送。 */
  reply: (key: QuickReplyKey) => void;
}

/**
 * Inbox 摘要卡的卡内回复：按键直接发，不先弹快速回复页；发送即由这台设备隐式接管（ADR-0016）。
 * 结果未知时不自动重发，交用户核对。
 */
export function useCardReply(service: URL, entry: InboxEntry): CardReply {
  const [state, setState] = useState<CardReplyState>({ kind: "idle" });
  const [sending, setSending] = useState<QuickReplyKey>();
  const inFlight = useRef(false);
  const controllers = useRef(new Set<AbortController>());
  const mounted = useRef(true);

  useEffect(
    () => () => {
      mounted.current = false;
      for (const controller of controllers.current) controller.abort();
      controllers.current.clear();
    },
    [],
  );

  function reply(key: QuickReplyKey) {
    const request = entry.request;
    if (inFlight.current || !request) return;
    inFlight.current = true;
    setState({ kind: "checking" });
    setSending(key);
    const controller = new AbortController();
    controllers.current.add(controller);
    const timer = setTimeout(() => controller.abort(), REPLY_TIMEOUT_MS);
    const { signal } = controller;
    void sendCardReply({
      environment: relayConnectionFor(service, request.reference.environmentId),
      request,
      key,
      signal,
      preview: previewInboxRequest,
      send: replyInboxRequest,
    })
      .then((outcome) => {
        if (mounted.current) setState(outcome);
      })
      .finally(() => {
        clearTimeout(timer);
        controllers.current.delete(controller);
        inFlight.current = false;
        if (mounted.current) setSending(undefined);
      });
  }

  return { state, sending, reply };
}
