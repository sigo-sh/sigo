import { z } from "zod";

export const RELAY_PROTOCOL = "sigo-v1";
export const MAX_TUNNELS = 64;
export const MAX_RELAY_REQUEST_BODY = 4096;
export const RELAY_IMAGE_STREAM_PATH = "/api/terminal/image-paste/stream";
export const MAX_RELAY_IMAGE_COMMAND_BYTES: number = 48 * 1024;
export { MAX_TUNNEL_FRAME, TUNNEL_TIMEOUT_MS } from "@sigo/relay-tunnel/limits";
export {
  MAX_RECORDS_PIECE,
  MAX_RELAY_RECORDS_MESSAGE,
  RecordsMessageAssembler,
  recordsPiece,
  RELAY_RECORDS_CONTENT_TYPE,
  RELAY_RECORDS_PATH,
  RELAY_RECORDS_PROTOCOL,
  splitRecordsMessage,
} from "./records-tunnel.ts";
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

/**
 * 隧道里的后续请求（SIGO-189）：响应头到了之后，浏览器可在同一条隧道上继续发请求（用 `seal` 加密），
 * Companion 按序转给本机接口、沿用首个请求的会话，不回响应（结果在首个请求的响应流里体现）。
 * 屏幕通道用它发送订阅和输入，图片通道按块上传并在响应流里接收确认。
 */
/** 允许作后续请求的路径；其余一律关隧道。 */
export const TUNNEL_FOLLOW_UP_PATHS: readonly string[] = [
  "/api/terminal/screen/update",
  RELAY_IMAGE_STREAM_PATH,
];

const utf8 = new TextEncoder();

/** 后续请求解密后按路径检查请求体长度。图片命令在本机桥接中一行一条。 */
export const tunnelFollowUpSchema: z.ZodType<{ path: string; body: string }> = z
  .object({
    path: z.string().refine((path) => TUNNEL_FOLLOW_UP_PATHS.includes(path)),
    body: z.string(),
  })
  .refine(({ path, body }) =>
    path === RELAY_IMAGE_STREAM_PATH
      ? !/[\r\n]/u.test(body) && utf8.encode(body).length <= MAX_RELAY_IMAGE_COMMAND_BYTES
      : utf8.encode(body).length <= MAX_RELAY_REQUEST_BODY,
  );

export type TunnelFollowUp = z.infer<typeof tunnelFollowUpSchema>;

