import { z } from "zod";

export const MAX_TERMINAL_INPUT_BYTES = 2304;

const referencePart = z.string().min(1).max(256);

export const terminalReferenceSchema: z.ZodObject<{
  environmentId: z.ZodString;
  coreId: z.ZodString;
  address: z.ZodString;
}> = z.object({
  environmentId: referencePart,
  coreId: referencePart,
  address: referencePart,
});
export type TerminalReference = z.infer<typeof terminalReferenceSchema>;

export const terminalSchema: z.ZodObject<{
  address: z.ZodString;
  name: z.ZodDefault<z.ZodNullable<z.ZodString>>;
  title: z.ZodDefault<z.ZodString>;
  state: z.ZodEnum<{
    live: "live";
    finished: "finished";
  }>;
}> = z.object({
  address: referencePart,
  name: z.string().nullable().default(null),
  title: z.string().default(""),
  state: z.enum(["live", "finished"]),
});

export const coreDirectorySchema: z.ZodObject<{
  coreId: z.ZodString;
  terminals: z.ZodArray<
    z.ZodObject<{
      address: z.ZodString;
      name: z.ZodDefault<z.ZodNullable<z.ZodString>>;
      title: z.ZodDefault<z.ZodString>;
      state: z.ZodEnum<{
        live: "live";
        finished: "finished";
      }>;
    }>
  >;
}> = z.object({
  coreId: referencePart,
  terminals: z.array(terminalSchema),
});

export const terminalDirectorySchema: z.ZodObject<{
  environmentId: z.ZodString;
  cores: z.ZodArray<
    z.ZodObject<{
      coreId: z.ZodString;
      terminals: z.ZodArray<
        z.ZodObject<{
          address: z.ZodString;
          name: z.ZodDefault<z.ZodNullable<z.ZodString>>;
          title: z.ZodDefault<z.ZodString>;
          state: z.ZodEnum<{
            live: "live";
            finished: "finished";
          }>;
        }>
      >;
    }>
  >;
}> = z.object({
  environmentId: referencePart,
  cores: z.array(coreDirectorySchema),
});

export type TerminalDirectory = z.infer<typeof terminalDirectorySchema>;

const gridSchema: z.ZodObject<{
  cols: z.ZodNumber;
  rows: z.ZodNumber;
}> = z.object({
  cols: z.number().int().min(1).max(65535),
  rows: z.number().int().min(1).max(65535),
});

const controlVersionSchema: z.ZodObject<{
  streamId: z.ZodUUID;
  generation: z.ZodUUID;
}> = z.object({
  streamId: z.uuid(),
  generation: z.uuid(),
});
export type ControlVersion = z.infer<typeof controlVersionSchema>;
export type TerminalGrid = z.infer<typeof gridSchema>;

export const takeControlSchema: z.ZodObject<{
  streamId: z.ZodUUID;
  generation: z.ZodUUID;
  grid: z.ZodObject<{
    cols: z.ZodNumber;
    rows: z.ZodNumber;
  }>;
}> = controlVersionSchema.extend({
  grid: gridSchema,
});
export const terminalCommandSchema: z.ZodDiscriminatedUnion<
  [
    z.ZodObject<{
      cols: z.ZodNumber;
      rows: z.ZodNumber;
      kind: z.ZodLiteral<"resize">;
    }>,
    z.ZodObject<{
      kind: z.ZodLiteral<"data">;
      data: z.ZodBase64;
    }>,
  ],
  "kind"
