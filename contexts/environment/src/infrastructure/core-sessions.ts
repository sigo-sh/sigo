import {
  callCoreDocument,
  observeCore,
  openActiveCore,
  readCoreDirectory,
} from "@herdbeat/hc-rpc";

export class CoreSessions {
  readonly #paths: () => readonly string[] | Promise<readonly string[]>;

  constructor(paths: readonly string[] | (() => Promise<readonly string[]>)) {
    if (typeof paths === "function") this.#paths = paths;
    else {
      const configured = [...paths];
      this.#paths = () => configured;
    }
  }

  async list(signal?: AbortSignal) {
    const results = await Promise.allSettled(
      [...new Set(await this.#paths())].map(async (path) => {
        const { coreId, directory } = await readCoreDirectory(path, signal);
        return {
          coreId,
          directory,
          documents: (signal: AbortSignal) => ({
            async read(name: string) {
              const reply = await callCoreDocument(
                path,
                coreId,
                "doc.get",
                { name },
                signal,
              );
              if (reply.kind !== "result")
                throw new Error("Invalid document read reply.");
              return reply.value;
            },
            write: (name: string, version: number, value: object) =>
              callCoreDocument(
                path,
                coreId,
                "doc.set",
                { name, version, value },
                signal,
              ),
          }),
          observe: (address: string, signal: AbortSignal) =>
            observeCore(path, coreId, address, signal),
          openActive: (
            address: string,
            grid: { cols: number; rows: number },
            signal: AbortSignal,
          ) => openActiveCore(path, coreId, address, grid, signal),
        };
      }),
    );
    signal?.throwIfAborted();
    const sessions = results.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    if (!sessions.length) throw new Error("No core is available.");
    const ids = sessions.map(({ coreId }) => coreId);
    if (new Set(ids).size !== ids.length)
      throw new Error("Ambiguous core identity.");
    return sessions;
  }

  async find(coreId: string, signal: AbortSignal) {
    const sessions = await this.list(signal);
    return sessions.find((session) => session.coreId === coreId);
  }
}
