import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname } from "node:path";
import type { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";

import { environmentKeyFingerprint, type IssuedTicket } from "@sigo/access/contract";
import { Access, localWorkbenchUrl, LocalOwnerAuth } from "@sigo/access/server";
import type { CompanionHolder, CompanionHostKind } from "@sigo/environment/contract";
import {
  checkAccountLink,
  CoreChoice,
  CoreLog,
  coreSocketSource,
  CoreSessions,
  environmentName,
  loadAccountLink,
  loadEnvironmentId,
  loadRelayIdentity,
  RemoteRepositoryProjector,
  reportCores,
  RepositoryProjector,
  resolveCoreSource,
  runRelayConnector,
  type CoreReport,
  type CoreSource,
} from "@sigo/environment/server";
import { InboxMarks, Notifications, PUSH_REGISTRATION_CASCADE } from "@sigo/notifications/server";
import { readRelayOrigin, RELAY_IMAGE_STREAM_PATH } from "@sigo/relay/contract";
import {
  loadTerminalHost,
  sealHostAttachment,
  type LoadedTerminalHost,
} from "@sigo/terminal-host/node";
import {
  AgentProjection,
  HandoffTracker,
  listTerminals,
  readTerminalTail,
  TerminalControl,
  type TerminalTarget,
} from "@sigo/terminals/server";

import { AccountLinker } from "./account-link.ts";
import { ownerAccess } from "./api-context.ts";
import { approvalRequestNotice, newDeviceNotice } from "./devices-command.ts";
import { handleApi, handleLocalSession, type ApiCaller, type LocalRuntime } from "./http.ts";
import { acquireInstanceLock, type InstanceLock } from "./instance-lock.ts";
import { LayoutWatchHub } from "./layout-watch.ts";
import {
  API_HEADERS,
  isTunnelRequest,
  loopbackRefusal,
  pageHeaders,
  readPageOrigins,
  TUNNEL_HEADER,
} from "./loopback.ts";
import { Onboarding } from "./onboarding.ts";
import {
  TerminalDataChannels,
  type OpenChannel,
  type RecordTransport,
} from "./terminal-data-channel.ts";
import { TerminalImagePastes } from "./terminal-image-paste.ts";
import { RELAY_IMAGE_REQUEST_TIMEOUT_MS } from "./terminal-image-routes.ts";
import { TerminalObservationChannels } from "./terminal-observation-channel.ts";
import { handleRecordsUpgrade } from "./terminal-records-socket.ts";
import { TerminalReruns } from "./terminal-rerun.ts";
import { TerminalScreenChannels } from "./terminal-screen-channel.ts";
import { markLocalEnvironment, WebAssets } from "./web-assets.ts";
import type { WorkbenchTarget } from "./workbench.ts";

export interface CompanionOptions {
  /** 宿主类型，记入单实例锁供 `sigo status` 和后到的一方显示；Companion 不按它改变行为。 */
  host: CompanionHostKind;
  stateDirectory: string;
  /**
   * 固定的 core socket 列表（命令行 `SIGO_CORE_SOCKETS` 多 core 时）。不设时每次连接前按
   * 「HC_SOCKET → 状态目录里保存的选择 → 本机扫描」重新取，与桌面工作台同一个来源。
   */
  coreSockets?: readonly string[];
  /** 本机回环监听端口（本机工作台页面、API 与中继隧道转入）；0 由系统分配。只绑 127.0.0.1。 */
  port: number;
  /** Web 构建产物目录；不设时用 `@sigo/web/assets` 所在目录。 */
  webAssets?: string;
  /**
   * 额外放行的本机页面来源（必须是 `http://127.0.0.1:<端口>` 或 `http://localhost:<端口>`）：
   * 开发服务器把 `/api` 代理过来时，请求的 Origin 是开发服务器的地址（SIGO-161）。
   */
  pageOrigins?: readonly string[];
  /**
   * 沿用的本机凭据 secret（43 个 base64url 字符）。不设时每次启动新生成；开发入口（SIGO-161）在 Companion
   * 自动重启间传同一份，已打开的页面的本机主人 cookie 继续有效。
   */
  localSecret?: string;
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
}

export interface Companion {
  /** 实际监听端口。 */
  port: number;
  /** 本机工作台地址，带现签的一次性 token（`sigo start` 打印、`sigo open` 同款）。 */
  localWorkbenchUrl(): URL;
  /** 此刻用哪个来源的 core、能不能连上；保存的 core 不在时报告 unreachable，不回退到扫描。 */
  core(signal?: AbortSignal): Promise<CoreReport>;
  /** 这台电脑的环境 id。 */
  environmentId: string;
  /**
   * 以本机主人身份在一个进程内传输上打开终端数据通道（SIGO-289：桌面托管时经 MessagePort 直达客户端的数据通道 worker）。
   * `cookie` 是本机主人会话的 cookie（`名=值`，与这个窗口经 loopback 转发 HTTP 时用的同一个，接管范围一致）；
   * 不是有效的本机主人会话或正在停止时返回 undefined，调用方关掉传输。
   */
  openLocalRecords(cookie: string, transport: RecordTransport): OpenChannel | undefined;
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

/** 本机监听入口的拒绝回复（JSON 错误码）。 */
function refuse(response: ServerResponse, status: number, error: string) {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(JSON.stringify({ error }));
}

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

function listenLoopback(listener: Server, requestedPort: number) {
  return new Promise<number>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(requestedPort, "127.0.0.1", () => {
      listener.off("error", reject);
      const address = listener.address();
      if (!address || typeof address === "string") reject(new Error("Missing TCP listener."));
      else resolve(address.port);
    });
  });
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
      },
      onApprovalRequest(request) {
        console.log(approvalRequestNotice(request));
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
  const layoutWatches = new LayoutWatchHub();
  const agents = new AgentProjection(coreSessions, environmentId, (core, signal) =>
    layoutWatches.placements(core, signal),
  );
  // 仓库投影（ADR-0009）：与桌面主进程同一组件，用只读 git 按终端 cwd 算各 Space 的分支、worktree 和落后数，
  // 随布局读取经中继发给受信设备（布局读取要受信设备的持钥证明）。cwd 取自同一份 Agent 投影。
  const repositoryProjector = new RepositoryProjector();
  /** 每台机器只保留当前身份下的一个投影器：key 变了就地替换，旧缓存随之丢掉（review M5）。 */
  const remoteProjectors = new Map<string, { key: string; projector: RemoteRepositoryProjector }>();
  const repositories = {
    cwds: (coreId: string) => agents.cwds(coreId),
    // 本机 core 用本机 git；`hc machine` 目标经 core 在目标机上跑只读 git（SIGO-200）。
    projectorFor: (target: WorkbenchTarget) => {
      if (!target.machine) return repositoryProjector;
      // 键带本机 core、远端 id 和本机对它的称呼：core 重启换 id 或 `hc machine rename` 后
      // 旧投影器的 exec 闭包会一直打到旧名字/旧 core，必须换一个新的（SIGO-200 review L2）。
      const key = `${target.machine.sourceCoreId}:${target.machine.id}:${target.machine.name}`;
      const existing = remoteProjectors.get(target.machine.id);
      if (existing?.key === key) return existing.projector;
      const projector = new RemoteRepositoryProjector(target.machine);
      remoteProjectors.set(target.machine.id, { key, projector });
      return projector;
    },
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
  // 一台电脑只有这一个 TerminalControl（ADR-0014）：桌面窗口、本机浏览器与设备的接管、查看都在这里裁决。
  // 有设备打开了接力指向的终端（点了接力卡片或从别处打开）：接力消失；本机主人自己打开不算。
  const terminalControl = new TerminalControl(coreSessions, environmentId, {
    onObserve: (target, viewer) => {
      if (viewer.kind === "device") handoff.opened(target);
    },
  });
  const reruns = new TerminalReruns(coreSessions, environmentId);
  // 终端数据通道（SIGO-284，ADR-0028）：本机监听上的二进制 WebSocket，一条通道挂多个终端。
  const dataChannels = new TerminalDataChannels({
    coreSessions,
    environmentId,
    terminalControl,
    shuttingDown: () => shutdown.signal.aborted,
  });
  const observationChannels = new TerminalObservationChannels();
  // 远程 Host 通道（SIGO-189）：第一次有设备或本机浏览器要屏幕差分时加载内嵌的终端 Host（与桌面同一个原生模块），
  // 之后复用；加载不了时通道回 503，远端窗格报「终端 Host 不可用」（SIGO-187 起没有带输出的终端流可退）。
  let terminalHost: LoadedTerminalHost | undefined;
  function screenHost() {
    if (!terminalHost) {
      terminalHost = loadTerminalHost();
      if (terminalHost.kind === "loaded")
        console.log(`终端 Host ${terminalHost.info.version} 已加载（${terminalHost.source}）`);
      else console.warn(`终端 Host 不可用：${terminalHost.reason}`);
    }
    return terminalHost;
  }
  const screens = new TerminalScreenChannels({
    terminalControl,
    host: screenHost,
    sealAttachment: (route, scope) =>
      sealHostAttachment(route, localOwner.credential.secret, scope),
    sockets: () => coreSessions.sockets(),
    mayWrite: (scope, terminal) => terminalControl.holdsInput(scope, terminal),
  });
  /** 本机主人（桌面）最近一次报告的离开状态；undefined 是没人报告过（命令行宿主），按离开处理。 */
  let desktopAway: boolean | undefined;
  /** 接力上报（本机主人经 API）：桌面最后聚焦的终端与电脑离开状态。 */
  const handoffReports = {
    focus: (target: TerminalTarget | null, since: number) => handoff.focus(target, since),
    presence(away: boolean, at: number) {
      desktopAway = away;
      handoff.presence(away, at);
    },
  };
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
  /** 换了 core 选择：中止连向旧 core 的流，Agent 投影按新来源重连。 */
  function switchCore() {
    abortCoreStreams();
    agents.refresh();
  }
  // 本机环境的运行状态（SIGO-165）：经本机主人 API 给桌面窗口与本机浏览器。
  const coreLog = new CoreLog();
  const localRuntime: LocalRuntime = {
    core: new CoreChoice({
      stateDirectory,
      source: coreSource,
      onSelect(socket) {
        coreLog.selected(socket);
        switchCore();
      },
    }),
    coreLog,
    companion: lock.holder,
    onboarding: new Onboarding(stateDirectory),
  };
  /** 读目录的成败记进连接日志；日志只是辅助，读不到来源时按「没找到 socket」记。 */
  function logDirectoryRead(result: { live: number } | { error: unknown }) {
    void coreSessions.sockets().then(
      (sockets) => record(sockets),
      () => record([]),
    );
    function record(sockets: readonly string[]) {
      if ("live" in result) coreLog.connected(sockets, result.live);
      else coreLog.unreachable(sockets, result.error);
    }
  }
  let origin = new URL(`http://127.0.0.1:${options.port}`);
  // 本机主人（ADR-0014）：本轮凭据在监听起来后写进状态目录；中继隧道转入的请求凭内存里的隧道密钥识别。
  const localOwner = new LocalOwnerAuth(stateDirectory, options.localSecret);
  const imagePastes = new TerminalImagePastes(screenHost, () => localOwner.credential.secret);
  const tunnelKey = randomBytes(32).toString("base64url");
  const pageOrigins = readPageOrigins(options.pageOrigins);
  const assetsDirectory =
    options.webAssets ?? dirname(fileURLToPath(import.meta.resolve("@sigo/web/assets")));
  const assets = new WebAssets(assetsDirectory, {
    headers: pageHeaders(assetsDirectory),
    // 账号所在的服务随挂账号变化，每次托管壳时现读。
    transformShell: (html) => markLocalEnvironment(html, environmentId, relayOrigin()),
  });
  let port = options.port;
  // 挂上账号后按新的链接重连中继（refreshRelay 在监听起来后才定义，这里经函数声明提升调用）。
  const accountLink = new AccountLinker({
    stateDirectory,
    name: environmentName(),
    signal: shutdown.signal,
    onLinked: () => refreshRelay(),
  });

  /** 本机直连（不是中继隧道）的 API 调用方：只认本实例的本机主人 cookie。 */
  function localCaller(request: IncomingMessage): ApiCaller | undefined {
    return localOwnerCaller(request.headers.cookie);
  }

  function localOwnerCaller(cookie: string | undefined) {
    const session = localOwner.session(cookie);
    return session
      ? { kind: "owner" as const, session, active: () => localOwner.has(session) }
      : undefined;
  }

  function track(handled: Promise<void>, response: ServerResponse) {
    const guarded = handled.catch((error: unknown) => {
      console.error(error);
      if (!response.headersSent) response.writeHead(500);
      response.end();
    });
    pendingApi.add(guarded);
    void guarded.then(() => pendingApi.delete(guarded));
  }

  function serve(request: IncomingMessage, response: ServerResponse, imageStream = false) {
    const refusal = loopbackRefusal(
      { method: request.method, host: request.headers.host, origin: request.headers.origin },
      port,
      pageOrigins,
    );
    const path = request.url ?? "/";
    if (imageStream !== (path === RELAY_IMAGE_STREAM_PATH))
      return refuse(response, 404, "not_found");
    if (!path.startsWith("/api/")) {
      if (refusal) {
        for (const [name, value] of Object.entries(API_HEADERS)) response.setHeader(name, value);
        return refuse(response, 403, refusal);
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        for (const [name, value] of Object.entries(API_HEADERS)) response.setHeader(name, value);
        response.setHeader("Allow", "GET, HEAD");
        return refuse(response, 405, "method_not_allowed");
      }
      const pathname = new URL(path, origin).pathname;
      track(
        assets.serve(pathname).then(async (reply) => {
          response.writeHead(reply.status, Object.fromEntries(reply.headers));
          if (request.method === "HEAD") response.end();
          else response.end(Buffer.from(await reply.arrayBuffer()));
        }),
        response,
      );
      return;
    }
    for (const [name, value] of Object.entries(API_HEADERS)) response.setHeader(name, value);
    if (refusal) return refuse(response, 403, refusal);
    let caller: ApiCaller | undefined;
    if (isTunnelRequest(request.headers[TUNNEL_HEADER], tunnelKey)) caller = { kind: "device" };
    else if (imageStream) return refuse(response, 403, "control_denied");
    else if (path === "/api/local/session") {
      track(handleLocalSession(request, response, localOwner), response);
      return;
    } else caller = localCaller(request);
    // 本机直连没有有效的本机主人 cookie：一律 403。受信设备只经中继隧道进来。
    if (!caller) {
      request.resume();
      return refuse(response, 403, "local_owner_required");
    }
    track(
      handleApi(request, response, caller, {
        access,
        notifications,
        inbox: inboxWithHandoff,
        marks,
        coreSessions,
        terminalControl,
        observationChannels,
        screens,
        reruns,
        imagePastes,
        imagePasteAvailable: () => imagePastes.available(),
        layoutWatches,
        environmentId,
        repositories,
        origin,
        watchCore,
        handoff: handoffReports,
        accountLink,
        localRuntime,
        onDirectoryRead: logDirectoryRead,
        issueTicket,
      }),
      response,
    );
  }
  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5_000 }, serve);
  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) =>
    handleRecordsUpgrade(request, socket, head, {
      channels: dataChannels,
      api: { access, watchCore, origin },
      refusal: (upgrade) =>
        loopbackRefusal(
          // 升级请求按非 GET 核对 Origin：跨站页面不能借本机 cookie 打开数据通道。
          { method: "UPGRADE", host: upgrade.headers.host, origin: upgrade.headers.origin },
          port,
          pageOrigins,
        ),
      caller: (upgrade) =>
        isTunnelRequest(upgrade.headers[TUNNEL_HEADER], tunnelKey)
          ? { kind: "device" }
          : localCaller(upgrade),
    }),
  );
  // Node 的请求体时限按监听器设置。图片流单独监听，仍走同一套中继身份校验和 API。
  const imageServer = createServer(
    { requestTimeout: RELAY_IMAGE_REQUEST_TIMEOUT_MS, headersTimeout: 5_000 },
    (request, response) => serve(request, response, true),
  );
  const projecting = agents.run(shutdown.signal);
  const marking = marks.run(agents, shutdown.signal);
  const notifying = notifications.run(
    inbox,
    () => access.trustedDeviceIds(),
    {
      viewing: (reference) => terminalControl.isObservedByDevice(reference),
      away: () => desktopAway !== false,
      tail: (reference, lines, signal) =>
        readTerminalTail(coreSessions, environmentId, reference, lines, signal),
    },
    shutdown.signal,
  );
  const closed = Promise.all(
    [server, imageServer].map(
      (listener) => new Promise<void>((resolve) => listener.once("close", resolve)),
    ),
  ).then(async () => {
    // 套接字关闭后，已开始的 API 仍可能需要检查访问会话。
    await Promise.allSettled([...pendingApi, notifying, marking, projecting]);
    notifications.close();
    marks.close();
    handoff.close();
    repositoryProjector.close();
    access.close();
    localOwner.close();
    lock.release();
  });

  function stop() {
    if (!shutdown.signal.aborted) {
      shutdown.abort();
      // 不等 core 回复：进行中的观察、文档读写立即中止，存储和锁随后按时释放。
      abortCoreStreams();
      // 升级后的连接不归 HTTP 服务器管，closeAllConnections 关不到，单独结束。
      dataChannels.closeAll("shutdown");
      imageServer.close();
      imageServer.closeAllConnections();
      server.close();
      server.closeAllConnections();
    }
    return closed;
  }

  let imagePort: number;
  try {
    port = await listenLoopback(server, options.port);
    imagePort = await listenLoopback(imageServer, 0);
  } catch (error) {
    await stop().catch(() => undefined);
    throw error;
  }
  origin = new URL(`http://127.0.0.1:${port}`);
  const credential = localOwner.publish(origin);
  console.log(`Listening at ${origin.origin}`);

  /** 中继地址：显式配置优先，否则用账号链接的服务（中继与账号服务同一个 Worker）。 */
  function relayOrigin() {
    if (options.relayOrigin) return options.relayOrigin;
    const link = loadAccountLink(stateDirectory);
    return link && readRelayOrigin(link.service);
  }
  let relay: AbortController | undefined;
  /** 按当前账号链接（重新）接入中继：启动时一次，挂上账号后一次；仍没有中继地址时只在本机服务。 */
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
      { relay: target, environmentId, identity, local: { port, imagePort, origin, tunnelKey } },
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

  /** 「添加手机」：环境本机签 AddDeviceTicket，带上二维码要的环境身份与电脑名（本机主人经 API 调用）。 */
  async function issueTicket(): Promise<IssuedTicket> {
    const fingerprint = await environmentKeyFingerprint(identity.publicKey, (bytes) =>
      createHash("sha256").update(bytes).digest(),
    );
    return {
      ...access.issueTicket(),
      environmentId,
      fingerprint,
      computer: environmentName().slice(0, 256),
    };
  }

  return {
    port,
    localWorkbenchUrl: () => localWorkbenchUrl(credential, localOwner.issueToken()),
    core: async (signal) => reportCores(await coreSource(), signal),
    environmentId,
    openLocalRecords(cookie, transport) {
      if (shutdown.signal.aborted) return undefined;
      const caller = localOwnerCaller(cookie);
      if (!caller) return undefined;
      const owner = ownerAccess(caller, { watchCore });
      if (dataChannels.authorize(owner, undefined)) return undefined;
      return dataChannels.open(owner, transport);
    },
    stop,
  };
}

export type { OpenChannel, RecordTransport } from "./terminal-data-channel.ts";
