import { z } from "zod";

import { handoffSchema, type Handoff } from "./handoff.ts";
import { terminalReferenceSchema, type TerminalReference } from "./reference.ts";

/** core `status.state` 的五个词（OSC 7501）。 */
export const AGENT_STATES = ["idle", "working", "done", "blocked", "error"] as const;
export type AgentState = (typeof AGENT_STATES)[number];

export const HERDR_SEEN_LABEL = "herdr.seen";

/** Inbox 分组：等你处理、已完成、进行中、空闲，按此顺序展示。 */
export const INBOX_GROUPS = ["attention", "done", "active", "idle"] as const;
export type InboxGroup = (typeof INBOX_GROUPS)[number];

/**
 * 状态到分组的唯一映射（领域模型第 0 节）：blocked、error 归等你处理，working 归进行中，
 * 静止的 Agent 按当前轮次有无被看过区分已完成与空闲。没有共享标记时用本轮的上报状态。
 */
export function inboxGroupOf(
  state: AgentState | null,
  turn = 0,
  seen: number | null = null,
): InboxGroup {
  switch (state) {
    case "blocked":
    case "error":
      return "attention";
    case "working":
      return "active";
    case null:
      return "idle";
    default:
      return (seen === null ? state === "done" : turn > seen) ? "done" : "idle";
  }
}

export function isAgentState(value: string): value is AgentState {
  return (AGENT_STATES as readonly string[]).includes(value);
}

export const inboxRequestSchema: z.ZodObject<{
  reference: z.ZodObject<{
    environmentId: z.ZodString;
    coreId: z.ZodString;
    address: z.ZodString;
  }>;
  createdAt: z.ZodNumber;
  turn: z.ZodNumber;
  blockedAt: z.ZodNumber;
}> = z.object({
  reference: terminalReferenceSchema,
  createdAt: z.number().int().nonnegative(),
  turn: z.number().int().nonnegative(),
  blockedAt: z.number().int().nonnegative(),
});
/** 一次 blocked 请求的身份 `(coreId, address, created_ms, turn, status_ms)`。 */
export type InboxRequest = z.infer<typeof inboxRequestSchema>;

/**
 * Inbox 标记（环境持有，所有受信设备一致）。已读与稍后提醒按条目身份记：同一终端进入新 turn、换了状态，
 * 旧标记就不再算；静音按终端（地址 + 创建时间）记，终端结束后失效。
 */
export interface InboxMark {
  read: boolean;
  /** 稍后提醒的到点时间；到点前条目收进折叠行，到点后变回 null。 */
  snoozedUntil: number | null;
  /** 稍后提醒到点时请求仍有效：值是那次的到点时间，推送据此补推一次。 */
  remindedAt: number | null;
  muted: boolean;
}

/** 没有任何标记：投影产出的条目都从这里开始，由环境侧再套上标记。 */
export const NO_INBOX_MARK: InboxMark = Object.freeze({
  read: false,
  snoozedUntil: null,
  remindedAt: null,
  muted: false,
});

/** 一个已上报终端的 Inbox 条目；字段原样来自 core 的 `terminal.get`。 */
export interface InboxEntry {
  reference: TerminalReference;
  /** `created_ms`：终端的创建时间，区分同一地址上先后出现的终端；core 没给时为 null。 */
  createdAt: number | null;
  group: InboxGroup;
  /** `status.state`；已上报但状态被清空时为 null。 */
  state: AgentState | null;
  /** `status.title`，没有再依次用终端名、终端标题、地址。 */
  title: string;
  /** `status.app`：上报状态的 agent 类型（claude / codex / opencode），没上报时为 null。 */
  agent: string | null;
  /** `status.kind`（permission / question / auth，仅 blocked）。 */
  kind: string | null;
  /** `status.msg`：请求的问题文本。 */
  message: string | null;
  /** `status.progress`：0..100。 */
  progress: number | null;
  /** `status_ms`：进入当前状态的时间。 */
  since: number | null;
  turn: number;
  /** 启动它的父终端（helper 归到父条目下）。 */
  parent: TerminalReference | null;
  /** 没有占用共享布局中的窗格；只能作为另一个 Agent 的子条目展示。 */
  detached?: true | undefined;
  /** 前台程序的当前目录。 */
  cwd: string | null;
  /** 只有 blocked 条目带可核对的请求身份；身份不全时为 null。 */
  request: InboxRequest | null;
  mark: InboxMark;
}

/** 降级时可直接打开的 live 终端。 */
export interface InboxTerminal {
  reference: TerminalReference;
  title: string;
}

export interface TerminalInbox {
  entries: InboxEntry[];
  /** 环境里没有任何已上报终端时的降级：列出 live 终端；有条目时为 null。 */
  fallback: InboxTerminal[] | null;
  /** 接力条目：只有桌面托管的 Companion 在用户离开电脑后带上；Agent 投影本身不产出。 */
  handoff?: Handoff | undefined;
}

