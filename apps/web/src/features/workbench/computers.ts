import { isRelayId } from "@sigo/relay/contract";
import type { InboxEntry, TerminalDirectory, TerminalInbox } from "@sigo/terminals/contract";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { accountEnvironmentsQuery, accountSessionQuery } from "../account/account-session.ts";
import { useDesktopAccount, useDesktopEnvironments } from "../desktop/use-desktop.ts";
import { computerClient } from "../environment/environment-api.ts";
import {
  useEnvironmentProjection,
  useEnvironmentProjections,
  type EnvironmentProjectionStoreState,
} from "../environment/environment-projection.ts";
import type { InboxState } from "../inbox/inbox-api.ts";
import { useWorkbench } from "./workbench-context.ts";

// 侧栏按电脑汇总（路线文档「电脑与 core」、SIGO-112 / SIGO-262）：登录账号后桌面和本机浏览器列出账号下所有电脑，
// 本机与账号下其他电脑统一共享 `/api/environment/stream` 投影流（与主区共用同一份模块级 store，不再做周期性
// `/api/terminals` 轮询）。托管 Web 一页只打开一台电脑，就是这一台。

export type ComputerStatus =
  /** 读得到目录。 */
  | "online"
  /** 中继说不在线，或这次读不到；已读到的 Space 和 Inbox 照常列出。 */
  | "offline"
  /** 那台电脑开了「新设备需批准」，在等它批准这台电脑。 */
  | "approval"
  /** 那台电脑拒绝或撤销了这台电脑，或账号里已没有它。 */
  | "refused";

export interface Computer {
  environmentId: string;
  name: string;
  /** 桌面的本机；Web 上是当前打开的那台。 */
  local: boolean;
  /** 主区正在显示这台。 */
  current: boolean;
  status: ComputerStatus;
  /** 等那台电脑批准时，本设备算出的核对码（在那台电脑上核对）。 */
  approvalCode: string | undefined;
  /** 最近一次读到的目录；从没读到过时为空。 */
  directory: TerminalDirectory | undefined;
}

/** 读不到另一台电脑的目录：接入失败的原因，等待批准时另带核对码。 */
export class ComputerUnavailable extends Error {
  override name = "ComputerUnavailable";
  readonly reason: string;
  readonly code: string | undefined;
  constructor(reason: string, code?: string) {
    super(`Computer unavailable: ${reason}.`);
    this.reason = reason;
    this.code = code;
  }
}

const REFUSALS = new Set(["not_in_account", "grant_rejected", "device_revoked", "approval_denied"]);

/** 接入失败的原因归到组头状态。 */
export function computerStatus(
  error: unknown,
  listedOnline: boolean,
  loaded: boolean,
): ComputerStatus {
  if (error instanceof ComputerUnavailable) {
    if (error.reason === "approval_pending") return "approval";
    if (REFUSALS.has(error.reason)) return "refused";
    return "offline";
  }
  if (error) return "offline";
  return loaded || listedOnline ? "online" : "offline";
}

function projectionComputerStatus(
  stream: EnvironmentProjectionStoreState | undefined,
  listedOnline: boolean,
): ComputerStatus {
  if (!stream) return listedOnline ? "online" : "offline";
  if (stream.status === "approval") return "approval";
  if (stream.status === "refused" || stream.status === "disconnected") return "refused";
  if (
    stream.status === "error" ||
    stream.streamDisconnected ||
    stream.coreUnavailable ||
    stream.projection?.localCore.state === "unreachable" ||
    stream.projection?.localCore.state === "reconnecting"
  ) {
    return "offline";
  }
  return stream.projection || listedOnline ? "online" : "offline";
}

/**
 * 本机浏览器登录了所选服务时，账号「我的电脑」里的电脑（SIGO-163）。托管 Web 与桌面不读（`service` 为
 * undefined）：托管 Web 一页一台，桌面的账号会话在主进程，经 IPC 读。与账号页共用同一份会话与列表缓存。
 */
