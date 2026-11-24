import { z } from "zod";

export const RELAY_PROTOCOL = "herdbeat-v1";
export const MAX_TUNNELS = 64;
export const MAX_RELAY_REQUEST_BODY = 4096;
export { MAX_TUNNEL_FRAME, TUNNEL_TIMEOUT_MS } from "@herdbeat/relay-tunnel/limits";
export const TUNNEL_HEARTBEAT_MS = 10_000;
export const TUNNEL_IDLE_MS: number = 3 * TUNNEL_HEARTBEAT_MS;
export const responseFrame = {
  headers: 1,
  data: 2,
  end: 3,
  heartbeat: 4,
} as const;

export interface TunnelRequest {
  path: string;
  body: string;
  session: string | null;
}

export interface TunnelResponseHead {
  status: number;
  contentType: string;
  session?: string | null;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isRelayId(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}

export function isAccountKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export function isEnvironmentKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{87}$/.test(value);
}

export function readRelayOrigin(value: string | null | undefined): URL | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (
      (url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1")) &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password
    ) {
      return url;
    }
  } catch {
    return;
  }
}

export function relaySocketUrl(origin: URL, path: string): URL {
  const url = new URL(path, origin);
  url.protocol = origin.protocol === "https:" ? "wss:" : "ws:";
  return url;
}

export function relayEnvironmentPath(id: string) {
  return `/v1/environments/${id}`;
}

// ---- 账号下的环境（EnvironmentLink）：Companion 用账号会话登记，Web 按账号列出。----

export const ACCOUNT_ENVIRONMENTS_PATH = "/v1/account/environments";
export const MAX_ENVIRONMENT_NAME = 64;

/**
 * 登记 EnvironmentLink 时的持钥证明内容：环境私钥（ECDSA P-256、SHA-256、P1363）对它签名。
 * 绑定服务、账号和环境，证明不能拿去别的账号或别的环境重放。
 */
export function environmentLinkMessage(
  serviceOrigin: string,
  accountId: string,
  environmentId: string,
): string {
  return `Herdbeat environment link v1\0${serviceOrigin}\0${accountId}\0${environmentId}`;
}

/** `POST ACCOUNT_ENVIRONMENTS_PATH`（Bearer 账号会话）的请求体。 */
export const environmentLinkRequestSchema: z.ZodObject<{
  environmentId: z.ZodString;
  publicKey: z.ZodString;
  name: z.ZodString;
  proof: z.ZodString;
}> = z.object({
  environmentId: z.string().regex(uuid),
  publicKey: z.string().regex(/^[A-Za-z0-9_-]{87}$/),
  name: z.string().trim().min(1).max(MAX_ENVIRONMENT_NAME),
  // 64 字节 P1363 签名的 base64url。
  proof: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
});
export type EnvironmentLinkRequest = z.infer<typeof environmentLinkRequestSchema>;

/** 登记成功：200 `{ environmentId }`。 */
export const environmentLinkedSchema: z.ZodObject<{ environmentId: z.ZodString }> = z.object({
  environmentId: z.string(),
});

/**
 * 登记失败的稳定错误码：`session_required`（401）、`invalid_request` / `invalid_proof`（400）、
 * `quota_reached`（403，带账号的电脑配额）、`environment_taken`（409，环境已属于其他账号或换了密钥）。
 */
export const environmentLinkErrorSchema: z.ZodDiscriminatedUnion<
  [
    z.ZodObject<{ error: z.ZodLiteral<"quota_reached">; quota: z.ZodNumber }>,
    z.ZodObject<{
      error: z.ZodEnum<{
        session_required: "session_required";
        invalid_request: "invalid_request";
        invalid_proof: "invalid_proof";
        environment_taken: "environment_taken";
      }>;
    }>,
  ],
  "error"
> = z.discriminatedUnion("error", [
  z.object({ error: z.literal("quota_reached"), quota: z.number().int().nonnegative() }),
  z.object({
    error: z.enum(["session_required", "invalid_request", "invalid_proof", "environment_taken"]),
  }),
]);
export type EnvironmentLinkError = z.infer<typeof environmentLinkErrorSchema>;

/** `GET ACCOUNT_ENVIRONMENTS_PATH`：账号的电脑配额与已挂的环境（按挂上时间排序）。 */
export const accountEnvironmentsSchema: z.ZodObject<{
  quota: z.ZodNumber;
  environments: z.ZodArray<
    z.ZodObject<{ id: z.ZodString; name: z.ZodString; linkedAt: z.ZodCoercedDate }>
  >;
}> = z.object({
  quota: z.number().int().nonnegative(),
  environments: z.array(z.object({ id: z.string(), name: z.string(), linkedAt: z.coerce.date() })),
});
export type AccountEnvironments = z.infer<typeof accountEnvironmentsSchema>;

/**
 * 环境本机查询自己是否仍挂在账号上（`herdbeat status`、Companion 启动时）。
 * 账号删除或解除链接后得到 `linked: false`，环境提示「账号已解除」。
 * 只回答调用方已知的环境与账号是否仍配对，不透露环境属于谁；无需凭据，链接解除后环境也无从证明身份。
 */
export const ENVIRONMENT_LINK_STATUS_PATH = "/v1/environment-link";

export const environmentLinkStatusRequestSchema: z.ZodObject<{
  environmentId: z.ZodString;
  accountId: z.ZodString;
}> = z.object({
  environmentId: z.string().regex(uuid),
  accountId: z.string().min(1).max(128),
});
export type EnvironmentLinkStatusRequest = z.infer<typeof environmentLinkStatusRequestSchema>;

/** 200 `{ linked }`；请求体不合法时 400 `{ error: "invalid_request" }`。 */
export const environmentLinkStatusSchema: z.ZodObject<{ linked: z.ZodBoolean }> = z.object({
  linked: z.boolean(),
});
export type EnvironmentLinkStatus = z.infer<typeof environmentLinkStatusSchema>;
