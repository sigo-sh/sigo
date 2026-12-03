import {
  callCoreDocument,
  CoreIdentityChangedError,
  CoreProtocolError,
  type CoreAttachedInstance,
  type CoreObserveOptions,
  type CoreMachineExecRequest,
  type CoreMachineExecResult,
  type CoreRunRequest,
  execCoreProgram,
  killCoreTerminal,
  labelCoreTerminal,
  type Grid,
  type CoreSubscriptionMessage,
  observeCore,
  openActiveCore,
  readCoreDirectory,
  readCoreScreen,
  readCoreTerminal,
  runCoreTerminal,
  sendCoreInput,
  subscribeCore,
  watchCoreDocument,
} from "@sigo/hc-rpc";
import { z } from "zod";

import { coreDisplayName, coreMachineSchema } from "../contract.ts";

export {
  CoreIdentityChangedError,
  CoreInputUnavailable,
  CoreProtocolError,
  isCoreFailure,
} from "@sigo/hc-rpc";
export type { CoreRunRequest, CoreSubscriptionMessage } from "@sigo/hc-rpc";

/** 一条到 core 的事实订阅：快照加增量，并可按地址补读单个终端（事件里缺的字段以它为准）。 */
export interface CoreFeed {
  readonly coreId: string;
  readonly messages: AsyncGenerator<CoreSubscriptionMessage>;
  terminal(address: string, signal: AbortSignal): Promise<unknown>;
}

/** PTY 尺寸，直接沿用 hc-rpc 的线上形状。 */
export type CoreGrid = Grid;

/** 一个 core 上的共享文档读写，返回值沿用 hc-rpc 的线上回复形状。 */
export interface CoreDocuments {
  read(name: string): Promise<unknown>;
  write(name: string, version: number, value: object): ReturnType<typeof callCoreDocument>;
  /**
   * 文档变化通知：订阅成功和 core 补发快照时先给一次，之后每次写入再给一次；只带通知，不带内容。
   * `hc machine` 目标没有文档订阅（SIGO-200），调用方退回轮询。
   */
  watch?(name: string, signal: AbortSignal): AsyncGenerator<void>;
}

/**
 * 一个 `hc machine` 目标：远端 core 的永久身份、本机 core 对它的称呼和连接状态，
 * 加上远程执行能力（远端仓库投影和目录检查用它跑只读 git）。
 */
