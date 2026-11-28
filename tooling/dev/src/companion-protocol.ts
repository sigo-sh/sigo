import { z } from "zod";

// 开发入口与 Companion 子进程之间的 IPC 消息。

export const companionConfigSchema = z.object({
  stateDirectory: z.string(),
  coreSocket: z.string(),
  /** 0 由系统分配；重启时沿用第一次分到的端口，Vite 代理不用改。 */
  port: z.number().int().min(0).max(65535),
  pageOrigins: z.array(z.string()),
  localSecret: z.string(),
  webAssets: z.string(),
});

export type CompanionConfig = z.infer<typeof companionConfigSchema>;

export const companionReportSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ready"), port: z.number().int(), localWorkbenchUrl: z.string() }),
  z.object({ kind: z.literal("already_running"), detail: z.string() }),
]);

export type CompanionReport = z.infer<typeof companionReportSchema>;
