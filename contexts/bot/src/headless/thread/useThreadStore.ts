import { useSyncExternalStore } from "react";

import { subscribeConversationRegistry } from "@sigla/conversation-store";

import type { BotOwnerSession } from "../../infrastructure/client/botRuntime";
import { useBotRuntime } from "../providers/botRuntimeSlot";
import { threadOwnerOf, threadStoreFor, type ThreadStore } from "./threadStore";

/**
 * 当前所有者 × bot 的线程 store（连接器与 UI 共用同一份）。订阅注册表：被清掉（删 bot / 登出）后换到新建的那份，
 * 连接器与 UI 不会一个写旧的、一个读新的。`useBotRuntime` 已把副本端口绑到 `bot` 来源。
 */
export function useThreadStore(session: BotOwnerSession, botId: string): ThreadStore {
  const runtime = useBotRuntime();
  const owner = threadOwnerOf(runtime, session);
  return useSyncExternalStore(subscribeConversationRegistry, () => threadStoreFor(owner, botId));
}
