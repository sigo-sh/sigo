import { isRelayId } from "@sigo/relay/contract";
import {
  terminalDirectorySchema,
  type InboxEntry,
  type TerminalDirectory,
  type TerminalInbox,
} from "@sigo/terminals/contract";
import { useQueries, useQuery } from "@tanstack/react-query";
import { HTTPError } from "ky";
import { useState } from "react";
import { z } from "zod";

import { desktopWorkbench } from "./desktop-workbench.ts";
import { computerApi } from "./environment-api.ts";
import type { InboxState } from "./inbox-api.ts";
import { desktopComputer, desktopComputerHref, environmentHref } from "./relay-route.ts";
import { useDesktopAccount, useDesktopEnvironments } from "./use-desktop.ts";
import { navigate } from "./workbench-route.ts";

// 侧栏按电脑汇总（路线文档「电脑与 core」、SIGO-112）：登录账号后桌面列出账号下所有电脑，
// 本机直连，其他电脑经主进程和中继读目录、布局（含仓库投影）和 Inbox；未登录时只有本机，不显示筛选。
// Web 一页只打开一台电脑，就是这一台。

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

const remoteFailureSchema = z.object({ error: z.string(), code: z.string().optional() });

/** 读不到另一台电脑的目录：主进程回的稳定错误码，等待批准时另带核对码。 */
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

async function readComputerDirectory(environmentId: string, signal: AbortSignal) {
  try {
    const reply = await computerApi(environmentId)
      .post("/api/terminals", { json: {}, signal })
      .json();
    return terminalDirectorySchema.parse(reply);
  } catch (error) {
    if (!(error instanceof HTTPError)) throw error;
    const body = remoteFailureSchema.safeParse(await error.response.json().catch(() => undefined));
    throw new ComputerUnavailable(
      body.success ? body.data.error : `http_${error.response.status}`,
      body.success ? body.data.code : undefined,
    );
  }
}

/** 主进程回的失败原因归到组头状态。 */
export function computerStatus(
  error: unknown,
  listedOnline: boolean,
  loaded: boolean,
): ComputerStatus {
  if (error instanceof ComputerUnavailable) {
    if (error.reason === "approval_pending") return "approval";
    if (
      ["not_in_account", "grant_rejected", "device_revoked", "approval_denied"].includes(
        error.reason,
      )
    )
      return "refused";
    return "offline";
  }
  if (error) return "offline";
  return loaded || listedOnline ? "online" : "offline";
}

/** 另一台电脑的目录多久读一次：经中继，在线点和 Space 列表都靠它。 */
const REMOTE_DIRECTORY_POLL_MS = 10_000;
/** 主区看另一台电脑时，本机目录多久读一次。 */
const LOCAL_DIRECTORY_POLL_MS = 5_000;

async function discoverLocal() {
  return terminalDirectorySchema.parse(await desktopWorkbench?.discover());
}

/**
 * 侧栏的电脑列表：本机（或 Web 当前那台）在前，其余按账号「我的电脑」的顺序。
 * `current` 是主区正在显示的那台电脑的目录。
 */
export function useComputers(current: TerminalDirectory | undefined): {
  computers: Computer[];
  /** 已登录账号：显示「全部电脑」筛选。 */
  signedIn: boolean;
} {
  const signedIn = useDesktopAccount().data?.kind === "signed_in";
  const listed = useDesktopEnvironments(signedIn).data?.environments ?? [];
  const remotes = signedIn ? listed.filter(({ self }) => !self) : [];
  const local = useQuery({
    queryKey: ["computer-directory", "local"],
    queryFn: discoverLocal,
    enabled: Boolean(desktopWorkbench && desktopComputer),
    retry: false,
    refetchInterval: LOCAL_DIRECTORY_POLL_MS,
  });
  const directories = useQueries({
    queries: remotes.map(({ id }) => ({
      queryKey: ["computer-directory", id],
      queryFn: ({ signal }: { signal: AbortSignal }) => readComputerDirectory(id, signal),
      retry: false,
      refetchInterval: REMOTE_DIRECTORY_POLL_MS,
    })),
  });
  if (!desktopWorkbench)
    return {
      signedIn: false,
      computers: current
        ? [
            {
              environmentId: current.environmentId,
              name: current.name || "这台电脑",
              local: true,
              current: true,
              status: "online",
              approvalCode: undefined,
              directory: current,
            },
          ]
        : [],
    };
  const localDirectory = desktopComputer ? local.data : current;
  const self = listed.find(({ self }) => self);
  const computers: Computer[] = [];
  if (localDirectory || !desktopComputer)
    computers.push({
      environmentId: localDirectory?.environmentId ?? self?.id ?? "local",
      name: localDirectory?.name || "这台电脑",
      local: true,
      current: !desktopComputer,
      status: "online",
      approvalCode: undefined,
      directory: localDirectory,
    });
  remotes.forEach(({ id, name, online }, index) => {
    const query = directories[index];
    const directory =
      query?.data ??
      (id === desktopComputer && current?.environmentId === id ? current : undefined);
    computers.push({
      environmentId: id,
      name,
      local: false,
      current: id === desktopComputer,
      status: computerStatus(query?.error, online, Boolean(query?.data)),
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

/** 侧栏、Inbox 和 ⌘K 里打开某台电脑上的页面。 */
export interface ComputerLinks {
  href(environmentId: string, path: string): string;
  open(environmentId: string, path: string): void;
}

/**
 * 桌面上本机的页面不带参数，其他电脑带 `computer`；换到另一台电脑时整页重新载入（主区的接口跟着换），
 * 同一台电脑内只改地址栏。Web 只有一台电脑。
 */
export function computerLinks(computers: readonly Computer[]): ComputerLinks {
  function target(environmentId: string) {
    return computers.find((computer) => computer.environmentId === environmentId);
  }
  function href(environmentId: string, path: string) {
    if (!desktopWorkbench) return environmentHref(path);
    const computer = target(environmentId);
    return desktopComputerHref(computer && !computer.local ? environmentId : undefined, path);
  }
  return {
    href,
    open(environmentId, path) {
      const computer = target(environmentId);
      if (!desktopWorkbench || !computer || computer.current) navigate(href(environmentId, path));
      else window.location.assign(href(environmentId, path));
    },
  };
}
