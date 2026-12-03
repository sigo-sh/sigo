import {
  callSessionDocument,
  CoreIdentityChangedError,
  CoreProtocolError,
  CoreRpcSession,
  CoreSessionError,
  type CoreAttachedInstance,
  type CoreDocumentReply,
  type CoreMachineExecRequest,
  type CoreMachineExecResult,
  type CoreRunRequest,
  execSessionProgram,
  killSessionTerminal,
  labelSessionTerminal,
  type Grid,
  observeCore,
  openActiveCore,
  readSessionDirectory,
  readSessionScreen,
  readSessionTerminal,
  runSessionTerminal,
  sendSessionInput,
} from "@sigo/hc-rpc";
import { z } from "zod";

import {
  coreDisplayName,
  coreMachineSchema,
  type CorePowerEventKind,
  type LocalCoreStatus,
  type MachineTargetStatus,
} from "../contract.ts";
import { environmentName } from "./environment-identity.ts";
import {
  EnvironmentProjection,
  type EnvironmentProjectionOptions,
} from "./environment-projection.ts";
import { LocalCoreSessionManager, type LocalCoreManagerOptions } from "./local-core-manager.ts";
import {
  MachineTargetProjection,
  type MachineTargetProjectionOptions,
} from "./machine-target-projection.ts";

export {
  CoreIdentityChangedError,
  CoreInputUnavailable,
  CoreProtocolError,
  CoreRpcError,
  CoreSessionError,
  isCoreFailure,
  isWriteOutcomeUnknown,
} from "@sigo/hc-rpc";

/** 观察的附加选项。`history`：attach 时请 core 在首画前先重放的主屏历史行数（SIGO-287，本地 VT 用）。 */
export interface CoreObserveOptions {
  readonly history?: number;
}
export type { CoreRunRequest } from "@sigo/hc-rpc";

/** PTY 尺寸，直接沿用 hc-rpc 的线上形状。 */
export type CoreGrid = Grid;

/** 一个 core 上的共享文档读写，返回值沿用 hc-rpc 的线上回复形状。 */
export interface CoreDocuments {
  read(name: string): Promise<unknown>;
  write(name: string, version: number, value: object): Promise<CoreDocumentReply>;
}

/**
 * 一个 `hc machine` 目标：远端 core 的永久身份、本机 core 对它的称呼和连接状态，
 * 加上远程执行能力（远端仓库投影和目录检查用它跑只读 git）。
 */
export type CoreMachineTarget = z.infer<typeof coreMachineSchema> & {
  /** 本机 core 的永久 id：本机 core 重启后远端目标不变，但远程执行要走新 core。 */
  sourceCoreId: string;
  /** 该机器目标独立的连接态、目录新鲜度、恢复代次与身份校验结果（SIGO-259）。 */
  targetStatus?: MachineTargetStatus;
  exec(
    request: Omit<CoreMachineExecRequest, "on">,
    signal: AbortSignal,
  ): Promise<CoreMachineExecResult>;
};

/** 由实际观察附着返回的实例和路由。 */
export interface CoreObservationRoute extends CoreAttachedInstance {
  socket: string;
  coreId: string;
  address: string;
  machine?: { hostCoreId: string; name: string };
}

