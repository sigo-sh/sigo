import { createHash } from "node:crypto";
import { createServer } from "node:http";

import {
  environmentKeyFingerprint,
  type AccessPolicy,
  type PendingApproval,
  type TicketStatus,
  type TrustedDevice,
} from "@sigo/access/contract";
import { Access } from "@sigo/access/server";
import type { CompanionHolder, CompanionHostKind } from "@sigo/environment/contract";
import {
  checkAccountLink,
  coreSocketSource,
  CoreSessions,
  loadAccountLink,
  loadEnvironmentId,
  loadRelayIdentity,
  reportCores,
  RepositoryProjector,
  resolveCoreSource,
  runRelayConnector,
  type CoreReport,
  type CoreSource,
} from "@sigo/environment/server";
import { InboxMarks, Notifications, PUSH_REGISTRATION_CASCADE } from "@sigo/notifications/server";
import { readRelayOrigin } from "@sigo/relay/contract";
import type { ControlHolder } from "@sigo/terminals/contract";
import {
  AgentProjection,
  HandoffTracker,
  listTerminals,
  readTerminalTail,
  TerminalControl,
  type TerminalTarget,
} from "@sigo/terminals/server";

import { approvalRequestNotice, newDeviceNotice } from "./devices-command.ts";
import { handleApi } from "./http.ts";
import { acquireInstanceLock, type InstanceLock } from "./instance-lock.ts";
import { TerminalReruns } from "./terminal-rerun.ts";

export interface CompanionOptions {
  /** 宿主类型，记入单实例锁供 `sigo status` 和后到的一方显示；Companion 不按它改变行为。 */
  host: CompanionHostKind;
  stateDirectory: string;
  /**
   * 固定的 core socket 列表（命令行 `SIGO_CORE_SOCKETS` 多 core 时）。不设时每次连接前按
   * 「HC_SOCKET → 状态目录里保存的选择 → 本机扫描」重新取，与桌面工作台同一个来源。
   */
  coreSockets?: readonly string[];
  /** 本机回环监听端口（只供中继隧道转入 API）；0 由系统分配。 */
  port: number;
  /** 显式中继地址；不设时用 `sigo login` 或桌面登录挂上的服务。 */
  relayOrigin?: URL;
  /**
   * 直连 Expo Push 的配置（本地夹具或自带 Expo access token）。设了任一项就只直连 Expo；
   * 都不设时，挂着账号就经服务的推送网关发，服务没有网关或没挂账号时直连 https://exp.host。
   */
  pushOrigin?: string;
  pushAccessToken?: string;
  /** 「稍后提醒」的时长，默认 1 小时；验收时缩短以观察到点补推。 */
  inboxSnoozeMs?: number;
  /** 有新设备接入、扫码兑换或新的批准请求时调用（桌面据此刷新「账号与设备」页）。 */
  onDevicesChange?(): void;
  /** 某台设备经本 Companion 接管或放下终端时调用（桌面据此让工作台显示设备在操作）。 */
  onDeviceControl?(target: TerminalTarget, holder: ControlHolder | null): void;
  /** 经本 Companion 查看某个终端的设备变了时调用（桌面据此在标签栏显示「iPhone 正在查看」）。 */
  onDeviceViewers?(target: TerminalTarget, viewers: ControlHolder[]): void;
}

/** 环境本机看到的设备视图：本机持有状态目录即所有者，不需要设备证明。 */
export interface LocalDevices {
  policy: AccessPolicy;
  approvals: PendingApproval[];
  /** online 来自本守护进程里打开着的连接。 */
  devices: TrustedDevice[];
}

/**
 * 环境所有者在本机对设备的操作（桌面「账号与设备」页经主进程调用）。
 * 在守护进程里执行，撤销能立即中止本进程里该设备打开着的连接；返回 false 表示设备或请求已不存在/已过期。
 */
