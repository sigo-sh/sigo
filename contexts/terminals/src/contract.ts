import { z } from "zod";

export const terminalSchema = z.object({
  address: z.string(),
  name: z.string().nullable().default(null),
  title: z.string().default(""),
  state: z.enum(["live", "finished"]),
});

export const terminalDirectorySchema = z.object({
  environmentId: z.string(),
  coreId: z.string(),
  terminals: z.array(terminalSchema),
});

export type TerminalDirectory = z.infer<typeof terminalDirectorySchema>;