> = z.discriminatedUnion("kind", [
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
export const terminalInputSchema: z.ZodObject<{
  streamId: z.ZodUUID;
  generation: z.ZodUUID;
  receipt: z.ZodUUID;
  command: z.ZodDiscriminatedUnion<
    [
      z.ZodObject<{
        cols: z.ZodNumber;
        rows: z.ZodNumber;
        kind: z.ZodLiteral<"resize">;
      }>,
      z.ZodObject<{
        kind: z.ZodLiteral<"data">;
        data: z.ZodBase64;
      }>,
    ],
    "kind"
  >;
}> = controlVersionSchema.extend({
  receipt: z.uuid(),
  command: terminalCommandSchema,
});
export const controlReceiptSchema: z.ZodObject<{
  generation: z.ZodUUID;
  receipt: z.ZodUUID;
}> = z.object({
  generation: z.uuid(),
  receipt: z.uuid(),
});
export type ControlReceipt = z.infer<typeof controlReceiptSchema>;

const terminalControlEventSchema: z.ZodObject<{
  streamId: z.ZodUUID;
  generation: z.ZodUUID;
  kind: z.ZodLiteral<"control">;
  owner: z.ZodEnum<{
    none: "none";
    self: "self";
    other: "other";
  }>;
}> = controlVersionSchema.extend({
  kind: z.literal("control"),
  owner: z.enum(["none", "self", "other"]),
});
export type TerminalControlEvent = z.infer<typeof terminalControlEventSchema>;

export const terminalObserveEventSchema: z.ZodDiscriminatedUnion<
  [
    z.ZodObject<{
      cols: z.ZodNumber;
      rows: z.ZodNumber;
      kind: z.ZodLiteral<"resize">;
    }>,
    z.ZodObject<{
      streamId: z.ZodUUID;
      generation: z.ZodUUID;
      kind: z.ZodLiteral<"control">;
      owner: z.ZodEnum<{
        none: "none";
        self: "self";
        other: "other";
      }>;
    }>,
    z.ZodObject<{
      kind: z.ZodLiteral<"data">;
      data: z.ZodBase64;
    }>,
  ],
  "kind"
> = z.discriminatedUnion("kind", [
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
  return `/?${query.toString()}`;
}

export function readTerminalLink(search: string):
  | {
      readonly kind: "directory";
      readonly reference?: never;
    }
  | {
      readonly kind: "terminal";
      readonly reference: {
        environmentId: string;
        coreId: string;
        address: string;
      };
    }
  | {
      readonly kind: "invalid";
      readonly reference?: never;
    } {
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

export async function* readTerminalEvents(chunks: AsyncIterable<string>): AsyncGenerator<
  | {
      streamId: string;
      generation: string;
      kind: "control";
      owner: "none" | "self" | "other";
    }
  | {
      cols: number;
      rows: number;
      kind: "resize";
    }
  | {
      kind: "data";
      data: string;
    },
  void,
  unknown
> {
  let pending = "";
  for await (const chunk of chunks) {
    pending += chunk;
    let start = 0;
    for (let end = pending.indexOf("\n"); end !== -1; end = pending.indexOf("\n", start)) {
      if (end - start > MAX_EVENT_LENGTH) throw new Error("Terminal event exceeds limit.");
      yield terminalObserveEventSchema.parse(JSON.parse(pending.slice(start, end)));
      start = end + 1;
    }
    pending = pending.slice(start);
    if (pending.length > MAX_EVENT_LENGTH) throw new Error("Terminal event exceeds limit.");
  }
  if (pending) throw new Error("Incomplete terminal event.");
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
export type InboxRequest = z.infer<typeof inboxRequestSchema>;

const inboxEntrySchema = z.union([
  z.object({ request: inboxRequestSchema, title: z.string() }),
  z.object({ terminal: terminalReferenceSchema, title: z.string() }),
]);

export const terminalInboxSchema: z.ZodObject<{
  entries: z.ZodArray<
    z.ZodUnion<
      readonly [
        z.ZodObject<{
          request: z.ZodObject<{
            reference: z.ZodObject<{
              environmentId: z.ZodString;
              coreId: z.ZodString;
              address: z.ZodString;
            }>;
            createdAt: z.ZodNumber;
            turn: z.ZodNumber;
            blockedAt: z.ZodNumber;
          }>;
          title: z.ZodString;
        }>,
        z.ZodObject<{
          terminal: z.ZodObject<{
            environmentId: z.ZodString;
            coreId: z.ZodString;
            address: z.ZodString;
          }>;
          title: z.ZodString;
        }>,
      ]
    >
  >;
}> = z.object({
  entries: z.array(inboxEntrySchema),
});
export type TerminalInbox = z.infer<typeof terminalInboxSchema>;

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