export interface TunnelResponseHead {
  status: number;
  contentType: string;
  session?: string | null;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isRelayId(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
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

/**
 * 登录页里用户填的服务地址：可省略 `https://`，可带末尾斜杠；其余规则同 readRelayOrigin
 * （只收 https，本机开发可用 http://127.0.0.1，不带路径、查询、片段或账号密码）。返回只含 origin 的 URL。
 */
export function readServiceAddress(input: string): URL | undefined {
  const value = input.trim();
  if (!value) return;
  return readRelayOrigin(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`);
}

export function relaySocketUrl(origin: URL, path: string): URL {
  const url = new URL(path, origin);
  url.protocol = origin.protocol === "https:" ? "wss:" : "ws:";
  return url;
}

export function relayEnvironmentPath(id: string) {
  return `/v1/environments/${id}`;
}

// ---- Companion 接入 EnvironmentRelay：环境私钥签中继下发的一次性挑战，不再用共享 connector 密钥。----
// 升级请求：`/v1/environments/<id>/companion?key=<环境公钥>`，子协议只有 RELAY_PROTOCOL。
// 中继 → Companion：`challenge <nonce>`；Companion → 中继：`proof <签名>`；中继 → Companion：`ready`。
// 之后 Companion 按心跳上报到中继的往返时间：`latency <毫秒>`。签名错误时中继以 1008 关闭连接。

export const RELAY_CHALLENGE = "challenge ";
export const RELAY_PROOF = "proof ";
export const RELAY_READY = "ready";
export const RELAY_LATENCY = "latency ";
/** 上报延迟的上限；超出按非法帧处理。 */
export const MAX_RELAY_LATENCY_MS = 60_000;

/** 挑战签名内容：ECDSA P-256、SHA-256、P1363。绑定环境与中继下发的 nonce，签名不能换环境或重放。 */
export function companionChallengeMessage(environmentId: string, nonce: string): string {
  return `Sigo relay v1 companion\0${environmentId}\0${nonce}`;
}

// ---- 环境签名的 HTTP 请求：Companion 不经中继直接调服务（如推送网关）时，用环境私钥签请求。----
// `Authorization: Sigo-Environment <毫秒时间戳>.<签名>`；签名覆盖方法、路径（含环境 id）、时间戳和请求体摘要，
// 服务用 EnvironmentLink 登记的公钥验签，时间戳超出窗口即拒绝。

export const ENVIRONMENT_REQUEST_SCHEME = "Sigo-Environment";
/** 签名时间与服务时间允许的最大偏差。 */
export const ENVIRONMENT_REQUEST_MAX_SKEW_MS: number = 5 * 60_000;

/** 请求签名内容：ECDSA P-256、SHA-256、P1363。`bodyDigest` 是请求体 SHA-256 的 base64url（空体也算）。 */
export function environmentRequestMessage(request: {
  method: string;
  path: string;
  timestamp: number;
  bodyDigest: string;
}): string {
  return `Sigo environment request v1\0${request.method}\0${request.path}\0${request.timestamp}\0${request.bodyDigest}`;
}

/** 账号 JWT（compact JWS）的外形检查；验签由账号服务用 JWKS 完成。 */
export function isAccountToken(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 4096 &&
    /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)
  );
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
  return `Sigo environment link v1\0${serviceOrigin}\0${accountId}\0${environmentId}`;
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
 * `quota_reached`（403，带账号的电脑配额）、`environment_taken`（409，环境已属于其他账号或换了密钥）、
 * `rate_limited`（429，同一 IP 请求过于频繁；GET 列表同样适用）。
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
        rate_limited: "rate_limited";
      }>;
    }>,
  ],
  "error"
> = z.discriminatedUnion("error", [
  z.object({ error: z.literal("quota_reached"), quota: z.number().int().nonnegative() }),
  z.object({
    error: z.enum([
      "session_required",
      "invalid_request",
      "invalid_proof",
      "environment_taken",
      "rate_limited",
    ]),
  }),
]);
export type EnvironmentLinkError = z.infer<typeof environmentLinkErrorSchema>;

/**
 * `GET ACCOUNT_ENVIRONMENTS_PATH`：账号的电脑配额与已挂的环境（按挂上时间排序）。
 * `online` 表示 Companion 此刻接在中继上；`latencyMs` 是 Companion 到中继的往返时间（离线时为 null）；
 * `lastSeenAt` 是最近一次在中继上在线的时间（从未接入为 null）。
 * `publicKey` 是登记的环境公钥：设备打开环境时用它核对端到端握手里的环境签名（默认信任所链接的服务）。
 */
export const accountEnvironmentsSchema: z.ZodObject<{
  quota: z.ZodNumber;
  environments: z.ZodArray<
    z.ZodObject<{
      id: z.ZodString;
      name: z.ZodString;
      publicKey: z.ZodString;
      linkedAt: z.ZodCoercedDate;
      online: z.ZodBoolean;
      latencyMs: z.ZodNullable<z.ZodNumber>;
      lastSeenAt: z.ZodNullable<z.ZodCoercedDate>;
    }>
  >;
}> = z.object({
  quota: z.number().int().nonnegative(),
  environments: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      publicKey: z.string().regex(/^[A-Za-z0-9_-]{87}$/),
      linkedAt: z.coerce.date(),
      online: z.boolean(),
      latencyMs: z.number().int().nonnegative().nullable(),
      lastSeenAt: z.coerce.date().nullable(),
    }),
  ),
});
export type AccountEnvironments = z.infer<typeof accountEnvironmentsSchema>;

/**
 * 环境本机查询自己是否仍挂在账号上（`sigo status`、Companion 启动时）。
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

// ---- BootstrapGrant：中继为账号会话代签、绑定设备公钥、只对一个环境有效的一次性凭据（ADR-0002）。----
// 设备 POST `bootstrapGrantPath(环境 id)`（Bearer 账号会话，body `{ key: 设备公钥 JWK }`），
// 只有会话账号就是 EnvironmentLink 的所属账号时才签发，否则 404 `unknown_environment`（不透露环境归属）。
// grant 是服务签名钥（JWKS 公开）签的 JWT：header `typ` 为 BOOTSTRAP_GRANT_TYPE；`iss` 服务 origin、
// `sub` 账号 id、`aud` 环境 id、`cnf.jkt` 设备公钥的 RFC 7638 指纹、`jti` 随机、`exp - iat` 为 60 秒。
// 设备在端到端加密隧道里把 grant 连同持钥证明交给环境（`/api/grant`），Access 验签并只兑换一次。

export const BOOTSTRAP_GRANT_TYPE = "sigo-grant+jwt";
export const BOOTSTRAP_GRANT_LIFETIME_SECONDS = 60;

export function bootstrapGrantPath(environmentId: string): string {
  return `${ACCOUNT_ENVIRONMENTS_PATH}/${environmentId}/grant`;
}

/** `bootstrapGrantPath` 里的环境 id；路径不符时返回 undefined。 */
export function readBootstrapGrantPath(pathname: string): string | undefined {
  const prefix = ACCOUNT_ENVIRONMENTS_PATH + "/";
  if (!pathname.startsWith(prefix) || !pathname.endsWith("/grant")) return;
  const id = pathname.slice(prefix.length, -"/grant".length);
  return isRelayId(id) ? id : undefined;
}

const coordinate = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** 设备公钥：ECDSA P-256 公钥 JWK（与 Access 设备证明里的 key 同形）。 */
export const deviceKeySchema: z.ZodObject<{
  kty: z.ZodLiteral<"EC">;
  crv: z.ZodLiteral<"P-256">;
  x: z.ZodString;
  y: z.ZodString;
}> = z.object({ kty: z.literal("EC"), crv: z.literal("P-256"), x: coordinate, y: coordinate });
export type DeviceKey = z.infer<typeof deviceKeySchema>;

/** RFC 7638 指纹的哈希输入（必需成员按字典序、无空白）；SHA-256 后 base64url 即 `cnf.jkt`。 */
export function deviceKeyThumbprintInput(key: DeviceKey): string {
  return `{"crv":"${key.crv}","kty":"${key.kty}","x":"${key.x}","y":"${key.y}"}`;
}

export const bootstrapGrantRequestSchema: z.ZodObject<{
  key: typeof deviceKeySchema;
}> = z.object({ key: deviceKeySchema });
export type BootstrapGrantRequest = z.infer<typeof bootstrapGrantRequestSchema>;

/** 200 `{ grant }`。 */
export const bootstrapGrantResponseSchema: z.ZodObject<{ grant: z.ZodString }> = z.object({
  grant: z.string().max(4096),
});

/**
 * 失败：`session_required`（401）、`invalid_request`（400）、`unknown_environment`（404）、
 * `rate_limited`（429，同一 IP 代签过于频繁）。
 */
export type BootstrapGrantError = {
  error: "session_required" | "invalid_request" | "unknown_environment" | "rate_limited";
};

/** grant 的声明；`aud` 只能是单个环境 id。 */
export const bootstrapGrantClaimsSchema: z.ZodObject<{
  iss: z.ZodString;
  sub: z.ZodString;
  aud: z.ZodString;
  jti: z.ZodString;
  iat: z.ZodNumber;
  exp: z.ZodNumber;
  cnf: z.ZodObject<{ jkt: z.ZodString }>;
}> = z.object({
  iss: z.string(),
  sub: z.string().min(1).max(128),
  aud: z.string().regex(uuid),
  jti: z.string().min(16).max(128),
  iat: z.number().int(),
  exp: z.number().int(),
  cnf: z.object({ jkt: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }),
});
export type BootstrapGrantClaims = z.infer<typeof bootstrapGrantClaimsSchema>;
export { readRelayJsonLines } from "./json-lines.ts";
