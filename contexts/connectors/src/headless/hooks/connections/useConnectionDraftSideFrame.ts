import { useQueryClient } from "@tanstack/react-query";

import type { ThreadSideFrame } from "@sigla/agent-tooling";
import { useCurrentNetwork } from "@sigla/runtime-registry";

import {
  CONNECTION_DRAFT_FRAME,
  decodeConnectionDraftFrame,
} from "../../../domain/connections/connectionDraft";
import type { OwnerSessionRef } from "../../../infrastructure/client/connectorsRuntime";
import { useConnectorsRuntime } from "../../providers/connectorsRuntimeSlot";
import { refreshAfterConnectionDraftPush } from "./connectionKeys";

/**
 * 线程连接上的连接草稿结论推送（ADR-0295 §6，SIG-234 从核心的线程同步迁来）：所有者状态推送，在等的发起端立即重查、其他端刷新连接列表。两壳把它交给
 * 核心的线程同步（旁路帧，不进线程消息）。
 */
export function useConnectionDraftSideFrame(
  session: OwnerSessionRef | null | undefined,
): ThreadSideFrame {
  const queryClient = useQueryClient();
  const runtime = useConnectorsRuntime();
  const network = useCurrentNetwork();
  return {
    type: CONNECTION_DRAFT_FRAME,
    handle: (raw) => {
      if (decodeConnectionDraftFrame(raw) === null) return;
      refreshAfterConnectionDraftPush(queryClient, runtime, network, session);
    },
  };
}