const text = z.string().max(64 * 1024);

const timestamp = z.number().int().nonnegative();

export const inboxMarkSchema: z.ZodType<InboxMark> = z.object({
  read: z.boolean(),
  snoozedUntil: timestamp.nullable(),
  remindedAt: timestamp.nullable(),
  muted: z.boolean(),
});

export const inboxEntrySchema: z.ZodType<InboxEntry> = z.object({
  reference: terminalReferenceSchema,
  createdAt: timestamp.nullable(),
  group: z.enum(INBOX_GROUPS),
  state: z.enum(AGENT_STATES).nullable(),
  title: text,
  // 旧版环境不带这个字段：按没上报处理。
  agent: text.nullable().default(null),
  kind: text.nullable(),
  message: text.nullable(),
  progress: z.number().int().min(0).max(255).nullable(),
  since: z.number().int().nonnegative().nullable(),
  turn: z.number().int().nonnegative(),
  parent: terminalReferenceSchema.nullable(),
  detached: z.literal(true).optional(),
  cwd: text.nullable(),
  request: inboxRequestSchema.nullable(),
  mark: inboxMarkSchema,
});

/**
 * 条目身份：终端（地址 + 创建时间）× turn × 状态 × 进入状态的时间。blocked 时它就是请求身份
 * `(coreId, address, created_ms, turn, status_ms)`；已读、稍后提醒按它记。
 */
export interface InboxEntryIdentity {
  reference: TerminalReference;
  createdAt: number | null;
  turn: number;
  state: AgentState | null;
  since: number | null;
}

export const inboxEntryIdentitySchema: z.ZodType<InboxEntryIdentity> = z.object({
  reference: terminalReferenceSchema,
  createdAt: timestamp.nullable(),
  turn: timestamp,
  state: z.enum(AGENT_STATES).nullable(),
  since: timestamp.nullable(),
});

export function inboxEntryIdentity({
  reference,
  createdAt,
  turn,
  state,
  since,
}: InboxEntryIdentity): InboxEntryIdentity {
  return { reference, createdAt, turn, state, since };
}

/** 终端保持在前台时，同一轮只确认一次。 */
export function viewedTurnKey({ reference, createdAt, turn }: InboxEntryIdentity): string {
  return JSON.stringify([referenceKey(reference), createdAt, turn]);
}

/** 一次请求对应的条目身份（点开提醒核对为 current 时记已读用）。 */
export function requestIdentity(request: InboxRequest): InboxEntryIdentity {
  return {
    reference: request.reference,
    createdAt: request.createdAt,
    turn: request.turn,
    state: "blocked",
    since: request.blockedAt,
  };
}

/** 两个请求身份是否同一项请求（同一终端、同一创建时间、同一 turn、同一次进入 blocked）。 */
export function sameInboxRequest(a: InboxRequest, b: InboxRequest): boolean {
  return (
    a.reference.environmentId === b.reference.environmentId &&
    a.reference.coreId === b.reference.coreId &&
    a.reference.address === b.reference.address &&
    a.createdAt === b.createdAt &&
    a.turn === b.turn &&
    a.blockedAt === b.blockedAt
  );
}

/** 用户对一个条目做的标记操作：已读、1 小时后提醒、静音这个终端、取消静音。 */
export const INBOX_MARK_ACTIONS = ["read", "snooze", "mute", "unmute"] as const;
export type InboxMarkAction = (typeof INBOX_MARK_ACTIONS)[number];

export const inboxMarkRequestSchema: z.ZodType<{
  action: InboxMarkAction;
  entry: InboxEntryIdentity;
}> = z.object({
  action: z.enum(INBOX_MARK_ACTIONS),
  entry: inboxEntryIdentitySchema,
});
export type InboxMarkRequest = z.infer<typeof inboxMarkRequestSchema>;

/** 稍后提醒中的条目从分组里拿出来，收进折叠行；其余照常分组。 */
export function partitionSnoozed(entries: readonly InboxEntry[]): {
  entries: InboxEntry[];
  snoozed: InboxEntry[];
} {
  return {
    entries: entries.filter(({ mark }) => mark.snoozedUntil === null),
    snoozed: entries.filter(({ mark }) => mark.snoozedUntil !== null).sort(compareInboxEntries),
  };
}

export const terminalInboxSchema: z.ZodType<TerminalInbox> = z.object({
  entries: z.array(inboxEntrySchema),
  fallback: z.array(z.object({ reference: terminalReferenceSchema, title: text })).nullable(),
  handoff: handoffSchema.optional(),
});

/**
 * Inbox 流（NDJSON）：首帧 `snapshot`，之后按条目增量；降级状态或 core 重连时整体换成新 `snapshot`。
 */
