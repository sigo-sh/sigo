import type { CoreSessions } from "@sigo/environment/server";
import { z } from "zod";

import {
  compareInboxEntries,
  inboxGroupOf,
  isAgentState,
  NO_INBOX_MARK,
  terminalSchema,
  type InboxEntry,
  type InboxRequest,
  type InboxResolution,
  type InboxTerminal,
  type TerminalInbox,
  type TerminalReference,
} from "../contract.ts";

/** core 线上的终端事实（`terminal.list`、`terminal.get`、事件快照共用同一形状）。 */
export const coreTerminalSchema: z.ZodType<CoreTerminal> = terminalSchema.extend({
  reported: z.boolean().default(false),
  status: z
    .object({
      state: z.string(),
      app: z.string().optional(),
      kind: z.string().nullish(),
      msg: z.string().optional(),
      title: z.string().optional(),
      progress: z.number().int().nonnegative().nullish(),
    })
    .nullish()
    .transform((status) => status ?? null),
  created_ms: z.number().int().nonnegative().optional(),
  status_ms: z
    .number()
    .int()
    .nonnegative()
    .nullish()
    .transform((value) => value ?? null),
  turn: z.number().int().nonnegative().default(0),
  parent: z
    .string()
    .nullish()
    .transform((value) => value || null),
  foreground: z
    .object({ cwd: z.string().optional() })
    .nullish()
    .transform((value) => value ?? null),
});

export interface CoreTerminal {
  address: string;
  name: string | null;
  title: string;
  state: "live" | "finished";
  /** 目录/事实里的当前目录；live 优先用 foreground.cwd，已结束终端退回它（SIGO-195 review C3）。 */
  cwd?: string | undefined;
  reported: boolean;
  status: {
    state: string;
    app?: string | undefined;
    kind?: string | null | undefined;
    msg?: string | undefined;
    title?: string | undefined;
    progress?: number | null | undefined;
  } | null;
  created_ms?: number | undefined;
  status_ms: number | null;
  turn: number;
  parent: string | null;
  foreground: { cwd?: string | undefined } | null;
}

/** 一个 core 当前的终端事实。 */
export interface CoreTerminals {
  coreId: string;
  terminals: Iterable<CoreTerminal>;
}

export interface ProjectedInbox {
  inbox: TerminalInbox;
  resolve(target: InboxRequest | TerminalReference): InboxResolution;
}

interface Answerable {
  blocked: boolean;
  createdAt: number | undefined;
  current: InboxRequest | null;
  /** Kept 终端丢了原有前台进程、正等 core 启动替代 shell：终端还在，但没有可回答的请求。 */
  waiting: boolean;
}

function entryOf(reference: TerminalReference, terminal: CoreTerminal): InboxEntry {
  const { status } = terminal;
  const state = status && isAgentState(status.state) ? status.state : null;
  const { created_ms: createdAt, status_ms: since, turn } = terminal;
  const request =
    state === "blocked" && createdAt !== undefined && since !== null
      ? { reference, createdAt, turn, blockedAt: since }
      : null;
  return {
    reference,
    createdAt: createdAt ?? null,
    group: inboxGroupOf(state),
    state,
    title: status?.title || terminal.name || terminal.title || terminal.address,
    agent: status?.app?.trim() || null,
    kind: status?.kind ?? null,
    message: status?.msg ?? null,
    progress: status?.progress ?? null,
    since,
    turn,
    parent: terminal.parent ? { ...reference, address: terminal.parent } : null,
    cwd: terminal.foreground?.cwd ?? null,
    request,
    mark: NO_INBOX_MARK,
  };
}

/**
 * 由 core 事实投影出 Inbox：上报过 OSC 7501 的 live 终端各一条，没上报的不进；
 * 一条都没有时降级为 live 终端列表。`resolve` 在同一份事实上核对请求是否仍有效；
 * 等待替代 shell 的 Kept 终端核对终端时仍算在（标记不因此丢失），核对请求时不可用。
 */
export function projectInbox(
  environmentId: string,
  cores: Iterable<CoreTerminals>,
): ProjectedInbox {
  const entries: InboxEntry[] = [];
  const live: InboxTerminal[] = [];
  const answerable = new Map<string, Map<string, Answerable>>();
  for (const { coreId, terminals } of cores) {
    if (answerable.has(coreId)) continue;
    const byAddress = new Map<string, Answerable>();
    answerable.set(coreId, byAddress);
    for (const terminal of terminals) {
      if (terminal.state !== "live") continue;
      // Kept 终端丢失原有前台进程后，等待 core 启动替代 shell：不进 Inbox，但终端仍在。
      if (!terminal.foreground) {
        byAddress.set(terminal.address, {
          blocked: false,
          createdAt: terminal.created_ms,
          current: null,
          waiting: true,
        });
        continue;
      }
      const reference = { environmentId, coreId, address: terminal.address };
      live.push({ reference, title: terminal.name || terminal.title || terminal.address });
      const entry = terminal.reported ? entryOf(reference, terminal) : undefined;
      byAddress.set(terminal.address, {
        blocked: entry?.state === "blocked",
        createdAt: terminal.created_ms,
        current: entry?.request ?? null,
        waiting: false,
      });
      if (entry) entries.push(entry);
    }
  }
  entries.sort(compareInboxEntries);
  return {
    inbox: { entries, fallback: entries.length ? null : live },
    resolve(target) {
      const request = "reference" in target ? target : undefined;
      const reference = "reference" in target ? target.reference : target;
      if (reference.environmentId !== environmentId) return { status: "terminal_unavailable" };
      const terminals = answerable.get(reference.coreId);
      if (!terminals) return { status: "core_unavailable" };
      const terminal = terminals.get(reference.address);
      if (
        !terminal ||
        (request &&
          (terminal.waiting ||
            (terminal.createdAt !== undefined && terminal.createdAt !== request.createdAt)))
      )
        return { status: "terminal_unavailable" };
      if (!terminal.blocked) return { status: "handled" };
      if (!request) return { status: "current", reference };
      const { current } = terminal;
      if (!current) return { status: "unverifiable" };
      return current.turn === request.turn && current.blockedAt === request.blockedAt
        ? { status: "current", reference }
        : { status: "superseded" };
    },
  };
}

const coreListSchema = z.object({ terminals: z.array(coreTerminalSchema) });

/** 直接读一次 core 目录再投影；点开请求时用它做权威核对，不依赖订阅进度。 */
export async function readInbox(
  coreSessions: CoreSessions,
  environmentId: string,
  signal?: AbortSignal,
): Promise<ProjectedInbox> {
  const sessions = await coreSessions.list(signal);
  return projectInbox(
    environmentId,
    sessions.map(({ coreId, directory }) => ({
      coreId,
      terminals: coreListSchema.parse(directory).terminals,
    })),
  );
}