/** 一个可达 core 的会话入口：目录快照、文档、只读观察和接管。 */
export interface CoreSession {
  readonly coreId: string;
  /** 本机 core 在握手里提供的名称，用于解析远端子 Agent 的父终端引用。 */
  readonly coreName?: string | undefined;
  /** 展示名（本机 core 用 socket 文件名，`hc machine` 用目标名）。 */
  readonly name: string;
  /** 是本机 core 时为 undefined；是 `hc machine` 目标时带身份、连接状态和远程执行。 */
  readonly machine?: CoreMachineTarget;
  /** 共享本机 core 会话的连接状态与目录新鲜度（持久化会话管理时提供）。 */
  readonly status?: LocalCoreStatus;
  readonly directory: unknown;
  documents(signal: AbortSignal): CoreDocuments;
  observe(
    address: string,
    signal: AbortSignal,
    onRoute?: (route: CoreObservationRoute) => void,
    options?: CoreObserveOptions,
  ): ReturnType<typeof observeCore>;
  /** 单个终端的事实（`terminal.get`，运行中或已结束）；不存在时为 undefined。 */
  terminal(address: string, signal: AbortSignal): Promise<unknown>;
  /** 起一个新终端，返回新地址（重新运行已退出的程序、新建终端）。 */
  run(request: CoreRunRequest, signal: AbortSignal): Promise<string>;
  /** 结束终端并从目录移除；新建终端写布局失败时收回刚开的终端。 */
  kill(address: string, signal: AbortSignal): Promise<void>;
  /** 设置或清除标签（`key=` 清除）；停放窗格时清掉共享的 herdr.* 标签。 */
  label(
    address: string,
    labels: Readonly<Record<string, string>>,
    signal: AbortSignal,
  ): Promise<void>;
  /** 终端当前屏幕的文字，`lines` 大于 0 时连同屏幕之上这么多行历史（`terminal.read`）；终端不存在时为 undefined。 */
  screen(address: string, signal: AbortSignal, lines?: number): Promise<string | undefined>;
  openActive(
    address: string,
    grid: CoreGrid,
    signal: AbortSignal,
  ): ReturnType<typeof openActiveCore>;
  /** 不经 viewer 输入命名按键或粘贴文本加回车；终端不能输入时抛 `CoreInputUnavailable`。 */
  input(
    address: string,
    input: { keys: readonly string[] } | { text: string },
    signal: AbortSignal,
  ): Promise<void>;
}

export interface CoreSessionsOptions extends LocalCoreManagerOptions {
  /** 是否保持本机 core 的长期 framed RPC 会话（Companion 运行时启用；一次性探测默认关闭）。 */
  persistent?: boolean;
  /** 启用共享实时环境投影时的环境 id（`persistent: true` 且提供时激活单订阅共享投影）。 */
  environmentId?: string;
  /** 可选的环境展示名提供器（默认取本机主机名）。 */
  environmentName?: () => string;
  /** 事件投影配置覆盖（测试可缩短空闲超时与退避）。 */
  projection?: Pick<
    EnvironmentProjectionOptions,
    | "eventIdleTimeoutMs"
    | "resubscribeBaseDelayMs"
    | "resubscribeMaxDelayMs"
    | "supplementaryTimeoutMs"
    | "resolveProgram"
  >;
  /** 机器目标调度与身份校验配置覆盖（测试可调低频复核周期或监听身份失配）。 */
  machines?: Pick<
    MachineTargetProjectionOptions,
    "recheckIntervalMs" | "rpcTimeoutMs" | "onIdentityMismatch"
  >;
}

/** 本机 core 的 `terminal.list` 里本层用得到的部分：终端地址和已添加的机器。 */
const coreTerminalsSchema = z.array(z.looseObject({ address: z.string().min(1) })).max(4096);

function readCoreTargets(directory: unknown): {
  terminals: { address: string }[];
  machines: NonNullable<z.infer<typeof coreMachineSchema>>[];
} {
  if (typeof directory !== "object" || directory === null) return { terminals: [], machines: [] };
  const rawTerminals = "terminals" in directory ? directory.terminals : undefined;
  const terminals = coreTerminalsSchema.safeParse(rawTerminals);
  const rawMachines = "machines" in directory ? directory.machines : undefined;
  const machines = Array.isArray(rawMachines)
    ? rawMachines.flatMap((value) => {
        const parsed = coreMachineSchema.safeParse(value);
        return parsed.success ? [parsed.data] : [];
      })
    : [];
  return {
    terminals: terminals.success ? terminals.data : [],
    machines,
  };
}