export type InboxEvent =
  | { kind: "snapshot"; inbox: TerminalInbox }
  | { kind: "entry"; entry: InboxEntry }
  | { kind: "removed"; reference: TerminalReference };

export const inboxEventSchema: z.ZodType<InboxEvent> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("snapshot"), inbox: terminalInboxSchema }),
  z.object({ kind: z.literal("entry"), entry: inboxEntrySchema }),
  z.object({ kind: z.literal("removed"), reference: terminalReferenceSchema }),
]);

function referenceKey({ environmentId, coreId, address }: TerminalReference): string {
  return JSON.stringify([environmentId, coreId, address]);
}

/** 分组顺序优先，组内按进入当前状态的时间由新到旧，再按地址。 */
export function compareInboxEntries(a: InboxEntry, b: InboxEntry): number {
  return (
    INBOX_GROUPS.indexOf(a.group) - INBOX_GROUPS.indexOf(b.group) ||
    (b.since ?? 0) - (a.since ?? 0) ||
    (b.createdAt ?? 0) - (a.createdAt ?? 0) ||
    referenceKey(a.reference).localeCompare(referenceKey(b.reference))
  );
}

/**
 * 两份 Inbox 之间的增量；任一侧处于降级或接力条目变了时整体发新快照（接力只随快照下发，
 * 不认识它的旧客户端照常解析）。
 */
export function diffInbox(previous: TerminalInbox, next: TerminalInbox): InboxEvent[] {
  if (JSON.stringify(previous.handoff) !== JSON.stringify(next.handoff))
    return [{ kind: "snapshot", inbox: next }];
  if (previous.fallback || next.fallback) {
    return JSON.stringify(previous) === JSON.stringify(next)
      ? []
      : [{ kind: "snapshot", inbox: next }];
  }
  const before = new Map(previous.entries.map((entry) => [referenceKey(entry.reference), entry]));
  const events: InboxEvent[] = [];
  for (const entry of next.entries) {
    const key = referenceKey(entry.reference);
    const old = before.get(key);
    before.delete(key);
    if (!old || JSON.stringify(old) !== JSON.stringify(entry))
      events.push({ kind: "entry", entry });
  }
  for (const { reference } of before.values()) events.push({ kind: "removed", reference });
  return events;
}

/** 客户端按流事件更新本地 Inbox；首帧之前收到增量视为协议错误。 */
export function applyInboxEvent(
  inbox: TerminalInbox | undefined,
  event: InboxEvent,
): TerminalInbox {
  if (event.kind === "snapshot") return event.inbox;
  if (!inbox) throw new Error("Inbox event before snapshot.");
  const key = referenceKey(event.kind === "entry" ? event.entry.reference : event.reference);
  const entries = inbox.entries.filter((entry) => referenceKey(entry.reference) !== key);
  if (event.kind === "entry") entries.push(event.entry);
  entries.sort(compareInboxEntries);
  return {
    entries,
    fallback: entries.length ? null : inbox.fallback,
    ...(inbox.handoff && { handoff: inbox.handoff }),
  };
}

const MAX_INBOX_EVENT_LENGTH = 4 * 1024 * 1024;

/** 逐行解析 Inbox 流；单行超限、半行结束都失败，不跳过继续。 */
export async function* readInboxEvents(
  chunks: AsyncIterable<string>,
): AsyncGenerator<InboxEvent, void, unknown> {
  let pending = "";
  for await (const chunk of chunks) {
    pending += chunk;
    let start = 0;
    for (let end = pending.indexOf("\n"); end !== -1; end = pending.indexOf("\n", start)) {
      if (end - start > MAX_INBOX_EVENT_LENGTH) throw new Error("Inbox event exceeds limit.");
      yield inboxEventSchema.parse(JSON.parse(pending.slice(start, end)));
      start = end + 1;
    }
    pending = pending.slice(start);
    if (pending.length > MAX_INBOX_EVENT_LENGTH) throw new Error("Inbox event exceeds limit.");
  }
  if (pending) throw new Error("Incomplete inbox event.");
}

export const inboxResolutionSchema: z.ZodDiscriminatedUnion<
  [
    z.ZodObject<{
      status: z.ZodLiteral<"current">;
      reference: z.ZodObject<{
        environmentId: z.ZodString;
        coreId: z.ZodString;
        address: z.ZodString;
      }>;
    }>,
    z.ZodObject<{
      status: z.ZodEnum<{
        handled: "handled";
        superseded: "superseded";
        unverifiable: "unverifiable";
        terminal_unavailable: "terminal_unavailable";
        core_unavailable: "core_unavailable";
      }>;
    }>,
  ],
  "status"
> = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("current"),
    reference: terminalReferenceSchema,
  }),
  z.object({
    status: z.enum([
      "handled",
      "superseded",
      "unverifiable",
      "terminal_unavailable",
      "core_unavailable",
    ]),
  }),
]);
export type InboxResolution = z.infer<typeof inboxResolutionSchema>;
