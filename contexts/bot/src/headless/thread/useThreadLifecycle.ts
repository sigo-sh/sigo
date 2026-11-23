import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";

import type { BotOwnerSession } from "../../infrastructure/client/botRuntime";
import { useBotRuntime } from "../providers/botRuntimeSlot";
import {
  observeThreadOwner,
  rememberPrefetchedTicket,
  threadOwnerOf,
  threadStoreFor,
} from "./threadStore";
import { exchangeWsTicket } from "./ThreadSync";

/**
 * 线程 store 与[[本地副本]]跟随所有者身份的生命周期（ADR-0230 §4）：登出（null）/ 切换账户即全清；`undefined` = 会话还在
 * 恢复，不判。壳在装配根挂一次（不随 Bot 屏卸载），否则在别的屏登出时清不到。社交频道同一张注册表，一并清。
 */
export function useThreadStoreLifecycle(session: BotOwnerSession | null | undefined): void {
  const runtime = useBotRuntime();
  const owner = session == null ? session : threadOwnerOf(runtime, session);
  useEffect(() => {
    if (owner === undefined) return;
    void observeThreadOwner(owner);
  }, [runtime, owner]);
}

/** 一屏能露出的行数上限：多的按下时再读，不为长列表一次解密几十份副本。 */
const PRELOAD_REPLICA_LIMIT = 8;

/**
 * 列表一出现就把靠前几个 bot 的[[本地副本]]读进线程 store（ADR-0240）：解密要几十毫秒，等按下才读来不及，
 * 进线程的转场里会闪一帧骨架。只读本机，不换票、不建连。store 由注册表持有，重复调用不重复读。
 */
export function usePreloadThreadReplicas(
  session: BotOwnerSession | null | undefined,
  botIds: readonly string[] | undefined,
): void {
  const runtime = useBotRuntime();
  const owner = session == null ? null : threadOwnerOf(runtime, session);
  const ids = botIds?.slice(0, PRELOAD_REPLICA_LIMIT).join("\n") ?? "";
  useEffect(() => {
    if (owner === null || ids === "") return;
    for (const botId of ids.split("\n")) threadStoreFor(owner, botId);
  }, [owner, ids]);
}

/**
 * 意图预取（ADR-0229 §1）：侧栏 / 列表里的 bot 项悬停或按下（mobile 是按下）时调。读副本进 store、预换一张 WS 票；
 * `<ThreadSync>` 挂上时直接用这张票建连，省掉一次换票往返。真正的 WS 仍由连接器建（连接要随屏需求开合）。
 */
export function usePrefetchThread(
  session: BotOwnerSession | null | undefined,
): (botId: string) => void {
  const runtime = useBotRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return (botId) => {
    if (session == null) return;
    const owner = threadOwnerOf(runtime, session);
    threadStoreFor(owner, botId);
    rememberPrefetchedTicket(owner, botId, () =>
      exchangeWsTicket(runtime, network, queryClient, session, botId),
    );
  };
}