/**
 * 复用已打开的长期 `CoreRpcSession` 执行单次控制 RPC；若调用来自非持久化一次性探测，
 * 则按需建立单次 `CoreRpcSession` 并在结束后立即关闭（统一走 `CoreRpcSession`，零旧短连接代码）。
 */
async function withCoreSession<T>(
  path: string,
  expectedCoreId: string,
  rpcSession: CoreRpcSession | undefined,
  signal: AbortSignal,
  run: (session: CoreRpcSession) => Promise<T>,
): Promise<T> {
  if (rpcSession && rpcSession.state === "open") {
    return run(rpcSession);
  }
  const ephemeral = await CoreRpcSession.connect(path, {
    expectedCoreId,
    signal,
  });
  try {
    return await run(ephemeral);
  } finally {
    ephemeral.close();
  }
}

interface ReachableLocal {
  path: string;
  coreId: string;
  coreName: string | null;
  directory: unknown;
  rpcSession?: CoreRpcSession;
  status?: LocalCoreStatus;
  machineStatuses?: ReadonlyMap<string, MachineTargetStatus>;
}

function buildSessionsFromLocals(reachable: readonly ReachableLocal[]): CoreSession[] {
  const sessions: CoreSession[] = [];
  const seen = new Set<string>();
  for (const { path, coreId, coreName, directory, rpcSession, status } of reachable) {
    if (seen.has(coreId)) continue;
    seen.add(coreId);
    const { terminals } = readCoreTargets(directory);
    const localDirectory = {
      ...(typeof directory === "object" && directory !== null ? directory : {}),
      terminals: terminals.filter(({ address }) => !address.includes("/")),
    };
    sessions.push(localSession(path, coreId, coreName, localDirectory, rpcSession, status));
  }
  type MachineCandidate = {
    order: number;
    path: string;
    localCoreId: string;
    rpcSession?: CoreRpcSession;
    status?: LocalCoreStatus;
    machineStatus?: MachineTargetStatus;
    machine: z.infer<typeof coreMachineSchema>;
    terminals: unknown[];
  };
  // 同一个远端经多条入口发现：按永久 id 归并；先选 connected 且带终端的那条（可能不是目录里的第一条），
  // 断线条目不能盖住可用的同 id 目标（SIGO-200 review L6）。
  const candidates: MachineCandidate[] = [];
  let order = 0;
  for (const { path, coreId, directory, rpcSession, status, machineStatuses } of reachable) {
    const { terminals, machines } = readCoreTargets(directory);
    for (const machine of machines) {
      if (!machine.name || machine.name.includes("/")) continue;
      const prefix = `${machine.name}/`;
      const machineTerminals = terminals.flatMap((terminal) => {
        if (!terminal.address.startsWith(prefix)) return [];
        return [{ ...terminal, address: terminal.address.slice(prefix.length) }];
      });
      const machineStatus = machineStatuses?.get(machine.id);
      candidates.push({
        order: order++,
        path,
        localCoreId: coreId,
        ...(rpcSession && { rpcSession }),
        ...(status && { status }),
        ...(machineStatus && { machineStatus }),
        machine,
        terminals: machineTerminals,
      });
    }
  }
  const rank = (candidate: MachineCandidate) =>
    (candidate.machineStatus?.state === "identity_mismatch"
      ? 4
      : candidate.machine.state === "connected"
        ? 0
        : 2) + (candidate.terminals.length ? 0 : 1);
  const chosen = new Map<string, MachineCandidate>();
  for (const candidate of candidates) {
    const current = chosen.get(candidate.machine.id);
    if (!current || rank(candidate) < rank(current)) chosen.set(candidate.machine.id, candidate);
  }
  for (const candidate of [...chosen.values()].sort((a, b) => a.order - b.order)) {
    if (seen.has(candidate.machine.id)) continue;
    seen.add(candidate.machine.id);
    sessions.push(
      machineSession(
        candidate.path,
        candidate.localCoreId,
        candidate.machine,
        candidate.terminals,
        candidate.rpcSession,
        candidate.status,
        candidate.machineStatus,
      ),
    );
  }
  return sessions;
}

