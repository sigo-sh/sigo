import { z } from "zod";

/** better-auth 挂载路径；OAuth 回调为 `${ACCOUNT_AUTH_PATH}/callback/<provider>`。 */
export const ACCOUNT_AUTH_PATH = "/api/auth";
export const SERVICE_METADATA_PATH = "/.well-known/herdbeat";
/** Web 用顶层跳转开始登录，避免跨源 fetch 丢失 OAuth state cookie。 */
export const WEB_SIGN_IN_PATH = "/v1/web/sign-in";
/** 登录完成后，服务把一次性交接 token 放进 Web 地址的片段（#handoff=）交给 Web。 */
export const WEB_HANDOFF_PATH = "/v1/web/handoff";
export const SERVICE_METADATA_VERSION = 1;

export const accountProviderSchema: z.ZodEnum<{ github: "github"; google: "google" }> = z.enum([
  "github",
  "google",
]);
export type AccountProvider = z.infer<typeof accountProviderSchema>;

/** `/.well-known/herdbeat`：客户端按它确认服务地址可用、列出登录方式并找到 JWKS。 */
export const serviceMetadataSchema: z.ZodObject<{
  service: z.ZodLiteral<"herdbeat">;
  version: z.ZodNumber;
  providers: z.ZodArray<typeof accountProviderSchema>;
  jwks: z.ZodURL;
}> = z.object({
  service: z.literal("herdbeat"),
  version: z.number().int().positive(),
  providers: z.array(accountProviderSchema),
  jwks: z.url(),
});
export type ServiceMetadata = z.infer<typeof serviceMetadataSchema>;

/** `GET /api/auth/get-session` 中客户端用到的部分；未登录或会话过期时服务返回 null。 */
export const accountSessionSchema: z.ZodNullable<
  z.ZodObject<{
    user: z.ZodObject<{ id: z.ZodString; name: z.ZodString; email: z.ZodString }>;
    session: z.ZodObject<{ expiresAt: z.ZodCoercedDate }>;
  }>
> = z
  .object({
    user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
    session: z.object({ expiresAt: z.coerce.date() }),
  })
  .nullable();
export type AccountSession = z.infer<typeof accountSessionSchema>;

/** Web 回到首页时片段里携带的登录结果。 */
export type WebHandoff = { kind: "token"; token: string } | { kind: "error" };

export function readWebHandoff(hash: string): WebHandoff | undefined {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const token = params.get("handoff");
  if (token && /^[A-Za-z0-9_-]{16,128}$/.test(token)) return { kind: "token", token };
  if (params.has("handoff") || params.has("error")) return { kind: "error" };
}
