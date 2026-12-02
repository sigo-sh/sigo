import { isRelayId } from "@sigo/relay/contract";
import {
  terminalDirectorySchema,
  type InboxEntry,
  type TerminalDirectory,
  type TerminalInbox,
} from "@sigo/terminals/contract";
import { skipToken, useQueries, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { accountEnvironmentsQuery, accountSessionQuery } from "../account/account-session.ts";
import { useDesktopAccount, useDesktopEnvironments } from "../desktop/use-desktop.ts";
import { computerClient, type EnvironmentClient } from "../environment/environment-api.ts";
import { useEnvironmentProjection } from "../environment/environment-projection.ts";
import { readRemoteEnvironment } from "../environment/use-environment.ts";
import type { InboxState } from "../inbox/inbox-api.ts";
import { useWorkbench } from "./workbench-context.ts";

// 侧栏按电脑汇总（路线文档「电脑与 core」、SIGO-112）：登录账号后桌面和本机浏览器列出账号下所有电脑，
// 本机直连，其他电脑经 Web 的中继客户端读目录、布局（含仓库投影）和 Inbox（桌面与本机浏览器同一套，
// SIGO-163、SIGO-167）；未登录时只有本机，不显示筛选。托管 Web 一页只打开一台电脑，就是这一台。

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

/** 另一台电脑的目录多久读一次：经中继，在线点和 Space 列表都靠它。 */
const REMOTE_DIRECTORY_POLL_MS = 10_000;
/** 主区看另一台电脑时，本机目录多久读一次。 */
const LOCAL_DIRECTORY_POLL_MS = 5_000;

/** 主区在看别的电脑时读本机目录：桌面经协议、本机浏览器经同源 `/api`，都是本机 Companion 的本机主人接口。 */
async function readLocalDirectory(client: EnvironmentClient, signal: AbortSignal) {
  return terminalDirectorySchema.parse(
    await client.api.post("/api/terminals", { json: {}, signal }).json(),
  );
}

/**
 * 经中继读账号下另一台电脑的目录（桌面与本机浏览器同一套）：与主区打开电脑同一套接入（设备钥在 IndexedDB，
 * 首次经 grant），等待批准、被拒归成组头的失败原因。
 */
async function readRelayDirectory(client: EnvironmentClient, signal: AbortSignal) {
  const state = await readRemoteEnvironment(client, "terminals", signal);
  if (state.kind === "directory") return state.directory;
  if (state.kind === "approval")
    throw new ComputerUnavailable("approval_pending", state.waiting.code);
  if (state.kind === "refused") throw new ComputerUnavailable(state.reason);
  throw new ComputerUnavailable("unavailable");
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
  // 本机浏览器（有本机环境连接、没有 Host）：账号下的其他电脑经 Web 的中继客户端读。
  const localBrowser = !host && localEnvironmentId !== undefined;
  const browser = useBrowserAccountComputers(localBrowser ? workbench.service : undefined);
  const desktopSignedIn = useDesktopAccount().data?.kind === "signed_in";
  const desktopListed = useDesktopEnvironments(desktopSignedIn).data?.environments ?? [];
  const signedIn = host ? desktopSignedIn : browser.signedIn;
  // 主区正在看的另一台电脑；主区是本机（或在托管 Web 上）时为 undefined。
  const remoteInMain = (host || localBrowser) && !currentIsLocal ? environmentId : undefined;
  const remotes = !signedIn
    ? []
    : host
      ? desktopListed.filter(({ self }) => !self)
      : browser.listed.filter(({ id }) => id !== localEnvironmentId);
  const localClient =
    localEnvironmentId !== undefined ? computerClient(workbench, localEnvironmentId) : undefined;
  const desktopLocalStream = Boolean(host && remoteInMain && localClient);
  const localProjection = useEnvironmentProjection(
    localClient ?? workbench.client,
    host,
    desktopLocalStream,
  );
  const local = useQuery({
    queryKey: ["computer-directory", "local"],
    queryFn: ({ signal }) => {
      if (localEnvironmentId === undefined) throw new Error("No local environment.");
      return readLocalDirectory(computerClient(workbench, localEnvironmentId), signal);
    },
    enabled: Boolean(remoteInMain) && !desktopLocalStream,
    retry: false,
    refetchInterval: LOCAL_DIRECTORY_POLL_MS,
  });
  const directories = useQueries({
    queries: remotes.map(({ id }) => ({
      queryKey: ["computer-directory", id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        readRelayDirectory(computerClient(workbench, id), signal),
      // 本机浏览器主区那台由工作台自己读，侧栏不再并行接入一次；桌面侧栏照读，组头据此显示失联。
      enabled: host || id !== remoteInMain,
      retry: false,
      // 被拒（撤销、拒绝批准、账号里没有）后不再自己轮询：等用户在组头点「重试」再接入一次。
      refetchInterval: ({ state }: { state: { error: unknown } }) =>
        state.error instanceof ComputerUnavailable && REFUSALS.has(state.error.reason)
          ? false
          : REMOTE_DIRECTORY_POLL_MS,
    })),
  });
  // 托管 Web：一页只列主区这台电脑。
  if (!host && !localBrowser)
    return {
      signedIn: false,
      computers: current
        ? [
            {
              environmentId: current.environmentId,
              name: current.name || "这台电脑",
              local: true,
              current: true,
              status: currentError ? "offline" : "online",
              approvalCode: undefined,
              directory: current,
            },
          ]
        : [],
    };
  const localDirectory = remoteInMain
    ? desktopLocalStream
      ? localProjection.projection?.directory
      : local.data
    : current;
  const localSidebarError = desktopLocalStream
    ? localProjection.status === "error" ||
      localProjection.projection?.localCore.state === "unreachable" ||
      localProjection.projection?.localCore.state === "reconnecting"
    : local.isError;
  const self = desktopListed.find(({ self }) => self);
  const computers: Computer[] = [];
  if (localDirectory || !remoteInMain)
    computers.push({
      environmentId: localDirectory?.environmentId ?? localEnvironmentId ?? self?.id ?? "",
      name: localDirectory?.name || "这台电脑",
      local: true,
      current: !remoteInMain,
      status: (remoteInMain ? localSidebarError : currentError) ? "offline" : "online",
      approvalCode: undefined,
      directory: localDirectory,
    });
  remotes.forEach(({ id, name, online }, index) => {
    const query = directories[index];
    const inMain = id === remoteInMain;
    const directory =
      query?.data ?? (inMain && current?.environmentId === id ? current : undefined);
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
            : computerStatus(query?.error, online, Boolean(query?.data)),
      approvalCode: query?.error instanceof ComputerUnavailable ? query.error.code : undefined,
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
        // 降级说明（没有 agent 上报）只在所有电脑都没有 Inbox 条目时显示。
        fallback: entries.length === 0 && fallbacks.length ? fallbacks : null,
        ...(handoff && { handoff }),
      }
    : undefined;
  return { inbox, disconnected: current >= 0 && Boolean(states[current]?.disconnected) };
}