export class CoreSessions {
  readonly #paths: () => readonly string[] | Promise<readonly string[]>;
  readonly #manager: LocalCoreSessionManager | undefined;
  readonly #projection: EnvironmentProjection | undefined;
  readonly #machines: MachineTargetProjection | undefined;

  constructor(
    paths: readonly string[] | (() => Promise<readonly string[]>),
    options: CoreSessionsOptions = {},
  ) {
    if (typeof paths === "function") this.#paths = paths;
    else {
      const configured = [...paths];
      this.#paths = () => configured;
    }
    this.#manager = options.persistent ? new LocalCoreSessionManager(options) : undefined;
    this.#projection =
      this.#manager && options.environmentId
        ? new EnvironmentProjection({
            environmentId: options.environmentId,
            environmentName: options.environmentName ?? environmentName,
            paths: this.#paths,
            manager: this.#manager,
            ...(options.now && { now: options.now }),
            ...(options.random && { random: options.random }),
            ...(options.onDiagnostic && { onDiagnostic: options.onDiagnostic }),
            ...options.projection,
          })
        : undefined;
    this.#machines =
      this.#manager && this.#projection
        ? new MachineTargetProjection({
            manager: this.#manager,
            projection: this.#projection,
            ...(options.now && { now: options.now }),
            ...(options.onDiagnostic && { onDiagnostic: options.onDiagnostic }),
            ...options.machines,
          })
        : undefined;
  }

  /** 共享实时环境投影（Companion 持久化模式下可用，供 `/api/environment/stream`、Inbox 与布局复用）。 */
  get projection(): EnvironmentProjection | undefined {
    return this.#projection;
  }

  /** 机器目标统一调度与永久身份校验投影（SIGO-259）。 */
  get machines(): MachineTargetProjection | undefined {
    return this.#machines;
  }

