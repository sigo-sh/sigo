import type {
  InboxRequest,
  QuickReplyInput,
  StaleRequest,
  TerminalReference,
} from "@sigo/terminals/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";

import { previewInboxRequest, replyInboxRequest } from "../environment-api.ts";
import { relayConnectionFor } from "../environment/relay.ts";
import { confirmTakeover } from "../settings/takeover-confirm.ts";

/** 回复经中继要核对、发送、重读三次往返；文本粘贴后 core 还要等约 5 秒判断这一轮是否开始。 */
const REPLY_TIMEOUT_MS = 25_000;

export type QuickReplyView =
  | { kind: "loading" }
  | { kind: "current"; tail: string[] }
  | { kind: "stale"; stale: StaleRequest }
  | { kind: "failed" };

/**
 * 一项请求的快速回复：先 preview 核对并读末尾几行，发送后若 agent 仍在等就重读画面，
 * 不再等了就交给 `onAnswered`；任一步发现请求过期都转到过期页。回复的结果未知时不自动重发。
 */
export function useQuickReply(
  service: URL,
  reference: TerminalReference,
  request: InboxRequest,
  onAnswered: () => void,
) {
  const connection = relayConnectionFor(service, reference.environmentId);
  const preview = useQuery({
    queryKey: ["inbox-preview", connection.id, request],
    queryFn: ({ signal }) => previewInboxRequest(connection, request, signal),
    retry: false,
    gcTime: 0,
  });
  const [stale, setStale] = useState<StaleRequest>();
  /** 「接管前确认」弹窗还开着：这期间也算忙，不再弹第二个确认、不重复发送。 */
  const [confirming, setConfirming] = useState(false);
  const confirmingNow = useRef(false);
  const send = useMutation({
    mutationFn: (input: QuickReplyInput) =>
      replyInboxRequest(connection, request, input, AbortSignal.timeout(REPLY_TIMEOUT_MS)),
    onSuccess: (result) => {
      if (result.status !== "sent") setStale(result);
      else if (result.agent?.state === "blocked") void preview.refetch();
      else onAnswered();
    },
  });

  let view: QuickReplyView = { kind: "loading" };
  if (stale) view = { kind: "stale", stale };
  else if (preview.data?.status === "current") view = { kind: "current", tail: preview.data.tail };
  else if (preview.data) view = { kind: "stale", stale: preview.data };
  else if (preview.isError) view = { kind: "failed" };
  return {
    view,
    sending: send.isPending || confirming,
    /** 上一次发送没拿到回执：可能送达也可能没有。 */
    unconfirmed: send.isError,
    reload: () => void preview.refetch(),
    /** 回复即接管：开了「接管前确认」时先问一次，取消就不发。 */
    reply: (input: QuickReplyInput, onSent?: () => void) => {
      if (send.isPending || confirmingNow.current) return;
      confirmingNow.current = true;
      setConfirming(true);
      void confirmTakeover().then((confirmed) => {
        confirmingNow.current = false;
        setConfirming(false);
        if (confirmed) send.mutate(input, { onSuccess: () => onSent?.() });
      });
    },
  };
}
