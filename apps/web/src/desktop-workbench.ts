import { accountProviderSchema } from "@herdbeat/accounts/contract";
import { z } from "zod";

interface DesktopWorkbench {
  discover(): Promise<unknown>;
  account(): Promise<unknown>;
  signIn(provider: string): Promise<void>;
  cancelSignIn(): Promise<void>;
  /** 主进程账号状态变化时回调；返回取消订阅。 */
  onAccountChange(listener: () => void): () => void;
}

declare global {
  interface Window {
    desktopWorkbench?: DesktopWorkbench;
  }
}

export const desktopWorkbench = window.desktopWorkbench;

/** 桌面主进程经 IPC 给出的账号状态（不含凭据）；渲染端仍按外部输入校验。 */
export const desktopAccountSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("unavailable") }),
  z.object({
    kind: z.literal("signed_out"),
    providers: z.array(accountProviderSchema),
    failed: z.enum(["sign_in_failed", "service_unreachable"]).optional(),
  }),
  z.object({ kind: z.literal("signing_in"), provider: accountProviderSchema }),
  z.object({
    kind: z.literal("signed_in"),
    account: z.object({ name: z.string(), email: z.string() }),
    link: z.enum(["linked", "quota_reached", "environment_taken", "failed"]),
    quota: z.number().int().positive().optional(),
  }),
]);
export type DesktopAccountState = z.infer<typeof desktopAccountSchema>;