export interface DeviceOwner {
  list(): LocalDevices;
  confirm(deviceId: string): boolean;
  revoke(deviceId: string): boolean;
  approve(deviceId: string): boolean;
  deny(deviceId: string): boolean;
  setPolicy(policy: AccessPolicy): void;
}

/** 本机签出的 AddDeviceTicket，连同放进二维码的环境身份。 */
export interface IssuedTicket {
  ticket: string;
  expiresAt: number;
  environmentId: string;
  /** 环境公钥指纹（`environmentKeyFingerprint`）。 */
  fingerprint: string;
}

/** 「添加手机」：环境本机签发、查看、作废 AddDeviceTicket。 */
export interface TicketIssuer {
  issue(): Promise<IssuedTicket>;
  status(ticket: string): TicketStatus;
  cancel(ticket: string): void;
}

export interface Companion {
  /** 实际监听端口。 */
  port: number;
  /**
   * 账号链接变化后（例如桌面登录完成）重新确定中继地址：断开当前中继连接，按新的链接重连；
   * 仍没有中继地址时只在本机提供服务。
   */
  refreshRelay(): void;
  /**
   * 换了 core 选择：中止连向旧 core 的流（观察与接管随之释放），之后每次连接按来源重新取 core。
   * 中继连接不断。
   */
  switchCore(): void;
  /** 此刻用哪个来源的 core、能不能连上；保存的 core 不在时报告 unreachable，不回退到扫描。 */
  core(signal?: AbortSignal): Promise<CoreReport>;
  /**
   * 同机桌面工作台直连 core 接管或放下某个终端（由宿主通道转来）：经本 Companion 查看的设备
   * 看到「这台电脑」在操作，原先经本 Companion 持有的操作权被收回。
   */
  setComputerControl(target: TerminalTarget, held: boolean): void;
  /**
   * 同机桌面工作台正在查看某个终端（由宿主通道转来，空数组是不看了）：经本 Companion 查看的设备
   * 在在场投影里看到「这台电脑」。
   */
  setComputerViewers(target: TerminalTarget, viewers: ControlHolder[]): void;
  /**
   * 同机桌面最后聚焦的终端（`null` 为没有）与聚焦起点（由宿主通道转来）。用于接力：
   * 只有桌面托管的 Companion 会收到，命令行宿主没有接力。
   */
  setDesktopFocus(target: TerminalTarget | null, since: number): void;
  /**
   * 同机桌面报告电脑锁屏 / 空闲（away）或用户回来，与发生时间。用于接力，也用于「只在离开电脑时提醒」：
   * 没有桌面报告过（命令行宿主）时按离开处理。
   */
  setDesktopPresence(away: boolean, at: number): void;
  /** 本机所有者的设备管理。 */
  devices: DeviceOwner;
  tickets: TicketIssuer;
  /** 停止监听和中继连接，中止等待 core 的请求；已开始的 API 收尾后关闭本地存储。 */
  stop(): Promise<void>;
}

/**
 * 启动结果。同一个状态目录同一时刻只能运行一个 Companion：已有活着的持有者时不启动，
 * 返回 `already_running` 和持有者；持有者进程已不在时接管它留下的锁。
 */
export type CompanionStart =
  | { kind: "started"; companion: Companion }
  | { kind: "already_running"; holder: CompanionHolder };

/** 环境私钥签名（ECDSA P-256、SHA-256；WebCrypto 输出即 P1363），base64url。 */
async function signEnvironmentMessage(
  signingKey: Awaited<ReturnType<typeof loadRelayIdentity>>["signingKey"],
  message: string,
): Promise<string> {
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    signingKey,
    new TextEncoder().encode(message),
  );
  return Buffer.from(signature).toString("base64url");
}

/** 「账号已解除」提示：云端不再为任何设备签凭据，环境上已信任的设备由用户自己决定去留。 */
export function unlinkedNotice(service: string, trustedDevices: number): string {
  return [
    `账号已解除：这台电脑已不在 ${service} 的账号里，账号不会再为任何设备签发访问凭据。`,
    `已信任的 ${trustedDevices} 台设备仍能访问这台电脑；不再需要时在设备列表里撤销，或运行 sigo login 挂到新账号。`,
  ].join("\n");
}

