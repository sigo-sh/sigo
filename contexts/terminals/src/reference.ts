import { z } from "zod";

export const referencePart: z.ZodString = z.string().min(1).max(256);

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
