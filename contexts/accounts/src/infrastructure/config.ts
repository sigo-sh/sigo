import { z } from "zod";

import type { AccountServiceConfig } from "./account-service.ts";

const origin = z
  .url()
  .transform((value) => new URL(value))
  .refine(
    (url) =>
      url.origin === url.href.replace(/\/$/, "") &&
      (url.protocol === "https:" || url.hostname === "127.0.0.1" || url.hostname === "localhost"),
  )
  .transform((url) => url.origin);
const optional = z.string().optional();

const environmentSchema = z.object({
  BETTER_AUTH_SECRET: z.string().min(32),
  HERDBEAT_SERVICE_ORIGIN: origin,
  HERDBEAT_WEB_ORIGIN: origin,
  GITHUB_CLIENT_ID: optional,
  GITHUB_CLIENT_SECRET: optional,
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  // 每个账号能挂的电脑数；计费出现前用静态配置（领域模型 §8）。手机和浏览器不占配额。
  HERDBEAT_ENVIRONMENT_QUOTA: z
    .string()
    .regex(/^\d{1,4}$/)
    .transform(Number)
    .optional(),
});

/** 未配置时每个账号最多挂 3 台电脑。 */
export const DEFAULT_ENVIRONMENT_QUOTA = 3;

function provider(clientId: string | undefined, clientSecret: string | undefined) {
  return clientId && clientSecret ? { clientId, clientSecret } : undefined;
}

/**
 * 从 Worker 变量读取账号服务配置。缺少密钥或 origin 时返回 undefined，账号路由整体不可用（fail closed）；
 * 某个登录方式缺凭据时只是不提供该方式。
 */
export function readAccountServiceConfig(env: unknown): AccountServiceConfig | undefined {
  const parsed = environmentSchema.safeParse(env);
  if (!parsed.success) return;
  const value = parsed.data;
  const github = provider(value.GITHUB_CLIENT_ID, value.GITHUB_CLIENT_SECRET);
  const google = provider(value.GOOGLE_CLIENT_ID, value.GOOGLE_CLIENT_SECRET);
  return {
    secret: value.BETTER_AUTH_SECRET,
    serviceOrigin: value.HERDBEAT_SERVICE_ORIGIN,
    webOrigin: value.HERDBEAT_WEB_ORIGIN,
    environmentQuota: value.HERDBEAT_ENVIRONMENT_QUOTA ?? DEFAULT_ENVIRONMENT_QUOTA,
    providers: { ...(github && { github }), ...(google && { google }) },
  };
}
