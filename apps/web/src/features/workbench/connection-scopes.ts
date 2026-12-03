import type { ClientTransportScope, PaneStreamScope } from "@sigo/environment/contract";
import type { TerminalDirectory } from "@sigo/terminals/contract";

import { isDirectoryStale } from "./directory-freshness.ts";
import type { ViewStatus } from "./terminal-session-types.ts";

// Web 工作台四范围连接状态统一归类（SIGO-262）：
// 1. 客户端到环境传输（Companion 不可达 / 中继断链 / 授权失效）
// 2. 本机 core（或远端电脑宿主 core）失联（仅来自 Companion 推送的 localCoreStatus 或 503 core_unavailable）
// 3. 机器目标掉线 / 身份失配（由 machine-target-status.ts 按目标隔离）
// 4. 单窗格终端流中断（仅暂停该窗格并保留最后一帧，不牵连其他窗格）

export interface ConnectionScopesInput {
  readonly local: boolean;
  readonly desktop: boolean;
  readonly companionServing: boolean;
  readonly transportScope: ClientTransportScope;
  readonly coreUnavailable: boolean;
  readonly directory: TerminalDirectory | undefined;
}

export interface ResolvedConnectionScopes {
  /** 范围 1：客户端到环境传输状态。 */
  readonly transport: ClientTransportScope;
  /** 客户端到环境传输是否中断（Companion 不可达或中继断链）。 */
  readonly transportLost: boolean;
  /** 范围 2（本机工作台）：Companion 可达但本机 core 失联。 */
  readonly localCoreLost: boolean;
  /** 范围 2（经中继 Web）：中继与远端 Companion 可达，但远端电脑上的宿主 core 失联。 */
  readonly remoteCoreLost: boolean;
  /** 目录处于待同步（stale/syncing）但会话本身健康，窗格继续可用。 */
  readonly directoryStale: boolean;
  /** 是否应调暗整个主区（仅本机 core 真正失联时，遵守 DeskStateCoreLost）。 */
  readonly dimMain: boolean;
  /** 环境层故障是否需要暂停已打开的窗格。 */
  readonly pausesPanes: boolean;
}

export function resolveConnectionScopes(input: ConnectionScopesInput): ResolvedConnectionScopes {
  const { local, desktop, companionServing, transportScope, coreUnavailable, directory } = input;
  const transport: ClientTransportScope =
    desktop && local && !companionServing ? "companion_unavailable" : transportScope;
  const transportLost = transport === "companion_unavailable" || transport === "relay_disconnected";
  const coreState = directory?.coreStatus?.state;
  const coreLost =
    !transportLost &&
    transport !== "unauthorized" &&
    (coreUnavailable || coreState === "reconnecting" || coreState === "unreachable");
  const localCoreLost = local && coreLost;
  const remoteCoreLost = !local && coreLost;
  const directoryStale = !transportLost && !coreLost && isDirectoryStale(directory);
  // 桌面 Companion 退出时原生 TerminalHost 通道仍存活；本机浏览器 Companion 断链由传输横幅与各自窗格流呈现，不误判为 core 失联。
  const pausesPanes = coreLost || (!local && transport === "relay_disconnected");
  return {
    transport,
    transportLost,
    localCoreLost,
    remoteCoreLost,
    directoryStale,
    dimMain: localCoreLost,
    pausesPanes,
  };
}

/** 范围 4：将单窗格连接状态映射为规范的 `PaneStreamScope`。 */
export function resolvePaneStreamScope({
  status,
  pausedByLoss,
  exited,
  hostUnavailable = false,
}: {
  status: ViewStatus;
  pausedByLoss: boolean;
  exited: boolean;
  hostUnavailable?: boolean;
}): PaneStreamScope {
  if (exited) return "finished";
  if (pausedByLoss) return "paused";
  if (hostUnavailable) return "host_unavailable";
  if (status === "viewing" || status === "connecting") return "live";
  return "disconnected";
}
