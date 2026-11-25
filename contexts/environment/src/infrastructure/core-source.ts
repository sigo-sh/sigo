import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { CoreSessions } from "./core-sessions.ts";
import { loadEnvironmentId } from "./environment-identity.ts";
import { scanLocalCoreSockets } from "./local-core-sockets.ts";

// core 来源：工作台、桌面托管的 Companion 和命令行 Companion 都从这里取 core socket。
// 顺序是显式 HC_SOCKET → 状态目录里保存的选择 → 本机扫描。保存的 core 不在时不回退到扫描，
// 由调用方报告「不可达」并让用户改选。

/** core socket 从哪来：explicit 是 HC_SOCKET（或调用方固定的列表），selected 是保存的选择，scanned 是本机扫描。 */
export interface CoreSource {
  kind: "explicit" | "selected" | "scanned";
  sockets: string[];
}

/** 一次可达性检查：reachable 时给出各 core 的 coreId。 */
export type CoreReport =
  | { source: CoreSource; state: "reachable"; coreIds: string[] }
  | { source: CoreSource; state: "unreachable" };

const MAX_SOCKET_PATH = 4096;

function assertSocketPath(socket: string, name: string) {
  if (!socket || socket.length > MAX_SOCKET_PATH || !isAbsolute(socket))
    throw new Error(`${name} must be an absolute socket path.`);
}

function openSelectionDatabase(directory: string): DatabaseSync {
  loadEnvironmentId(directory);
  const database = new DatabaseSync(join(directory, "environment.sqlite"));
  database.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS core_selection (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      socket TEXT NOT NULL, selected_at INTEGER NOT NULL
    );
  `);
  return database;
}

/** 保存用户选的 core（桌面「更改」「换一个 socket」）；socket 必须是绝对路径。 */
export function saveCoreSelection(directory: string, socket: string): void {
  assertSocketPath(socket, "The selected core");
  const database = openSelectionDatabase(directory);
  try {
    database
      .prepare("INSERT OR REPLACE INTO core_selection VALUES (1, ?, ?)")
      .run(socket, Date.now());
  } finally {
    database.close();
  }
}

/** 保存的 core socket；没选过时返回 undefined。读回的值仍按外部输入校验。 */
export function loadCoreSelection(directory: string): string | undefined {
  const database = openSelectionDatabase(directory);
  try {
    const socket = database
      .prepare("SELECT socket FROM core_selection WHERE singleton = 1")
      .get()?.socket;
    if (socket === undefined) return undefined;
    if (typeof socket !== "string") throw new Error("Invalid core selection.");
    assertSocketPath(socket, "The saved core selection");
    return socket;
  } finally {
    database.close();
  }
}

/** 按「HC_SOCKET → 保存的选择 → 本机扫描」取这一刻的 core 来源。HC_SOCKET 不是绝对路径时抛错。 */
export async function resolveCoreSource(directory: string): Promise<CoreSource> {
  const explicit = process.env.HC_SOCKET;
  if (explicit) {
    assertSocketPath(explicit, "HC_SOCKET");
    return { kind: "explicit", sockets: [explicit] };
  }
  const selected = loadCoreSelection(directory);
  if (selected) return { kind: "selected", sockets: [selected] };
  return { kind: "scanned", sockets: await scanLocalCoreSockets() };
}

/** 给 `CoreSessions` 用的 socket 来源：每次连接前重新解析，换了选择后下一次连接即生效。 */
export function coreSocketSource(directory: string): () => Promise<string[]> {
  return async () => (await resolveCoreSource(directory)).sockets;
}

/** 检查来源里的 core 是否可达。连不上任何一个时报告 unreachable，不改用别的来源。 */
export async function reportCores(source: CoreSource, signal?: AbortSignal): Promise<CoreReport> {
  try {
    const sessions = await new CoreSessions(source.sockets).list(signal);
    return { source, state: "reachable", coreIds: sessions.map(({ coreId }) => coreId) };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { source, state: "unreachable" };
  }
}

/** 本机扫描到的一个 core：连得上时带 coreId 和终端数。 */
export type CoreCandidate =
  | { socket: string; state: "reachable"; coreId: string; terminals: number }
  | { socket: string; state: "unreachable" };

function countTerminals(directory: unknown): number {
  if (typeof directory !== "object" || directory === null || !("terminals" in directory)) return 0;
  return Array.isArray(directory.terminals) ? directory.terminals.length : 0;
}

/** 「更改」「换一个 socket」里列出的候选：本机扫描结果，逐个探测是否可达。 */
export async function listCoreCandidates(signal?: AbortSignal): Promise<CoreCandidate[]> {
  const sockets = await scanLocalCoreSockets();
  return Promise.all(
    sockets.map(async (socket): Promise<CoreCandidate> => {
      try {
        const [session] = await new CoreSessions([socket]).list(signal);
        if (!session) return { socket, state: "unreachable" };
        return {
          socket,
          state: "reachable",
          coreId: session.coreId,
          terminals: countTerminals(session.directory),
        };
      } catch (error) {
        if (signal?.aborted) throw error;
        return { socket, state: "unreachable" };
      }
    }),
  );
}
