import type { QueryClient } from "@tanstack/react-query";

import type { Network } from "@sigla/shared-kernel";

import {
  ConnectorsApiError,
  createConnectorsApi,
  type ConnectorsApi,
} from "../../infrastructure/client/connectorsApi";
import type {
  ConnectorsRuntime,
  OwnerSessionRef,
} from "../../infrastructure/client/connectorsRuntime";
import { withOwnerSession } from "../../infrastructure/client/ownerSession";

// 连接管理 hook 共用的两样东西：queryKey 的所有者维度（token 禁止进 key）与「带会话调 apps/bot」的收口。
// 与 bot 核心的 `ownerKey` / `withBotApi` 同语义；connectors 不 import 核心（ADR-0327 规则一）。

type Session = OwnerSessionRef | null | undefined;

export function ownerKey(runtime: ConnectorsRuntime, network: Network, session: Session) {
  return [network, runtime.botOrigin(), session?.walletAddress, session?.userId];
}

/**
 * 经所有者会话调连接端点。全局暂停是 `/me` 的判定：服务端拒了就重拉它（核心的 `["bot-access"]` 查询），Bot tab 换成维护中。
 */
export async function withConnectorsApi<T>(
  runtime: ConnectorsRuntime,
  client: QueryClient,
  session: Session,
  run: (api: ConnectorsApi) => Promise<T>,
): Promise<T> {
  try {
    return await withOwnerSession(runtime, session, {
      run: (origin, accessToken) => run(createConnectorsApi(origin, accessToken)),
      error: (kind) =>
        new ConnectorsApiError(kind === "session_invalid" ? "session_invalid" : "unknown"),
      isSessionInvalid: (error) =>
        error instanceof ConnectorsApiError && error.failure === "session_invalid",
    });
  } catch (error) {
    if (error instanceof ConnectorsApiError && error.failure === "paused") {
      await client.invalidateQueries({ queryKey: ["bot-access"] });
    }
    throw error;
  }
}
