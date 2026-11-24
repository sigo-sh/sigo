import { z } from "zod";

export const MAX_TERMINAL_INPUT_BYTES = 2304;

const referencePart = z.string().min(1).max(256);

export const terminalReferenceSchema = z.object({
  environmentId: referencePart,
  coreId: referencePart,
  address: referencePart,
});
export type TerminalReference = z.infer<typeof terminalReferenceSchema>;

export const terminalSchema = z.object({
  address: referencePart,
  name: z.string().nullable().default(null),
  title: z.string().default(""),
  state: z.enum(["live", "finished"]),
});

export const coreDirectorySchema = z.object({
  coreId: referencePart,
  terminals: z.array(terminalSchema),
});

export const terminalDirectorySchema = z.object({
  environmentId: referencePart,
  cores: z.array(coreDirectorySchema),
});

export type TerminalDirectory = z.infer<typeof terminalDirectorySchema>;

const gridSchema = z.object({
  cols: z.number().int().min(1).max(65535),
  rows: z.number().int().min(1).max(65535),
});

const controlVersionSchema = z.object({
  streamId: z.uuid(),
  generation: z.uuid(),
});
export type ControlVersion = z.infer<typeof controlVersionSchema>;
export type TerminalGrid = z.infer<typeof gridSchema>;

export const takeControlSchema = controlVersionSchema.extend({
  grid: gridSchema,
});
export const terminalCommandSchema = z.discriminatedUnion("kind", [
  gridSchema.extend({ kind: z.literal("resize") }),
  z.object({
    kind: z.literal("data"),
    data: z
      .base64()
      .min(4)
      .max(Math.ceil(MAX_TERMINAL_INPUT_BYTES / 3) * 4),
  }),
]);
export type TerminalCommand = z.infer<typeof terminalCommandSchema>;
export const terminalInputSchema = controlVersionSchema.extend({
  receipt: z.uuid(),
  command: terminalCommandSchema,
});
export const controlReceiptSchema = z.object({
  generation: z.uuid(),
  receipt: z.uuid(),
});
export type ControlReceipt = z.infer<typeof controlReceiptSchema>;

const terminalControlEventSchema = controlVersionSchema.extend({
  kind: z.literal("control"),
  owner: z.enum(["none", "self", "other"]),
});
export type TerminalControlEvent = z.infer<typeof terminalControlEventSchema>;

export const terminalObserveEventSchema = z.discriminatedUnion("kind", [
  gridSchema.extend({ kind: z.literal("resize") }),
  terminalControlEventSchema,
  z.object({ kind: z.literal("data"), data: z.base64() }),
]);

export function terminalHref(reference: TerminalReference): string {
  const query = new URLSearchParams({
    environment: reference.environmentId,
    core: reference.coreId,
    terminal: reference.address,
  });
  return `/?${query}`;
}

export function readTerminalLink(search: string) {
  const query = new URLSearchParams(search);
  const environment = query.getAll("environment");
  const core = query.getAll("core");
  const terminal = query.getAll("terminal");
  if (!environment.length && !core.length && !terminal.length)
    return { kind: "directory" } as const;

  const parsed = terminalReferenceSchema.safeParse({
    environmentId: environment.length === 1 ? environment[0] : undefined,
    coreId: core.length === 1 ? core[0] : undefined,
    address: terminal.length === 1 ? terminal[0] : undefined,
  });
  return parsed.success
    ? ({ kind: "terminal", reference: parsed.data } as const)
    : ({ kind: "invalid" } as const);
}

const MAX_EVENT_LENGTH = 6 * 1024 * 1024;

export async function* readTerminalEvents(chunks: AsyncIterable<string>) {
  let pending = "";
  for await (const chunk of chunks) {
    pending += chunk;
    let start = 0;
    for (
      let end = pending.indexOf("\n");
      end !== -1;
      end = pending.indexOf("\n", start)
    ) {
      if (end - start > MAX_EVENT_LENGTH)
        throw new Error("Terminal event exceeds limit.");
      yield terminalObserveEventSchema.parse(
        JSON.parse(pending.slice(start, end)),
      );
      start = end + 1;
    }
    pending = pending.slice(start);
    if (pending.length > MAX_EVENT_LENGTH)
      throw new Error("Terminal event exceeds limit.");
  }
  if (pending) throw new Error("Incomplete terminal event.");
}

export const inboxRequestSchema = z.object({
  reference: terminalReferenceSchema,
  createdAt: z.number().int().nonnegative(),
  turn: z.number().int().nonnegative(),
  blockedAt: z.number().int().nonnegative(),
});
export type InboxRequest = z.infer<typeof inboxRequestSchema>;

const inboxEntrySchema = z.union([
  z.object({ request: inboxRequestSchema, title: z.string() }),
  z.object({ terminal: terminalReferenceSchema, title: z.string() }),
]);

export const terminalInboxSchema = z.object({
  entries: z.array(inboxEntrySchema),
});
export type TerminalInbox = z.infer<typeof terminalInboxSchema>;

export const inboxResolutionSchema = z.discriminatedUnion("status", [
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
