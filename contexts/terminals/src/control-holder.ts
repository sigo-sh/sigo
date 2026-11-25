import { z } from "zod";

/**
 * 持有操作权的一方。`device`：经 Companion 接管的受信设备，`name` 是它在环境里的显示名（可能未命名）；
 * `computer`：环境本机直连 core 的桌面工作台，各端显示为「这台电脑」。
 */
export const controlHolderSchema: z.ZodDiscriminatedUnion<
  [
    z.ZodObject<{
      kind: z.ZodLiteral<"device">;
      name: z.ZodNullable<z.ZodString>;
    }>,
    z.ZodObject<{
      kind: z.ZodLiteral<"computer">;
    }>,
  ],
  "kind"
> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("device"), name: z.string().max(256).nullable() }),
  z.object({ kind: z.literal("computer") }),
]);
export type ControlHolder = z.infer<typeof controlHolderSchema>;