function useBrowserAccountComputers(service: URL | undefined) {
  const sessionOptions = service && accountSessionQuery(service);
  const session = useQuery({
    queryKey: sessionOptions?.queryKey ?? ["account", "none"],
    queryFn: sessionOptions?.queryFn ?? skipToken,
    retry: false,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const signedIn = Boolean(service && session.data);
  const listOptions = signedIn && service ? accountEnvironmentsQuery(service) : undefined;
  const environments = useQuery({
    queryKey: listOptions?.queryKey ?? ["account-environments", "none"],
    queryFn: listOptions?.queryFn ?? skipToken,
    retry: false,
    refetchInterval: listOptions?.refetchInterval ?? false,
  });
  return { signedIn, listed: signedIn ? (environments.data?.environments ?? []) : [] };
}

/**
 * 侧栏的电脑列表：本机（或 Web 当前那台）在前，其余按账号「我的电脑」的顺序。
 * `current` 是主区正在显示的那台电脑的目录。
 */
export function useComputers(
  current: TerminalDirectory | undefined,
  currentError = false,
): {
  computers: Computer[];
  /** 已登录账号：显示「全部电脑」筛选。 */
  signedIn: boolean;
} {
  const workbench = useWorkbench();
  const { host, local: currentIsLocal, environmentId, localEnvironmentId } = workbench;
  const localBrowser = !host && localEnvironmentId !== undefined;
  const browser = useBrowserAccountComputers(localBrowser ? workbench.service : undefined);
  const desktopSignedIn = useDesktopAccount().data?.kind === "signed_in";
  const desktopListed = useDesktopEnvironments(desktopSignedIn).data?.environments ?? [];
  const signedIn = host ? desktopSignedIn : browser.signedIn;
  const remoteInMain = (host || localBrowser) && !currentIsLocal ? environmentId : undefined;
  const remotes = !signedIn
    ? []
    : host
      ? desktopListed.filter(({ self }) => !self)
      : browser.listed.filter(({ id }) => id !== localEnvironmentId);

  const localClient =
    localEnvironmentId !== undefined ? computerClient(workbench, localEnvironmentId) : undefined;
  const subscribeLocalSidebar = Boolean(remoteInMain && localClient);
  const localProjection = useEnvironmentProjection(
    localClient ?? workbench.client,
    host,
    subscribeLocalSidebar,
  );

  // 所有远端电脑与主区共享同一份 `/api/environment/stream` store，零周期性 `/api/terminals` 轮询。
  const remoteStreams = useEnvironmentProjections(
    remotes.map(({ id }) => ({
      client: computerClient(workbench, id),
      host,
      enabled: host || id !== remoteInMain,
    })),
  );

  // 托管 Web：一页只列主区这台电脑。
  if (!host && !localBrowser)
    return {
      signedIn: false,
      computers: current
        ? [
            {
              environmentId: current.environmentId,
              name: current.name || "This computer",
              local: true,
              current: true,
              status: currentError ? "offline" : "online",
              approvalCode: undefined,
              directory: current,
            },
          ]
        : [],
    };

  const localDirectory = remoteInMain ? localProjection.projection?.directory : current;
  const localSidebarError =
    localProjection.status === "error" ||
    localProjection.streamDisconnected ||
    localProjection.coreUnavailable ||
    localProjection.projection?.localCore.state === "unreachable" ||
    localProjection.projection?.localCore.state === "reconnecting";
  const self = desktopListed.find(({ self }) => self);
  const computers: Computer[] = [];
  if (localDirectory || !remoteInMain)
    computers.push({
      environmentId: localDirectory?.environmentId ?? localEnvironmentId ?? self?.id ?? "",
      name: localDirectory?.name || "This computer",
      local: true,
      current: !remoteInMain,
      status: (remoteInMain ? localSidebarError : currentError) ? "offline" : "online",
      approvalCode: undefined,
      directory: localDirectory,
    });
  remotes.forEach(({ id, name, online }, index) => {
    const stream = remoteStreams[index];
    const inMain = id === remoteInMain;
    const directory =
      stream?.projection?.directory ??
      (inMain && current?.environmentId === id ? current : undefined);
    computers.push({
      environmentId: id,
      name,
      local: false,
      current: inMain,
      status:
        inMain && currentError
          ? "offline"
          : inMain && !host && current
            ? "online"
            : projectionComputerStatus(stream, online),
      approvalCode: stream?.approval?.waiting.code,
      directory,
    });
  });
  return { signedIn, computers };
}

const FILTER_KEY = "sigo:computer-filter";

function readFilter() {
  try {
    const stored = localStorage.getItem(FILTER_KEY);
    return isRelayId(stored) ? stored : "all";
  } catch {
    // 存储不可用：每次打开都从「全部电脑」开始。
    return "all";
  }
}

/** 「全部电脑」筛选：`all` 或某台电脑的环境 id，按设备记住。 */
export function useComputerFilter() {
  const [filter, setFilterState] = useState(readFilter);
  function setFilter(next: string) {
    setFilterState(next);
    try {
      localStorage.setItem(FILTER_KEY, next);
    } catch {
      // 存不下时只在本次打开里生效。
    }
  }
  return { filter, setFilter };
}

/** 按筛选留下的电脑；筛的那台已不在列表里（退出账号、解除链接）时回到全部。 */
export function visibleComputers(computers: readonly Computer[], filter: string): Computer[] {
  const chosen = computers.filter(({ environmentId }) => environmentId === filter);
  return chosen.length ? chosen : [...computers];
}

/** 各台电脑的 Inbox 合成一份；「断开重连中」只看主区那台，其他电脑掉线由组头的离线点表示。 */
export function mergeInboxes(
  computers: readonly Computer[],
  states: readonly InboxState[],
): InboxState {
  const inboxes = states.flatMap(({ inbox }) => (inbox ? [inbox] : []));
  const fallbacks = inboxes.flatMap(({ fallback }) => fallback ?? []);
  const entries: InboxEntry[] = inboxes.flatMap(({ entries }) => entries);
  const current = computers.findIndex((computer) => computer.current);
  const handoff = (current >= 0 ? states[current]?.inbox : undefined)?.handoff;
  const inbox: TerminalInbox | undefined = inboxes.length
    ? {
        entries,
        fallback: entries.length === 0 && fallbacks.length ? fallbacks : null,
        ...(handoff && { handoff }),
      }
    : undefined;
  return { inbox, disconnected: current >= 0 && Boolean(states[current]?.disconnected) };
}
