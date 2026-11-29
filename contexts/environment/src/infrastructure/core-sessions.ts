import {
  callCoreDocument,
  type CoreRunRequest,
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

import { coreDisplayName } from "../contract.ts";

export { CoreInputUnavailable } from "@sigo/hc-rpc";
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
  /** 文档变化通知：订阅成功和 core 补发快照时先给一次，之后每次写入再给一次；只带通知，不带内容。 */
  watch(name: string, signal: AbortSignal): AsyncGenerator<void>;
}

/** 一个可达 core 的会话入口：目录快照、文档、只读观察和接管。 */
export interface CoreSession {
  readonly coreId: string;
  /** 展示名（socket 文件名），见 `coreDisplayName`。 */
  readonly name: string;
  readonly directory: unknown;
  documents(signal: AbortSignal): CoreDocuments;
  observe(address: string, signal: AbortSignal): ReturnType<typeof observeCore>;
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
  /** 终端当前屏幕的文字；终端不存在时为 undefined。 */
  screen(address: string, signal: AbortSignal): Promise<string | undefined>;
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

  /** 订阅一个 socket 上 core 的事实变化。 */
  async follow(path: string, signal: AbortSignal): Promise<CoreFeed> {
    const { coreId, messages } = await subscribeCore(path, signal);
    return {
      coreId,
      messages,
      terminal: (address: string, signal: AbortSignal) =>
        readCoreTerminal(path, coreId, address, signal),
    };
  }

  /** `finished`：目录里连已结束的终端一起列出（终端目录投影用，见 `readCoreDirectory`）。 */
  async list(signal?: AbortSignal, options?: { finished?: boolean }): Promise<CoreSession[]> {
    const results = await Promise.allSettled(
      [...new Set(await this.#paths())].map(async (path): Promise<CoreSession> => {
        const { coreId, directory } = await readCoreDirectory(path, signal, options);
        return {
          coreId,
          name: coreDisplayName(path),
          directory,
          documents: (signal: AbortSignal) => ({
            async read(name: string) {
              const reply = await callCoreDocument(path, coreId, "doc.get", { name }, signal);
              if (reply.kind !== "result") throw new Error("Invalid document read reply.");
              return reply.value;
            },
            write: (name: string, version: number, value: object) =>
              callCoreDocument(path, coreId, "doc.set", { name, version, value }, signal),
            watch: (name: string, signal: AbortSignal) =>
              watchCoreDocument(path, coreId, name, signal),
          }),
          observe: (address: string, signal: AbortSignal) =>
            observeCore(path, coreId, address, signal),
          terminal: (address: string, signal: AbortSignal) =>
            readCoreTerminal(path, coreId, address, signal),
          run: (request: CoreRunRequest, signal: AbortSignal) =>
            runCoreTerminal(path, coreId, request, signal),
          kill: (address: string, signal: AbortSignal) =>
            killCoreTerminal(path, coreId, address, signal),
          label: (address: string, labels: Readonly<Record<string, string>>, signal: AbortSignal) =>
            labelCoreTerminal(path, coreId, address, labels, signal),
          screen: (address: string, signal: AbortSignal) =>
            readCoreScreen(path, coreId, address, signal),
          openActive: (address: string, grid: CoreGrid, signal: AbortSignal) =>
            openActiveCore(path, coreId, address, grid, signal),
          input: (address, input, signal) => sendCoreInput(path, coreId, address, input, signal),
        };
      }),
    );
    signal?.throwIfAborted();
    const sessions = results.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    if (!sessions.length) throw new Error("No core is available.");
    const ids = sessions.map(({ coreId }) => coreId);
    if (new Set(ids).size !== ids.length) throw new Error("Ambiguous core identity.");
    return sessions;
  }

  async find(coreId: string, signal: AbortSignal): Promise<CoreSession | undefined> {
    const sessions = await this.list(signal);
    return sessions.find((session) => session.coreId === coreId);
  }
}
