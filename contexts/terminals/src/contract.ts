import { z } from "zod";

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

export const terminalObserveEventSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("resize"),
    cols: z.number().int().min(1).max(65535),
    rows: z.number().int().min(1).max(65535),
  }),
  z.object({ kind: z.literal("data"), data: z.base64() }),
]);