export type CoreMachineTarget = z.infer<typeof coreMachineSchema> & {
  /** 本机 core 的永久 id：本机 core 重启后远端目标不变，但远程执行要走新 core。 */
  sourceCoreId: string;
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
  readonly directory: unknown;
  documents(signal: AbortSignal): CoreDocuments;
  /** 订阅这个目标的事实变化（本机 core 只含本机终端；机器目标只含该机器的终端，地址不带前缀）。 */
  follow(signal: AbortSignal): Promise<CoreFeed>;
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

function stripMachinePrefix(value: unknown, prefix: string): unknown {
  if (typeof value !== "object" || value === null) return value;
  if (!("address" in value) || typeof value.address !== "string") return value;
  return value.address.startsWith(prefix)
    ? { ...value, address: value.address.slice(prefix.length) }
    : value;
}

/**
 * 把本机 core 的订阅筛成某个目标的视图：本机 core 只留不带 `machine/` 前缀的终端，
 * 机器目标只留该前缀的终端并把地址还原成远端 core 自己的 `t7`（SIGO-200）。
 */
async function* targetMessages(
  messages: AsyncGenerator<CoreSubscriptionMessage>,
  prefix: string | undefined,
): AsyncGenerator<CoreSubscriptionMessage> {
  const matches = (address: unknown): address is string =>
    typeof address === "string" &&
    (prefix === undefined ? !address.includes("/") : address.startsWith(prefix));
  for await (const message of messages) {
    if (message.kind === "snapshot") {
      const terminals = Array.isArray(message.terminals)
        ? message.terminals.flatMap((terminal) => {
            if (typeof terminal !== "object" || terminal === null) return [];
            if (!("address" in terminal) || !matches(terminal.address)) return [];
            const address = terminal.address.slice(prefix?.length ?? 0);
            return [{ ...terminal, address }];
          })
        : message.terminals;
      yield { ...message, terminals };
      continue;
    }
    if (!matches(message.terminal)) continue;
    yield {
      ...message,
      terminal: message.terminal.slice(prefix?.length ?? 0),
      data: stripMachinePrefix(message.data, prefix ?? ""),
    };
  }
}

/**
 * 订阅一个 socket 并把它筛成某个目标。`expectedCoreId` 是本机 core 的身份（机器目标的订阅也走这个 socket）；
 * `feedCoreId` 是交给调用方的目标身份（本机 core 或远端 core 的永久 id）。
 */
async function targetFollow(
  path: string,
  expectedCoreId: string,
  feedCoreId: string,
  prefix: string | undefined,
  signal: AbortSignal,
): Promise<CoreFeed> {
  const subscription = await subscribeCore(path, signal);
  if (subscription.coreId !== expectedCoreId) {
    subscription.close();
    throw new CoreIdentityChangedError();
  }
  return {
    coreId: feedCoreId,
    messages: targetMessages(subscription.messages, prefix),
    terminal: (address: string, terminalSignal: AbortSignal) =>
      readCoreTerminal(path, expectedCoreId, `${prefix ?? ""}${address}`, terminalSignal).then(
        (facts) => stripMachinePrefix(facts, prefix ?? ""),
      ),
  };
}

export class CoreSessions {
  readonly #paths: () => readonly string[] | Promise<readonly string[]>;

  constructor(paths: readonly string[] | (() => Promise<readonly string[]>)) {
    if (typeof paths === "function") this.#paths = paths;
    else {
      const configured = [...paths];
      this.#paths = () => configured;
    }
  }

  /** 这一刻配置的 socket（去重）；来源是函数时每次重新解析。 */
  async sockets(): Promise<string[]> {
    return [...new Set(await this.#paths())];
  }

  /** 订阅一个 socket 上本机 core 的事实变化。`hc machine` 目标用 `list()` 返回的会话订阅。 */
  async follow(path: string, signal: AbortSignal): Promise<CoreFeed> {
    const { coreId } = await readCoreDirectory(path, signal);
    return targetFollow(path, coreId, coreId, undefined, signal);
  }

  /**
   * 目前可达的目标：每个本机 socket 一个本机 core，加上它经 `hc machine` 连接的远端 core。
   * 同一个远端 core 经多条入口（多个本机 socket、多个机器名）发现时按永久 id 归并，只保留第一次出现；
   * 本机 core 优先。`finished`：目录里连已结束的终端一起列出（终端目录投影用）。
   */
  async list(signal?: AbortSignal, options?: { finished?: boolean }): Promise<CoreSession[]> {
    const locals = await Promise.allSettled(
      [...new Set(await this.#paths())].map(async (path) => {
        const { coreId, coreName, directory } = await readCoreDirectory(path, signal, options);
        return { path, coreId, coreName, directory };
      }),
    );
    signal?.throwIfAborted();
    const reachable = locals.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    if (!reachable.length) throw new CoreProtocolError("No core is available.");
    const sessions: CoreSession[] = [];
    const seen = new Set<string>();
    for (const { path, coreId, coreName, directory } of reachable) {
      if (seen.has(coreId)) continue;
      seen.add(coreId);
      const { terminals } = readCoreTargets(directory);
      const localDirectory = {
        ...(typeof directory === "object" && directory !== null ? directory : {}),
        terminals: terminals.filter(({ address }) => !address.includes("/")),
      };
      sessions.push(localSession(path, coreId, coreName, localDirectory));
    }
    type MachineCandidate = {
      order: number;
      path: string;
      localCoreId: string;
      machine: z.infer<typeof coreMachineSchema>;
      terminals: unknown[];
    };
    // 同一个远端经多条入口发现：按永久 id 归并；先选 connected 且带终端的那条（可能不是目录里的第一条），
    // 断线条目不能盖住可用的同 id 目标（SIGO-200 review L6）。
    const candidates: MachineCandidate[] = [];
    let order = 0;
    for (const { path, coreId, directory } of reachable) {
      const { terminals, machines } = readCoreTargets(directory);
      for (const machine of machines) {
        if (!machine.name || machine.name.includes("/")) continue;
        const prefix = `${machine.name}/`;
        const machineTerminals = terminals.flatMap((terminal) => {
          if (!terminal.address.startsWith(prefix)) return [];
          return [{ ...terminal, address: terminal.address.slice(prefix.length) }];
        });
        candidates.push({
          order: order++,
          path,
          localCoreId: coreId,
          machine,
          terminals: machineTerminals,
        });
      }
    }
    const rank = (candidate: MachineCandidate) =>
      (candidate.machine.state === "connected" ? 0 : 2) + (candidate.terminals.length ? 0 : 1);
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
        ),
      );
    }
    return sessions;
  }

  async find(coreId: string, signal: AbortSignal): Promise<CoreSession | undefined> {
    const sessions = await this.list(signal);
    return sessions.find((session) => session.coreId === coreId);
  }
}

