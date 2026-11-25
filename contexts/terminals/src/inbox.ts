import { z } from "zod";

import { terminalReferenceSchema, type TerminalReference } from "./reference.ts";

/** core `status.state` 的五个词（OSC 7501）。 */
export const AGENT_STATES = ["idle", "working", "done", "blocked", "error"] as const;
export type AgentState = (typeof AGENT_STATES)[number];

/** Inbox 分组：等你处理、进行中、已完成、空闲，按此顺序展示。 */
export const INBOX_GROUPS = ["attention", "active", "done", "idle"] as const;
export type InboxGroup = (typeof INBOX_GROUPS)[number];

/**
 * 状态到分组的唯一映射（领域模型第 0 节）：blocked、error 归等你处理，working 归进行中，
 * done 归已完成，idle 与已上报但状态被清空（null）的归空闲。各端只按分组渲染，不自行映射。
 */
export function inboxGroupOf(state: AgentState | null): InboxGroup {
  switch (state) {
    case "blocked":
    case "error":
      return "attention";
    case "working":
      return "active";
    case "done":
      return "done";
    default:
      return "idle";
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

/** 一个已上报终端的 Inbox 条目；字段原样来自 core 的 `terminal.get`。 */
export interface InboxEntry {
  reference: TerminalReference;
  group: InboxGroup;
  /** `status.state`；已上报但状态被清空时为 null。 */
  state: AgentState | null;
  /** `status.title`，没有再依次用终端名、终端标题、地址。 */
  title: string;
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
  /** 前台程序的当前目录。 */
  cwd: string | null;
  /** 只有 blocked 条目带可核对的请求身份；身份不全时为 null。 */
  request: InboxRequest | null;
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
}

const text = z.string().max(64 * 1024);

export const inboxEntrySchema: z.ZodType<InboxEntry> = z.object({
  reference: terminalReferenceSchema,
  group: z.enum(INBOX_GROUPS),
  state: z.enum(AGENT_STATES).nullable(),
  title: text,
  kind: text.nullable(),
  message: text.nullable(),
  progress: z.number().int().min(0).max(255).nullable(),
  since: z.number().int().nonnegative().nullable(),
  turn: z.number().int().nonnegative(),
  parent: terminalReferenceSchema.nullable(),
  cwd: text.nullable(),
  request: inboxRequestSchema.nullable(),
});

export const terminalInboxSchema: z.ZodType<TerminalInbox> = z.object({
  entries: z.array(inboxEntrySchema),
  fallback: z.array(z.object({ reference: terminalReferenceSchema, title: text })).nullable(),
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
    referenceKey(a.reference).localeCompare(referenceKey(b.reference))
  );
}

/** 两份 Inbox 之间的增量；任一侧处于降级时整体发新快照。 */
export function diffInbox(previous: TerminalInbox, next: TerminalInbox): InboxEvent[] {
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
  return { entries, fallback: entries.length ? null : inbox.fallback };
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