  /** 这一刻配置的 socket（去重）；来源是函数时每次重新解析。 */
  async sockets(): Promise<string[]> {
    return [...new Set(await this.#paths())];
  }

  /** 重置受管长期会话与共享事件投影（例如用户切换本机 core 后，后续请求按新 socket 建连）。 */
  reset(): void {
    this.#machines?.reset();
    this.#projection?.reset();
    this.#manager?.reset();
  }

  /** 关闭全部受管长期会话与共享事件投影（Companion 停止时调用）。 */
  close(): void {
    this.#machines?.close();
    this.#projection?.close();
    this.#manager?.close();
  }

  /** 接收系统睡眠/唤醒通知：睡眠期间不计连续失败，唤醒后立即主动复核受管本机 core 会话。 */
  notifyPower(event: CorePowerEventKind, at?: number): Promise<"suspended" | "probing" | "idle"> {
    if (!this.#manager) return Promise.resolve("idle");
    return this.#manager.notifyPower(event, at);
  }

  /** 查询某个本机 core socket 的受管连接状态摘要。 */
  status(path: string): LocalCoreStatus | undefined {
    return this.#manager?.status(path);
  }

  /**
   * 目前可达的目标：每个本机 socket 一个本机 core，加上它经 `hc machine` 连接的远端 core。
   * 同一个远端 core 经多条入口（多个本机 socket、多个机器名）发现时按永久 id 归并，只保留第一次出现；
   * 本机 core 优先。`finished`：目录里连已结束的终端一起列出（终端目录投影用）。
   */
  async list(
    signal?: AbortSignal,
    options?: { finished?: boolean; refresh?: boolean },
  ): Promise<CoreSession[]> {
    const activePaths = [...new Set(await this.#paths())];
    if (this.#projection) {
      if (options?.refresh) {
        await this.#projection.refresh(signal);
      } else {
        await this.#projection.ensureReady(signal);
      }
      const views = this.#projection.listLocalViews(activePaths);
      if (views.length === 0) {
        throw new CoreSessionError("connect", "connect_failed", {
          message: "No local core socket is available.",
        });
      }
      return buildSessionsFromLocals(
        views.map((view) => ({
          path: view.path,
          coreId: view.coreId,
          coreName: view.coreName,
          directory: view.directory,
          rpcSession: view.session,
          status: view.status,
          machineStatuses: view.machineStatuses,
        })),
      );
    }

    this.#manager?.prune(activePaths);

    const locals = await Promise.allSettled(
      activePaths.map(async (path): Promise<ReachableLocal> => {
        if (this.#manager) {
          const snapshot = await this.#manager.readDirectory(path, {
            ...(signal && { signal }),
            ...(options?.finished !== undefined && { finished: options.finished }),
          });
          return {
            path: snapshot.path,
            coreId: snapshot.coreId,
            coreName: snapshot.coreName,
            directory: snapshot.directory,
            rpcSession: snapshot.session,
            status: snapshot.status,
          };
        }
        const session = await CoreRpcSession.connect(path, { ...(signal && { signal }) });
        try {
          const directory = await readSessionDirectory(session, {
            ...(signal && { signal }),
            ...(options?.finished !== undefined && { finished: options.finished }),
          });
          return {
            path,
            coreId: session.coreId,
            coreName: session.coreName,
            directory,
          };
        } finally {
          session.close();
        }
      }),
    );
    signal?.throwIfAborted();
    const reachable = locals.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    if (!reachable.length) {
      const firstError = locals.find((result) => result.status === "rejected")?.reason;
      if (
        firstError instanceof CoreSessionError ||
        firstError instanceof CoreIdentityChangedError
      ) {
        throw firstError;
      }
      if (firstError instanceof Error) throw firstError;
      throw new CoreSessionError("connect", "connect_failed", {
        message: "No local core socket is available.",
      });
    }
    return buildSessionsFromLocals(reachable);
  }

  async find(coreId: string, signal: AbortSignal): Promise<CoreSession | undefined> {
    if (this.#projection) {
      const activePaths = await this.sockets();
      // 优先从共享实时投影定位候选，绝不触发全量 terminal.list。
      const fromViews = (views: ReturnType<EnvironmentProjection["listLocalViews"]>) =>
        buildSessionsFromLocals(
          views.map((view) => ({
            path: view.path,
            coreId: view.coreId,
            coreName: view.coreName,
            directory: view.directory,
            rpcSession: view.session,
            status: view.status,
            machineStatuses: view.machineStatuses,
          })),
        ).find((session) => session.coreId === coreId);

      const direct = fromViews(this.#projection.listLocalViews(activePaths));
      if (direct) return direct;

      await this.#projection.ensureReady(signal);
      return fromViews(this.#projection.listLocalViews(activePaths));
    }

    if (this.#manager) {
      const activePaths = await this.sockets();
      this.#manager.prune(activePaths);
      // 优先复用已打开的长期会话，避免布局/终端操作被慢目录读取阻塞。
      const openLocal = this.#manager.getOpenByCoreId(activePaths, coreId);
      if (openLocal) {
        const [matched] = buildSessionsFromLocals([
          {
            path: openLocal.path,
            coreId: openLocal.coreId,
            coreName: openLocal.coreName,
            directory: openLocal.directory,
            rpcSession: openLocal.session,
            status: openLocal.status,
          },
        ]);
        if (matched) return matched;
      }
      const openSnapshots = this.#manager.listOpenSnapshots(activePaths);
      if (openSnapshots.length > 0) {
        const openSessions = buildSessionsFromLocals(
          openSnapshots.map((snapshot) => ({
            path: snapshot.path,
            coreId: snapshot.coreId,
            coreName: snapshot.coreName,
            directory: snapshot.directory,
            rpcSession: snapshot.session,
            status: snapshot.status,
          })),
        );
        const found = openSessions.find((session) => session.coreId === coreId);
        if (found) return found;
      }
    }
    const sessions = await this.list(signal);
    return sessions.find((session) => session.coreId === coreId);
  }
}

function localSession(
  path: string,
  coreId: string,
  coreName: string | null,
  directory: unknown,
  rpcSession?: CoreRpcSession,
  status?: LocalCoreStatus,
): CoreSession {
  return {
    coreId,
    ...(coreName && { coreName }),
    name: coreDisplayName(path),
    ...(status && { status }),
    directory,
    documents: (signal: AbortSignal) => ({
      async read(name: string) {
        const reply = await withCoreSession(path, coreId, rpcSession, signal, (session) =>
          callSessionDocument(session, "doc.get", { name }, signal),
        );
        if (reply.kind !== "result") throw new CoreProtocolError("Invalid document read reply.");
        return reply.value;
      },
      write(name: string, version: number, value: object) {
        return withCoreSession(path, coreId, rpcSession, signal, (session) =>
          callSessionDocument(session, "doc.set", { name, version, value }, signal),
        );
      },
    }),
    observe: (
      address: string,
      signal: AbortSignal,
      onRoute?: (route: CoreObservationRoute) => void,
      options?: CoreObserveOptions,
    ) =>
      observeCore(path, coreId, address, signal, {
        ...(rpcSession && { session: rpcSession }),
        ...(options?.history && { history: options.history }),
        ...(onRoute && {
          onInstance: (instance) => onRoute({ ...instance, socket: path, coreId, address }),
        }),
      }),
    terminal(address: string, signal: AbortSignal) {
      return withCoreSession(path, coreId, rpcSession, signal, (session) =>
        readSessionTerminal(session, address, signal),
      );
    },
    run(request: CoreRunRequest, signal: AbortSignal) {
      return withCoreSession(path, coreId, rpcSession, signal, (session) =>
        runSessionTerminal(session, request, signal),
      );
    },
    kill(address: string, signal: AbortSignal) {
      return withCoreSession(path, coreId, rpcSession, signal, (session) =>
        killSessionTerminal(session, address, signal),
      );
    },
    label(address: string, labels: Readonly<Record<string, string>>, signal: AbortSignal) {
      return withCoreSession(path, coreId, rpcSession, signal, (session) =>
        labelSessionTerminal(session, address, labels, signal),
      );
    },
    screen(address: string, signal: AbortSignal, lines?: number) {
      return withCoreSession(path, coreId, rpcSession, signal, (session) =>
        readSessionScreen(session, address, signal, lines),
      );
    },
    openActive: (address: string, grid: CoreGrid, signal: AbortSignal) =>
      openActiveCore(path, coreId, address, grid, signal),
    input(address, input, signal) {
      return withCoreSession(path, coreId, rpcSession, signal, (session) =>
        sendSessionInput(session, address, input, signal),
      );
    },
  };
}

/**
 * 远端机器的会话：所有终端地址在本层加回 `machine/` 前缀再交给 core，读目录和事件再还原。
 * 文档读写带 `on`；机器目标文档推送经共享事件源失效驱动并辅以低频复核外部写入。
 */
function machineSession(
  path: string,
  localCoreId: string,
  machine: z.infer<typeof coreMachineSchema>,
  terminals: readonly unknown[],
  rpcSession?: CoreRpcSession,
  status?: LocalCoreStatus,
  machineStatus?: MachineTargetStatus,
): CoreSession {
  const prefix = `${machine.name}/`;
  const address = (terminal: string) => `${prefix}${terminal}`;
  const identityMismatch =
    machineStatus?.state === "identity_mismatch" || machine.state === "identity_mismatch";
  const assertIdentity = () => {
    if (!identityMismatch) return;
    throw new CoreIdentityChangedError({
      expectedCoreId: machineStatus?.expectedId ?? machine.id,
      ...(machineStatus?.actualId && { actualCoreId: machineStatus.actualId }),
    });
  };
  return {
    coreId: machine.id,
    name: machine.name,
    ...(status && { status }),
    machine: {
      ...machine,
      ...(identityMismatch && { state: "identity_mismatch" }),
      sourceCoreId: localCoreId,
      ...(machineStatus && { targetStatus: machineStatus }),
      async exec(request, signal) {
        assertIdentity();
        return withCoreSession(path, localCoreId, rpcSession, signal, (session) =>
          execSessionProgram(session, { ...request, on: machine.name }, signal),
        );
      },
    },
    directory: { terminals },
    documents: (signal: AbortSignal) => ({
      async read(name: string) {
        assertIdentity();
        const reply = await withCoreSession(path, localCoreId, rpcSession, signal, (session) =>
          callSessionDocument(session, "doc.get", { name, on: machine.name }, signal),
        );
        if (reply.kind !== "result") throw new CoreProtocolError("Invalid document read reply.");
        return reply.value;
      },
      async write(name: string, version: number, value: object) {
        assertIdentity();
        return withCoreSession(path, localCoreId, rpcSession, signal, (session) =>
          callSessionDocument(
            session,
            "doc.set",
            { name, version, value, on: machine.name },
            signal,
          ),
        );
      },
    }),
    observe: (
      terminal: string,
      signal: AbortSignal,
      onRoute?: (route: CoreObservationRoute) => void,
      options?: CoreObserveOptions,
    ) => {
      assertIdentity();
      return observeCore(path, localCoreId, address(terminal), signal, {
        ...(rpcSession && { session: rpcSession }),
        ...(options?.history && { history: options.history }),
        ...(onRoute && {
          onInstance: (instance) =>
            onRoute({
              ...instance,
              socket: path,
              coreId: machine.id,
              address: terminal,
              machine: { hostCoreId: localCoreId, name: machine.name },
            }),
        }),
      });
    },
    async terminal(terminal: string, signal: AbortSignal) {
      assertIdentity();
      return withCoreSession(path, localCoreId, rpcSession, signal, (session) =>
        readSessionTerminal(session, address(terminal), signal),
      );
    },
    async run(request: CoreRunRequest, signal: AbortSignal) {
      assertIdentity();
      const opened = await withCoreSession(path, localCoreId, rpcSession, signal, (session) =>
        runSessionTerminal(session, { ...request, on: machine.name }, signal),
      );
      if (!opened.startsWith(prefix))
        throw new CoreProtocolError("Machine terminal address is unexpected.");
      return opened.slice(prefix.length);
    },
    async kill(terminal: string, signal: AbortSignal) {
      assertIdentity();
      return withCoreSession(path, localCoreId, rpcSession, signal, (session) =>
        killSessionTerminal(session, address(terminal), signal),
      );
    },
    async label(terminal: string, labels: Readonly<Record<string, string>>, signal: AbortSignal) {
      assertIdentity();
      return withCoreSession(path, localCoreId, rpcSession, signal, (session) =>
        labelSessionTerminal(session, address(terminal), labels, signal),
      );
    },
    async screen(terminal: string, signal: AbortSignal, lines?: number) {
      assertIdentity();
      return withCoreSession(path, localCoreId, rpcSession, signal, (session) =>
        readSessionScreen(session, address(terminal), signal, lines),
      );
    },
    openActive: async (terminal: string, grid: CoreGrid, signal: AbortSignal) => {
      assertIdentity();
      return openActiveCore(path, localCoreId, address(terminal), grid, signal);
    },
    async input(terminal, input, signal) {
      assertIdentity();
      return withCoreSession(path, localCoreId, rpcSession, signal, (session) =>
        sendSessionInput(session, address(terminal), input, signal),
      );
    },
  };
}