/**
 * 启动 Companion 守护进程：本机 HTTP 服务、推送轮询，以及按账号链接出站连接中继。
 * 先对状态目录取单实例锁，`stop()` 关闭本地存储后释放；启动中途失败也释放。
 */
export async function startCompanion(options: CompanionOptions): Promise<CompanionStart> {
  // 同时确保状态目录存在且私有。
  const environmentId = loadEnvironmentId(options.stateDirectory);
  const lock = await acquireInstanceLock(options.stateDirectory, options.host);
  if (lock.kind === "held") return { kind: "already_running", holder: lock.holder };
  try {
    return { kind: "started", companion: await runCompanion(options, environmentId, lock.lock) };
  } catch (error: unknown) {
    lock.lock.release();
    throw error;
  }
}

async function runCompanion(
  options: CompanionOptions,
  environmentId: string,
  lock: InstanceLock,
): Promise<Companion> {
  const { stateDirectory } = options;
  const fixedSockets = options.coreSockets && [...options.coreSockets];
  const coreSource = (): Promise<CoreSource> =>
    fixedSockets
      ? Promise.resolve({ kind: "explicit", sockets: fixedSockets })
      : resolveCoreSource(stateDirectory);
  const coreSessions = new CoreSessions(fixedSockets ?? coreSocketSource(stateDirectory));
  const identity = await loadRelayIdentity(stateDirectory);
  // BootstrapGrant 只认环境此刻所链接的服务和账号；账号解除后不再接受任何 grant（桌面退出登录只清登录会话，不解除链接）。
  const access = new Access(
    stateDirectory,
    {
      environmentId,
      environmentKey: identity.publicKey,
      linkedAccount() {
        const link = loadAccountLink(stateDirectory);
        return link && !link.unlinkedAt
          ? { service: link.service, accountId: link.accountId }
          : undefined;
      },
      onNewDevice(device) {
        console.log(newDeviceNotice(device));
        options.onDevicesChange?.();
      },
      onTicketRedeemed() {
        options.onDevicesChange?.();
      },
      onApprovalRequest(request) {
        console.log(approvalRequestNotice(request));
        options.onDevicesChange?.();
      },
      // 推送登记已随撤销删除；让推送循环立刻去网关删掉这台设备的 token。
      onDeviceRevoked: () => notifications.sync(),
    },
    [PUSH_REGISTRATION_CASCADE],
  );
  const directExpo = options.pushOrigin !== undefined || options.pushAccessToken !== undefined;
  const notifications = new Notifications(stateDirectory, {
    expoOrigin: options.pushOrigin,
    expoAccessToken: options.pushAccessToken,
    gateway: directExpo
      ? undefined
      : {
          environmentId,
          service() {
            const link = loadAccountLink(stateDirectory);
            return link && !link.unlinkedAt ? new URL(link.service) : undefined;
          },
          sign: (message) => signEnvironmentMessage(identity.signingKey, message),
        },
  });
  const agents = new AgentProjection(coreSessions, environmentId);
  // 仓库投影（ADR-0009）：与桌面主进程同一组件，用只读 git 按终端 cwd 算各 Space 的分支、worktree 和落后数，
  // 随布局读取经中继发给受信设备（布局读取要受信设备的持钥证明）。cwd 取自同一份 Agent 投影。
  const repositoryProjector = new RepositoryProjector();
  const repositories = {
    projector: repositoryProjector,
    cwds: (coreId: string) => agents.cwds(coreId),
  };
  // 接力：离开时查一次终端名（Agent 用 Inbox 里的标题，与手机 Inbox 行一致），终端已不在就不产生。
  const handoff = new HandoffTracker(environmentId, async (target, signal) => {
    const entry = agents
      .current()
      ?.inbox.entries.find(
        ({ reference }) =>
          reference.coreId === target.coreId && reference.address === target.address,
      );
    if (entry) return entry.title;
    const directory = await listTerminals(coreSessions, environmentId);
    signal.throwIfAborted();
    const terminal = directory.cores
      .find(({ coreId }) => coreId === target.coreId)
      ?.terminals.find(({ address, state }) => address === target.address && state === "live");
    return terminal && (terminal.name || terminal.title || terminal.address);
  });
  // 有设备经本 Companion 打开了接力指向的终端（点了接力卡片或从别处打开）：接力消失。
  const terminalControl = new TerminalControl(coreSessions, environmentId, {
    onObserve: (target) => handoff.opened(target),
    ...(options.onDeviceControl && {
      onDeviceControl: (target: TerminalTarget, holder: ControlHolder | null) =>
        options.onDeviceControl?.(target, holder),
    }),
    ...(options.onDeviceViewers && {
      onViewersChange: (target: TerminalTarget, viewers: ControlHolder[]) =>
        options.onDeviceViewers?.(target, viewers),
    }),
  });
  const reruns = new TerminalReruns(coreSessions, environmentId);
  /** 桌面最近一次报告的离开状态；undefined 是没有桌面报告过（命令行宿主），按离开处理。 */
  let desktopAway: boolean | undefined;
  const marks = new InboxMarks(stateDirectory, environmentId, {
    ...(options.inboxSnoozeMs !== undefined && { snoozeMs: options.inboxSnoozeMs }),
  });
  // Inbox 列表、Inbox 流和推送都读套上标记的投影。
  const inbox = marks.marked(agents);
  // Inbox 列表与 Inbox 流另带接力条目；推送不看接力。
  const inboxWithHandoff = handoff.attach(inbox);
  // 接管记录随终端结束删除：只留仍在 Inbox 里的终端（快速回复和过期页只用得到这些）。
  agents.subscribe(() => {
    const projected = agents.current();
    if (projected)
      terminalControl.retainRecords(projected.inbox.entries.map(({ reference }) => reference));
  });
  const pendingApi = new Set<Promise<void>>();
  const shutdown = new AbortController();
  // 打开着 core 流的请求；换 core 或停止时一起中止。
  const coreStreams = new Set<AbortController>();
  function watchCore(controller: AbortController) {
    if (shutdown.signal.aborted) controller.abort();
    else coreStreams.add(controller);
    return () => {
      coreStreams.delete(controller);
    };
  }
  function abortCoreStreams() {
    for (const controller of coreStreams) controller.abort();
    coreStreams.clear();
  }
  let origin = new URL(`http://127.0.0.1:${options.port}`);
  const server = createServer(
    { requestTimeout: 10_000, headersTimeout: 5_000 },
    (request, response) => {
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Referrer-Policy", "no-referrer");
      response.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
      if (request.headers.host !== origin.host) {
        response.writeHead(421).end();
        return;
      }
      if (request.url?.startsWith("/api/")) {
        const handled = handleApi(request, response, {
          access,
          notifications,
          inbox: inboxWithHandoff,
          marks,
          coreSessions,
          terminalControl,
          reruns,
          environmentId,
          repositories,
          origin,
          watchCore,
        }).catch((error: unknown) => {
          console.error(error);
          if (!response.headersSent) response.writeHead(500);
          response.end();
        });
        pendingApi.add(handled);
        void handled.then(() => pendingApi.delete(handled));
        return;
      }
      // 不再提供本机 Web 页面：浏览器和手机都经账号与中继打开这台电脑。
      response.writeHead(404).end();
    },
  );
  const projecting = agents.run(shutdown.signal);
  const marking = marks.run(agents, shutdown.signal);
  const notifying = notifications.run(
    inbox,
    () => access.trustedDeviceIds(),
    {
      viewing: (reference) => terminalControl.isObserved(reference),
      away: () => desktopAway !== false,
      tail: (reference, lines, signal) =>
        readTerminalTail(coreSessions, environmentId, reference, lines, signal),
    },
    shutdown.signal,
  );
  const closed = new Promise<void>((resolve) => {
    server.once("close", () => {
      // 套接字关闭后，已开始的 API 仍可能需要检查访问会话。
      void Promise.allSettled([...pendingApi, notifying, marking, projecting]).then(() => {
        notifications.close();
        marks.close();
        handoff.close();
        repositoryProjector.close();
        access.close();
        lock.release();
        resolve();
      });
    });
  });

  const port = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", () => {
      server.off("error", reject);
      const address = server.address();
      if (!address || typeof address === "string") reject(new Error("Missing TCP listener."));
      else resolve(address.port);
    });
  });
  origin = new URL(`http://127.0.0.1:${port}`);
  console.log(`Listening at ${origin.origin}`);

  /** 中继地址：显式配置优先，否则用账号链接的服务（中继与账号服务同一个 Worker）。 */
  function relayOrigin() {
    if (options.relayOrigin) return options.relayOrigin;
    const link = loadAccountLink(stateDirectory);
    return link && readRelayOrigin(link.service);
  }
  let relay: AbortController | undefined;
  function refreshRelay() {
    relay?.abort();
    relay = undefined;
    if (shutdown.signal.aborted) return;
    const target = relayOrigin();
    if (!target) return;
    const current = new AbortController();
    relay = current;
    const signal = AbortSignal.any([shutdown.signal, current.signal]);
    void runRelayConnector(
      { relay: target, environmentId, identity, local: { port, origin } },
      signal,
    ).catch((error: unknown) => {
      if (!signal.aborted) console.error(error);
    });
  }

  /** 启动时确认账号链接；已解除时在本机提示一次。 */
  void checkAccountLink(stateDirectory, { signal: shutdown.signal })
    .then((state) => {
      if (state.kind === "unlinked")
        console.log(unlinkedNotice(state.link.service, access.trustedDeviceIds().length));
    })
    .catch((error: unknown) => {
      if (!shutdown.signal.aborted) console.error(error);
    });
  refreshRelay();

  const devices: DeviceOwner = {
    list: () => ({
      policy: access.policy(),
      approvals: access.pendingApprovals(),
      devices: access.listDevices(),
    }),
    confirm: (deviceId) => access.confirmLocalDevice(deviceId),
    revoke(deviceId) {
      return access.revokeLocalDevice(deviceId);
    },
    approve: (deviceId) => access.approveLocal(deviceId),
    deny: (deviceId) => access.denyLocal(deviceId),
    setPolicy: (policy) => access.setLocalPolicy(policy),
  };

  const tickets: TicketIssuer = {
    async issue() {
      const fingerprint = await environmentKeyFingerprint(identity.publicKey, (bytes) =>
        createHash("sha256").update(bytes).digest(),
      );
      return { ...access.issueTicket(), environmentId, fingerprint };
    },
    status: (ticket) => access.ticketStatus(ticket),
    cancel: (ticket) => access.cancelTicket(ticket),
  };

  return {
    port,
    refreshRelay,
    setComputerControl: (target, held) => terminalControl.setComputerControl(target, held),
    setComputerViewers: (target, viewers) => terminalControl.setRemoteViewers(target, viewers),
    setDesktopFocus: (target, since) => handoff.focus(target, since),
    setDesktopPresence(away, at) {
      desktopAway = away;
      handoff.presence(away, at);
    },
    switchCore() {
      abortCoreStreams();
      agents.refresh();
    },
    core: async (signal) => reportCores(await coreSource(), signal),
    devices,
    tickets,
    stop() {
      if (!shutdown.signal.aborted) {
        shutdown.abort();
        // 不等 core 回复：进行中的观察、文档读写立即中止，存储和锁随后按时释放。
        abortCoreStreams();
        server.close();
        server.closeAllConnections();
      }
      return closed;
    },
  };
}