function localSession(
  path: string,
  coreId: string,
  coreName: string | null,
  directory: unknown,
): CoreSession {
  return {
    coreId,
    ...(coreName && { coreName }),
    name: coreDisplayName(path),
    directory,
    documents: (signal: AbortSignal) => ({
      async read(name: string) {
        const reply = await callCoreDocument(path, coreId, "doc.get", { name }, signal);
        if (reply.kind !== "result") throw new CoreProtocolError("Invalid document read reply.");
        return reply.value;
      },
      write: (name: string, version: number, value: object) =>
        callCoreDocument(path, coreId, "doc.set", { name, version, value }, signal),
      watch: (name: string, signal: AbortSignal) => watchCoreDocument(path, coreId, name, signal),
    }),
    follow: (signal: AbortSignal) => targetFollow(path, coreId, coreId, undefined, signal),
    observe: (address, signal, onRoute, options) =>
      observeCore(
        path,
        coreId,
        address,
        signal,
        onRoute && ((instance) => onRoute({ ...instance, socket: path, coreId, address })),
        options,
      ),
    terminal: (address: string, signal: AbortSignal) =>
      readCoreTerminal(path, coreId, address, signal),
    run: (request: CoreRunRequest, signal: AbortSignal) =>
      runCoreTerminal(path, coreId, request, signal),
    kill: (address: string, signal: AbortSignal) => killCoreTerminal(path, coreId, address, signal),
    label: (address: string, labels: Readonly<Record<string, string>>, signal: AbortSignal) =>
      labelCoreTerminal(path, coreId, address, labels, signal),
    screen: (address: string, signal: AbortSignal, lines?: number) =>
      readCoreScreen(path, coreId, address, signal, lines),
    openActive: (address: string, grid: CoreGrid, signal: AbortSignal) =>
      openActiveCore(path, coreId, address, grid, signal),
    input: (address, input, signal) => sendCoreInput(path, coreId, address, input, signal),
  };
}

/**
 * 远端机器的会话：所有终端地址在本层加回 `machine/` 前缀再交给 core，读目录和事件再还原。
 * 文档读写带 `on`；文档订阅在 0.1.x 不支持远端，省略后调用方退回轮询。
 */
function machineSession(
  path: string,
  localCoreId: string,
  machine: z.infer<typeof coreMachineSchema>,
  terminals: readonly unknown[],
): CoreSession {
  const prefix = `${machine.name}/`;
  const address = (terminal: string) => `${prefix}${terminal}`;
  return {
    coreId: machine.id,
    name: machine.name,
    machine: {
      ...machine,
      sourceCoreId: localCoreId,
      exec: (request, signal) =>
        execCoreProgram(path, localCoreId, { ...request, on: machine.name }, signal),
    },
    directory: { terminals },
    documents: (signal: AbortSignal) => ({
      async read(name: string) {
        const reply = await callCoreDocument(
          path,
          localCoreId,
          "doc.get",
          { name, on: machine.name },
          signal,
        );
        if (reply.kind !== "result") throw new CoreProtocolError("Invalid document read reply.");
        return reply.value;
      },
      write: (name: string, version: number, value: object) =>
        callCoreDocument(
          path,
          localCoreId,
          "doc.set",
          { name, version, value, on: machine.name },
          signal,
        ),
    }),
    follow: (signal: AbortSignal) => targetFollow(path, localCoreId, machine.id, prefix, signal),
    observe: (terminal, signal, onRoute, options) =>
      observeCore(
        path,
        localCoreId,
        address(terminal),
        signal,
        onRoute &&
          ((instance) =>
            onRoute({
              ...instance,
              socket: path,
              coreId: machine.id,
              address: terminal,
              machine: { hostCoreId: localCoreId, name: machine.name },
            })),
        options,
      ),
    terminal: (terminal: string, signal: AbortSignal) =>
      readCoreTerminal(path, localCoreId, address(terminal), signal),
    async run(request: CoreRunRequest, signal: AbortSignal) {
      const opened = await runCoreTerminal(
        path,
        localCoreId,
        { ...request, on: machine.name },
        signal,
      );
      if (!opened.startsWith(prefix))
        throw new CoreProtocolError("Machine terminal address is unexpected.");
      return opened.slice(prefix.length);
    },
    kill: (terminal: string, signal: AbortSignal) =>
      killCoreTerminal(path, localCoreId, address(terminal), signal),
    label: (terminal: string, labels: Readonly<Record<string, string>>, signal: AbortSignal) =>
      labelCoreTerminal(path, localCoreId, address(terminal), labels, signal),
    screen: (terminal: string, signal: AbortSignal, lines?: number) =>
      readCoreScreen(path, localCoreId, address(terminal), signal, lines),
    openActive: (terminal: string, grid: CoreGrid, signal: AbortSignal) =>
      openActiveCore(path, localCoreId, address(terminal), grid, signal),
    input: (terminal, input, signal) =>
      sendCoreInput(path, localCoreId, address(terminal), input, signal),
  };
}
