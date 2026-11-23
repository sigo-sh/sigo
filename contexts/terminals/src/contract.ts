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
