import {
  callCoreDocument,
  type Grid,
  observeCore,
  openActiveCore,
  readCoreDirectory,
} from "@herdbeat/hc-rpc";

/** PTY 尺寸，直接沿用 hc-rpc 的线上形状。 */
export type CoreGrid = Grid;

/** 一个 core 上的共享文档读写，返回值沿用 hc-rpc 的线上回复形状。 */
export interface CoreDocuments {
  read(name: string): Promise<unknown>;
  write(name: string, version: number, value: object): ReturnType<typeof callCoreDocument>;
}

/** 一个可达 core 的会话入口：目录快照、文档、只读观察和接管。 */
export interface CoreSession {
  readonly coreId: string;
  readonly directory: unknown;
  documents(signal: AbortSignal): CoreDocuments;
  observe(address: string, signal: AbortSignal): ReturnType<typeof observeCore>;
  openActive(
    address: string,
    grid: CoreGrid,
    signal: AbortSignal,
  ): ReturnType<typeof openActiveCore>;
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

  async list(signal?: AbortSignal): Promise<CoreSession[]> {
    const results = await Promise.allSettled(
      [...new Set(await this.#paths())].map(async (path): Promise<CoreSession> => {
        const { coreId, directory } = await readCoreDirectory(path, signal);
        return {
          coreId,
          directory,
          documents: (signal: AbortSignal) => ({
            async read(name: string) {
              const reply = await callCoreDocument(path, coreId, "doc.get", { name }, signal);
              if (reply.kind !== "result") throw new Error("Invalid document read reply.");
              return reply.value;
            },
            write: (name: string, version: number, value: object) =>
              callCoreDocument(path, coreId, "doc.set", { name, version, value }, signal),
          }),
          observe: (address: string, signal: AbortSignal) =>
            observeCore(path, coreId, address, signal),
          openActive: (address: string, grid: CoreGrid, signal: AbortSignal) =>
            openActiveCore(path, coreId, address, grid, signal),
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
