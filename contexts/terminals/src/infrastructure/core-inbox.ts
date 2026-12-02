import type { CoreMachineTarget, CoreSessions } from "@sigo/environment/server";
import { z } from "zod";

import {
  compareInboxEntries,
  HERDR_SEEN_LABEL,
  inboxGroupOf,
  isAgentState,
  NO_INBOX_MARK,
  terminalSchema,
  type InboxEntry,
  type InboxEntryIdentity,
  type InboxRequest,
  type InboxResolution,
  type InboxTerminal,
  type TerminalInbox,
  type TerminalReference,
} from "../contract.ts";

/** core 线上的终端事实（`terminal.list`、`terminal.get`、事件快照共用同一形状）。 */
export const coreTerminalSchema: z.ZodType<CoreTerminal> = terminalSchema.extend({
  reported: z.boolean().default(false),
  labels: z.record(z.string(), z.string()).optional(),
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
  labels?: Record<string, string> | undefined;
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
  coreName?: string | undefined;
  terminals: Iterable<CoreTerminal>;
  /** 这一份共享布局中占有窗格的终端。 */
  placed?: ReadonlySet<string>;
  machine?: Pick<CoreMachineTarget, "name" | "host" | "sourceCoreId">;
}

/** 投影更新来源：区分历史快照恢复（初始/重连/missed）与确认的新增量事件。 */
export type InboxProjectionOrigin = "snapshot" | "event" | "missed";

export interface ProjectedInbox {
  inbox: TerminalInbox;
  /** 最近一次投影更新的来源；未提供时（简化单测或旧调用方）按实时事件处理。 */
  origin?: InboxProjectionOrigin;
  resolve(target: InboxRequest | TerminalReference): InboxResolution;
}

interface Answerable {
  blocked: boolean;
  createdAt: number | undefined;
  current: InboxRequest | null;
  /** Kept 终端丢了原有前台进程、正等 core 启动替代 shell：终端还在，但没有可回答的请求。 */
  waiting: boolean;
}

function seenTurnOf(terminal: CoreTerminal): number | null {
  const label = terminal.labels?.[HERDR_SEEN_LABEL];
  if (!label || !/^\d+$/.test(label)) return null;
  const seen = Number(label);
  return Number.isSafeInteger(seen) ? seen : null;
}

const seenWrites = new WeakMap<CoreSessions, Map<string, Promise<void>>>();

/** 同一终端串行核对并写入，避免 Sigo 并发请求用旧轮次覆盖新轮次。 */
export async function markAgentSeen(
  sessions: CoreSessions,
  environmentId: string,
  entry: InboxEntryIdentity,
  active: () => boolean,
  signal: AbortSignal,
): Promise<void> {
  let writes = seenWrites.get(sessions);
  if (!writes) {
    writes = new Map();
    seenWrites.set(sessions, writes);
  }
  const key = JSON.stringify([entry.reference.coreId, entry.reference.address]);
  function mark() {
    signal.throwIfAborted();
    return writeSeen(sessions, environmentId, entry, active, signal);
  }
  const pending = (writes.get(key) ?? Promise.resolve()).then(mark, mark);
  writes.set(key, pending);
  try {
    await pending;
  } finally {
    if (writes.get(key) === pending) writes.delete(key);
  }
}

/** 只确认客户端确实看见的完成轮次。请求和出错的已读另由通知处理。 */
async function writeSeen(
  sessions: CoreSessions,
  environmentId: string,
  entry: InboxEntryIdentity,
  active: () => boolean,
  signal: AbortSignal,
): Promise<void> {
  const { reference, createdAt, turn } = entry;
  if (reference.environmentId !== environmentId) return;
  const core = await sessions.find(reference.coreId, signal);
  const raw = await core?.terminal(reference.address, signal);
  if (!core || raw === undefined || !active()) return;
  const terminal = coreTerminalSchema.parse(raw);
  if (
    terminal.state !== "live" ||
    (terminal.created_ms ?? null) !== createdAt ||
    terminal.turn !== turn ||
    !terminal.status ||
    inboxGroupOf(
      isAgentState(terminal.status.state) ? terminal.status.state : null,
      turn,
      seenTurnOf(terminal),
    ) !== "done"
  )
    return;
  await core.label(reference.address, { [HERDR_SEEN_LABEL]: String(turn) }, signal);
}

function entryOf(
  reference: TerminalReference,
  terminal: CoreTerminal,
  parent: TerminalReference | null,
  detached: boolean,
): InboxEntry {
  const { status } = terminal;
  const state = status && isAgentState(status.state) ? status.state : null;
  const { created_ms: createdAt, status_ms: since, turn } = terminal;
  const seen = seenTurnOf(terminal);
  const group = inboxGroupOf(state, turn, seen);
  const request =
    state === "blocked" && createdAt !== undefined && since !== null
      ? { reference, createdAt, turn, blockedAt: since }
      : null;
  return {
    reference,
    createdAt: createdAt ?? null,
    group,
    state,
    title: status?.title || terminal.name || terminal.title || terminal.address,
    agent: status?.app?.trim() || null,
    kind: status?.kind ?? null,
    message: status?.msg ?? null,
    progress: status?.progress ?? null,
    since,
    turn,
    parent,
    ...(detached && { detached: true }),
    cwd: terminal.foreground?.cwd ?? null,
    request,
    mark: group === "idle" ? { ...NO_INBOX_MARK, read: true } : NO_INBOX_MARK,
  };
}

/**
 * 由 core 事实投影活着的 Agent 和它们的子终端。客户端用窗格归属排出可见列表；
 * 没有任何条目时降级为 live 终端列表。`resolve` 在同一份事实上核对请求是否仍有效；
 * 等待替代 shell 的 Kept 终端核对终端时仍算在（标记不因此丢失），核对请求时不可用。
 */
export function projectInbox(
  environmentId: string,
  cores: Iterable<CoreTerminals>,
  origin?: InboxProjectionOrigin,
): ProjectedInbox {
  const entries: InboxEntry[] = [];
  const live: InboxTerminal[] = [];
  const answerable = new Map<string, Map<string, Answerable>>();
  const targets = [...cores];
  for (const { coreId, terminals, placed, machine } of targets) {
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
      const parent = parentReference(
        reference,
        terminal.parent,
        targets,
        machine?.sourceCoreId ?? coreId,
      );
      const detached = placed !== undefined && !placed.has(terminal.address);
      const entry =
        terminal.reported || parent
          ? entryOf(reference, terminal, parent, detached || !terminal.status)
          : undefined;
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
    ...(origin !== undefined && { origin }),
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

function parentReference(
  reference: TerminalReference,
  parent: string | null,
  targets: readonly CoreTerminals[],
  sourceCoreId: string,
): TerminalReference | null {
  if (!parent) return null;
  const slash = parent.indexOf("/");
  if (slash < 0) return { ...reference, address: parent };
  const prefix = parent.slice(0, slash);
  const local = targets.find(({ coreId }) => coreId === sourceCoreId);
  const direct =
    prefix === local?.coreName
      ? local
      : targets.find(
          (target) =>
            target.coreId === prefix ||
            (target.machine?.sourceCoreId === sourceCoreId && target.machine.name === prefix),
        );
  const byHost = direct
    ? []
    : targets.filter(
        (target) => target.machine?.sourceCoreId === sourceCoreId && target.machine.host === prefix,
      );
  const coreId = direct?.coreId ?? (byHost.length === 1 ? byHost[0]?.coreId : undefined);
  return coreId ? { ...reference, coreId, address: parent.slice(slash + 1) } : null;
}

const coreListSchema = z.object({ terminals: z.array(coreTerminalSchema) });

/** 直接读一次 core 目录再投影；点开请求时用它做权威核对，不依赖订阅进度。 */
export async function readInbox(
  coreSessions: CoreSessions,
  environmentId: string,
  signal?: AbortSignal,
): Promise<ProjectedInbox> {
  const sessions = await coreSessions.list(signal, { refresh: true });
  return projectInbox(
    environmentId,
    sessions.map(({ coreId, directory }) => ({
      coreId,
      terminals: coreListSchema.parse(directory).terminals,
    })),
  );
}
