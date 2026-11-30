import type {
  InboxRequest,
  QuickReplyInput,
  StaleRequest,
  TerminalReference,
} from "@sigo/terminals/contract";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { previewInboxRequest, replyInboxRequest } from "../environment-api.ts";
import { InboxConnectionChanged } from "../environment/connection.ts";
import { relayConnectionFor } from "../environment/relay.ts";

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
  online: boolean,
  connectionToken: () => symbol | undefined,
) {
  const connection = relayConnectionFor(service, reference.environmentId);
  const preview = useQuery({
    queryKey: ["inbox-preview", connection.id, request],
    queryFn: ({ signal }) => previewInboxRequest(connection, request, signal),
    enabled: online,
    retry: false,
    gcTime: 0,
  });
  const [stale, setStale] = useState<StaleRequest>();
  const send = useMutation({
    networkMode: "always",
    retry: false,
    mutationFn: async ({ input, token }: { input: QuickReplyInput; token: symbol }) => {
      try {
        return await replyInboxRequest(
          connection,
          request,
          input,
          AbortSignal.timeout(REPLY_TIMEOUT_MS),
          () => connectionToken() === token,
        );
      } catch (error) {
        if (error instanceof InboxConnectionChanged) return;
        throw error;
      }
    },
    onSuccess: (result, { token }) => {
      if (!result) return;
      if (result.status !== "sent") setStale(result);
      else if (result.agent?.state === "blocked") {
        if (connectionToken() === token) void preview.refetch();
      } else onAnswered();
    },
  });

  let view: QuickReplyView = { kind: "loading" };
  if (stale) view = { kind: "stale", stale };
  else if (preview.data?.status === "current") view = { kind: "current", tail: preview.data.tail };
  else if (preview.data) view = { kind: "stale", stale: preview.data };
  else if (preview.isError) view = { kind: "failed" };
  return {
    view,
    sending: send.isPending,
    /** 上一次发送没拿到回执：可能送达也可能没有。 */
    unconfirmed: send.isError,
    reload: () => void preview.refetch(),
    /** 回复即接管：发送时由这台设备隐式取得输入权，不弹确认。 */
    reply: (input: QuickReplyInput, onSent?: () => void) => {
      const token = connectionToken();
      if (!token || send.isPending) return;
      send.mutate(
        { input, token },
        {
          onSuccess: (result) => {
            if (result) onSent?.();
          },
        },
      );
    },
  };
}
