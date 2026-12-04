import {
  inboxRequestSchema,
  inboxResolutionSchema,
  terminalReferenceSchema,
  type InboxRequest,
} from "@sigo/terminals/contract";
import { z } from "zod";

/** 推送登记来自哪个平台：iOS 带占位文案由 Notification Service Extension 改写，Android 走 data 消息。 */
export const PUSH_PLATFORMS = ["ios", "android"] as const;
export type PushPlatform = (typeof PUSH_PLATFORMS)[number];

export const pushRegistrationSchema: z.ZodObject<{
  registration: z.ZodUUID;
  encryptionKey: z.ZodString;
  token: z.ZodString;
  platform: z.ZodEnum<{ ios: "ios"; android: "android" }>;
  doneOnlyWhenAway: z.ZodDefault<z.ZodBoolean>;
}> = z.object({
  registration: z.uuid(),
  encryptionKey: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
  token: z
    .string()
    .max(256)
    .regex(/^(?:Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$/),
  platform: z.enum(PUSH_PLATFORMS),
  /**
   * 设置页「完成 · 只在离开电脑时提醒」：开着时，电脑有人在用（桌面报告未离开）就不推已完成。
   * 旧版 App 的登记没有这个字段，按默认开处理。
   */
  doneOnlyWhenAway: z.boolean().default(true),
});
export type PushRegistration = z.infer<typeof pushRegistrationSchema>;
/** 登记的输入形状：`doneOnlyWhenAway` 可缺省（旧版 App）。 */
export type PushRegistrationInput = z.input<typeof pushRegistrationSchema>;

/**
 * 密封内容（base64）的上限。APNs 与 Expo 限制整条推送 4 KB，密文之外还要放 `aps` 与登记号，
 * 所以密文本身留 3 KB；超了由发送方先截掉末尾几行。
 */
export const MAX_SEALED_PUSH_LENGTH = 3072;

export const pushEnvelopeSchema: z.ZodObject<{
  registration: z.ZodUUID;
  sealed: z.ZodBase64;
}> = z.object({
  registration: z.uuid(),
  sealed: z.base64().min(40).max(MAX_SEALED_PUSH_LENGTH),
});

export function pushAssociatedData(registration: string) {
  return `Sigo push v1\n${registration}`;
}

export const pushTargetSchema: z.ZodObject<{
  deliveryId: z.ZodUUID;
}> = z.object({ deliveryId: z.uuid() });

/** 会推送的三种状态，各自一档提醒：等你处理、出错、已完成。 */
export const PUSH_ALERT_STATES = ["blocked", "error", "done"] as const;
export type PushAlertState = (typeof PUSH_ALERT_STATES)[number];

/**
 * Visible placeholder copy for encrypted pushes (no terminal content; decrypted on device).
 * Temporarily accepts both the new English placeholder and legacy Chinese placeholder so
 * Relay Workers and Companions remain interoperable across rolling upgrades (ADR-0029).
 */
export const PUSH_PLACEHOLDER_BODIES = [
  "New notification. Open Sigo to view.",
  "有新提醒，打开应用查看。",
] as const;
export const PUSH_PLACEHOLDER: {
  readonly title: "Sigo";
  readonly body: "New notification. Open Sigo to view.";
} = { title: "Sigo", body: PUSH_PLACEHOLDER_BODIES[0] };
/** Fallback copy shown when the device cannot decrypt the sealed push payload. */
export const PUSH_UNREADABLE = {
  title: "Sigo",
  body: "Unable to decrypt this notification. Open Sigo to re-enable notifications.",
} as const;

/** 密封内容的状态：三档提醒之外，`handled` 是请求被别处处理后替换原通知用的那条。 */
export const PUSH_CONTENT_STATES = ["blocked", "error", "done", "handled"] as const;
export type PushContentState = (typeof PUSH_CONTENT_STATES)[number];

/**
 * iOS 通知类别：等你处理的提醒带按键（1、2、⏎）、文本回复、已读和稍后提醒。iOS 用推送里的
 * `categoryId` 挂上，Android 在显示前解密时挂上；NSE 在替换成「已在别处处理」时去掉。
 */
export const PUSH_REQUEST_CATEGORY = "sigo.request";

/**
 * 密封在推送里的明文：投递号、状态、标题、问题文本和末尾几行。`thread` 是终端的不透明标识，
 * 同一终端的提醒按它归组。`request` 只有等你处理（和替换它的 `handled`）带，锁屏动作据此直接回复；
 * `collapse` 是同一请求的不透明替换键：iOS 经 `collapseId`、Android 作通知 tag，
 * 请求被别处处理后用它把原通知替换掉。
 */
export interface PushContent {
  deliveryId: string;
  state: PushContentState;
  title: string;
  message: string | null;
  tail: string[];
  thread: string;
  request: InboxRequest | null;
  collapse: string | null;
}

export const pushContentSchema: z.ZodType<PushContent> = z.object({
  deliveryId: z.uuid(),
  state: z.enum(PUSH_CONTENT_STATES),
  title: z.string(),
  message: z.string().nullable(),
  tail: z.array(z.string()),
  thread: z.string(),
  // SIGO-80 之前的推送没有这两项。
  request: inboxRequestSchema.nullable().default(null),
  collapse: z.string().max(64).nullable().default(null),
});

const STATE_LABELS: Record<PushContentState, string> = {
  blocked: "Needs you",
  error: "Error",
  done: "Done",
  handled: "Handled elsewhere",
};

/** 解密后显示的标题和正文；iOS 扩展里的 Swift 实现与此保持同一格式。 */
export function pushAlertText(content: PushContent): { title: string; body: string } {
  if (content.state === "handled") return { title: content.title, body: STATE_LABELS.handled };
  return {
    title: content.title,
    body: [content.message?.trim() || STATE_LABELS[content.state], ...content.tail].join("\n"),
  };
}

/**
 * Companion 的 Inbox 与推送登记端点。Inbox 两类调用方都能用（受信设备带证明、本机主人不带）；
 * 推送登记只属于受信设备。
 */
export const INBOX_PATHS: {
  readonly inbox: "/api/inbox";
  readonly stream: "/api/inbox/stream";
  readonly mark: "/api/inbox/mark";
  readonly preview: "/api/inbox/preview";
  readonly reply: "/api/inbox/reply";
  readonly open: "/api/inbox/open";
  readonly pushRegister: "/api/push/register";
} = {
  inbox: "/api/inbox",
  stream: "/api/inbox/stream",
  mark: "/api/inbox/mark",
  preview: "/api/inbox/preview",
  reply: "/api/inbox/reply",
  open: "/api/inbox/open",
  pushRegister: "/api/push/register",
};

export const inboxTargetSchema: z.ZodUnion<
  readonly [
    z.ZodObject<{
      deliveryId: z.ZodUUID;
    }>,
    z.ZodObject<{
      request: z.ZodObject<{
        reference: z.ZodObject<{
          environmentId: z.ZodString;
          coreId: z.ZodString;
          address: z.ZodString;
        }>;
        createdAt: z.ZodNumber;
        turn: z.ZodNumber;
        blockedAt: z.ZodNumber;
      }>;
    }>,
    z.ZodObject<{
      terminal: z.ZodObject<{
        environmentId: z.ZodString;
        coreId: z.ZodString;
        address: z.ZodString;
      }>;
    }>,
  ]
> = z.union([
  pushTargetSchema,
  z.object({ request: inboxRequestSchema }),
  z.object({ terminal: terminalReferenceSchema }),
]);
export type InboxTarget = z.infer<typeof inboxTargetSchema>;

export const deliverySchema: z.ZodObject<{
  state: z.ZodEnum<{
    unknown: "unknown";
    pending: "pending";
    submitted: "submitted";
    provider_accepted: "provider_accepted";
    failed: "failed";
    suppressed: "suppressed";
  }>;
  readAt: z.ZodNullable<z.ZodNumber>;
  handledAt: z.ZodNullable<z.ZodNumber>;
}> = z.object({
  // suppressed：当时有设备在前台查看这个终端，或电脑有人在用而设备只要离开时的已完成；没有推送，只留下去重记录。
  state: z.enum(["pending", "submitted", "provider_accepted", "failed", "unknown", "suppressed"]),
  readAt: z.number().int().nullable(),
  handledAt: z.number().int().nullable(),
});
export const inboxOpenResponseSchema: z.ZodIntersection<
  z.ZodDiscriminatedUnion<
    [
      z.ZodObject<{
        status: z.ZodLiteral<"current">;
        reference: z.ZodObject<{
          environmentId: z.ZodString;
          coreId: z.ZodString;
          address: z.ZodString;
        }>;
      }>,
      z.ZodObject<{
        status: z.ZodEnum<{
          core_unavailable: "core_unavailable";
          handled: "handled";
          superseded: "superseded";
          terminal_unavailable: "terminal_unavailable";
          unverifiable: "unverifiable";
        }>;
      }>,
    ],
    "status"
  >,
  z.ZodObject<{
    delivery: z.ZodOptional<
      z.ZodObject<{
        state: z.ZodEnum<{
          unknown: "unknown";
          pending: "pending";
          submitted: "submitted";
          provider_accepted: "provider_accepted";
          failed: "failed";
          suppressed: "suppressed";
        }>;
        readAt: z.ZodNullable<z.ZodNumber>;
        handledAt: z.ZodNullable<z.ZodNumber>;
      }>
    >;
  }>
> = inboxResolutionSchema.and(z.object({ delivery: deliverySchema.optional() }));

// ---- 推送网关（服务端 notifications）：Companion 把密封投递交给网关，网关换上 token 转给 Expo Push。----
// 路径都在 `/v1/push/environments/<环境 id>/` 下，请求由环境私钥签名（relay 的 `environmentRequestMessage`）。
// 网关只保存推送 token 和转发记录；去重、已读、核对都留在环境。

export const PUSH_GATEWAY_PREFIX = "/v1/push/environments/";

export type PushGatewayRoute =
  | { environmentId: string; action: "registration"; device: string }
  | { environmentId: string; action: "send" | "receipts" | "live-activity" };

const GATEWAY_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** `PUT` / `DELETE` 某台设备的登记，`POST` send / receipts，`PUT` / `DELETE` 实时活动上报。 */
export function pushGatewayPath(
  environmentId: string,
  ...rest: ["registrations", string] | ["send"] | ["receipts"] | ["live-activity"]
): string {
  return PUSH_GATEWAY_PREFIX + [environmentId, ...rest].map(encodeURIComponent).join("/");
}

export function readPushGatewayPath(pathname: string): PushGatewayRoute | undefined {
  if (!pathname.startsWith(PUSH_GATEWAY_PREFIX)) return;
  const [environmentId, action, device, extra] = pathname
    .slice(PUSH_GATEWAY_PREFIX.length)
    .split("/");
  if (!environmentId || !GATEWAY_ID.test(environmentId) || extra !== undefined) return;
  if (action === "registrations" && device && GATEWAY_ID.test(device))
    return { environmentId, action: "registration", device };
  if (
    (action === "send" || action === "receipts" || action === "live-activity") &&
    device === undefined
  )
    return { environmentId, action };
}

/** `PUT registrations/<设备>`：只有 token 和平台，密钥留在环境。 */
export const pushGatewayRegistrationSchema: z.ZodObject<{
  token: z.ZodString;
  platform: z.ZodEnum<{ ios: "ios"; android: "android" }>;
}> = pushRegistrationSchema.pick({ token: true, platform: true }).strict();
export type PushGatewayRegistration = z.infer<typeof pushGatewayRegistrationSchema>;

/**
 * 交给网关的 Expo Push 消息（不带 `to`）：只接受环境生成的密封提醒，可见文案只能是占位文案，
 * 网关因此不会被拿去转发明文。
 */
export const sealedPushMessageSchema: z.ZodObject<{
  ttl: z.ZodNumber;
  priority: z.ZodEnum<{ high: "high"; normal: "normal" }>;
  data: typeof pushEnvelopeSchema;
  title: z.ZodOptional<z.ZodLiteral<"Sigo">>;
  body: z.ZodOptional<
    z.ZodEnum<{
      "New notification. Open Sigo to view.": "New notification. Open Sigo to view.";
      "有新提醒，打开应用查看。": "有新提醒，打开应用查看。";
    }>
  >;
  mutableContent: z.ZodOptional<z.ZodLiteral<true>>;
  interruptionLevel: z.ZodOptional<
    z.ZodEnum<{ "time-sensitive": "time-sensitive"; active: "active"; passive: "passive" }>
  >;
  badge: z.ZodOptional<z.ZodNumber>;
  categoryId: z.ZodOptional<z.ZodLiteral<"sigo.request">>;
  collapseId: z.ZodOptional<z.ZodString>;
}> = z
  .object({
    ttl: z
      .number()
      .int()
      .min(0)
      .max(28 * 24 * 60 * 60),
    priority: z.enum(["high", "normal"]),
    data: pushEnvelopeSchema,
    title: z.literal(PUSH_PLACEHOLDER.title).optional(),
    body: z.enum(PUSH_PLACEHOLDER_BODIES).optional(),
    mutableContent: z.literal(true).optional(),
    interruptionLevel: z.enum(["time-sensitive", "active", "passive"]).optional(),
    badge: z.number().int().min(0).max(9999).optional(),
    categoryId: z.literal(PUSH_REQUEST_CATEGORY).optional(),
    collapseId: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,64}$/)
      .optional(),
  })
  .strict();
export type SealedPushMessage = z.infer<typeof sealedPushMessageSchema>;

/** `POST send`：`id` 是这次转发的标识（转发记录的主键，重放即拒绝），`device` 指向网关里的登记。 */
export const pushGatewaySendSchema: z.ZodObject<{
  id: z.ZodUUID;
  device: z.ZodString;
  message: typeof sealedPushMessageSchema;
}> = z
  .object({ id: z.uuid(), device: z.string().regex(GATEWAY_ID), message: sealedPushMessageSchema })
  .strict();
export type PushGatewaySend = z.infer<typeof pushGatewaySendSchema>;

/** `POST receipts`：只查本环境经网关转发过的 ticket。 */
export const pushGatewayReceiptsSchema: z.ZodObject<{
  ids: z.ZodArray<z.ZodString>;
}> = z.object({ ids: z.array(z.string().min(1).max(128)).min(1).max(1000) }).strict();

/** 网关自己的错误；路由不存在（旧服务没有网关）时是没有 JSON 体的 404。 */
export const pushGatewayErrorSchema: z.ZodObject<{
  error: z.ZodEnum<{
    invalid_request: "invalid_request";
    invalid_signature: "invalid_signature";
    invalid_credential: "invalid_credential";
    device_not_registered: "device_not_registered";
    duplicate: "duplicate";
    provider_unavailable: "provider_unavailable";
    rate_limited: "rate_limited";
  }>;
}> = z.object({
  error: z.enum([
    "invalid_request",
    "invalid_signature",
    "invalid_credential",
    "device_not_registered",
    "duplicate",
    "provider_unavailable",
    "rate_limited",
  ]),
});
export type PushGatewayError = z.infer<typeof pushGatewayErrorSchema>;

// ---- 锁屏实时活动（ADR-0007）：每个账号一个，汇总所有电脑。----
// 明文只有电脑数和三个计数；最前一条等你处理（标题、问题）由环境用手机的展示密钥密封，
// Widget Extension 从 App Group 文件取同一把密钥解密，解不开只显示计数。

/** ActivityKit 的属性类型名：push-to-start 的 `attributes-type`，与 Swift 里的结构体同名。 */
export const LIVE_ACTIVITY_ATTRIBUTES_TYPE = "SigoActivityAttributes";

/** 手机的一份实时活动登记：账号层的安装号，和只给实时活动用的展示密钥（不复用推送密钥）。 */
export const liveActivityKeySchema: z.ZodObject<{
  installation: z.ZodUUID;
  displayKey: z.ZodString;
}> = z.object({
  installation: z.uuid(),
  displayKey: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
});
export type LiveActivityKey = z.infer<typeof liveActivityKeySchema>;

/** 推送登记附带的实时活动登记（只有支持实时活动的 iOS 带）；旧 Companion 会忽略这一项。 */
export const pushRegistrationWithLiveActivitySchema: z.ZodObject<{
  registration: z.ZodUUID;
  encryptionKey: z.ZodString;
  token: z.ZodString;
  platform: z.ZodEnum<{ ios: "ios"; android: "android" }>;
  doneOnlyWhenAway: z.ZodDefault<z.ZodBoolean>;
  liveActivity: z.ZodOptional<typeof liveActivityKeySchema>;
}> = pushRegistrationSchema.extend({ liveActivity: liveActivityKeySchema.optional() });
export type PushRegistrationWithLiveActivity = z.infer<
  typeof pushRegistrationWithLiveActivitySchema
>;

export function liveActivityAssociatedData(installation: string): string {
  return `Sigo live activity v1\n${installation}`;
}

/** 密封在实时活动里的最前一条等你处理。Swift 端的解码与此保持一致。 */
export interface LiveActivityFront {
  title: string;
  message: string | null;
}

export const liveActivityFrontSchema: z.ZodType<LiveActivityFront> = z.object({
  title: z.string(),
  message: z.string().nullable(),
});

/** 每台安装一份的密封最前一条（base64）上限：整条实时活动推送不超过 4 KB。 */
export const MAX_SEALED_FRONT_LENGTH = 1024;
/** 一台电脑一次上报里最多带几台安装的密文：一个账号的手机不会更多，同时卡住请求体大小。 */
export const MAX_LIVE_ACTIVITY_INSTALLATIONS = 6;

const count = z.number().int().min(0).max(9999);

export const liveActivityCountsSchema: z.ZodObject<{
  waiting: z.ZodNumber;
  working: z.ZodNumber;
  doneToday: z.ZodNumber;
}> = z.object({ waiting: count, working: count, doneToday: count }).strict();
export type LiveActivityCounts = z.infer<typeof liveActivityCountsSchema>;

/**
 * 环境 `PUT live-activity`：这台电脑此刻的计数，和最前一条等你处理的密文（按安装号各一份）。
 * `since` 是那一条进入等你处理的时间，网关只用它在多台电脑之间挑最前一条，不发给 APNs。
 */
export const liveActivityReportSchema: z.ZodObject<{
  counts: typeof liveActivityCountsSchema;
  front: z.ZodNullable<
    z.ZodObject<{
      since: z.ZodNumber;
      sealed: z.ZodRecord<z.ZodUUID, z.ZodBase64>;
    }>
  >;
}> = z
  .object({
    counts: liveActivityCountsSchema,
    front: z
      .object({
        since: z.number().int().nonnegative(),
        sealed: z
          .record(z.uuid(), z.base64().min(40).max(MAX_SEALED_FRONT_LENGTH))
          .refine((sealed) => Object.keys(sealed).length <= MAX_LIVE_ACTIVITY_INSTALLATIONS),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type LiveActivityReport = z.infer<typeof liveActivityReportSchema>;

/**
 * 实时活动的 `content-state`：Swift 里 `SigoActivityAttributes.ContentState` 的同名字段。
 * `front` 是给这台安装密封的最前一条，没有等你处理或这台安装没登记密钥时为 null。
 */
export interface LiveActivityState {
  computers: number;
  waiting: number;
  working: number;
  doneToday: number;
  front: string | null;
}

/** 签发实时活动 token 的 APNs 环境：跟随构建签名的 `aps-environment`，发错主机会 BadDeviceToken。 */
export const APNS_ENVIRONMENTS = ["sandbox", "production"] as const;
export type ApnsEnvironment = (typeof APNS_ENVIRONMENTS)[number];

const apnsToken = z.string().regex(/^[0-9a-fA-F]{32,512}$/);

/**
 * 手机（账号会话）`PUT /v1/live-activity/installations/<安装号>`：登记或更新 push-to-start token，
 * 以及当前实时活动的更新 token。`activity: null` 表示实时活动已结束（被用户划掉或系统结束）。
 */
export const liveActivityInstallationSchema: z.ZodObject<{
  apnsEnvironment: z.ZodEnum<{ sandbox: "sandbox"; production: "production" }>;
  startToken: z.ZodOptional<z.ZodString>;
  activity: z.ZodOptional<z.ZodNullable<z.ZodObject<{ token: z.ZodString }>>>;
}> = z
  .object({
    apnsEnvironment: z.enum(APNS_ENVIRONMENTS),
    startToken: apnsToken.optional(),
    activity: z.object({ token: apnsToken }).strict().nullable().optional(),
  })
  .strict();
export type LiveActivityInstallation = z.infer<typeof liveActivityInstallationSchema>;

/**
 * 登记安装的回应。`active` 为 false：网关这边实时活动已结束或计数已归零，App 可以在本地结束它。
 * 旧版服务不回 `active`，App 当作不知道、不动本地的实时活动。
 */
export const liveActivityRegisteredSchema: z.ZodObject<{
  registered: z.ZodLiteral<true>;
  active: z.ZodOptional<z.ZodBoolean>;
}> = z.object({ registered: z.literal(true), active: z.boolean().optional() });
export type LiveActivityRegistered = z.infer<typeof liveActivityRegisteredSchema>;

export const LIVE_ACTIVITY_INSTALLATIONS_PREFIX = "/v1/live-activity/installations/";

export function liveActivityInstallationPath(installation: string): string {
  return LIVE_ACTIVITY_INSTALLATIONS_PREFIX + encodeURIComponent(installation);
}

export function readLiveActivityInstallationPath(pathname: string): string | undefined {
  if (!pathname.startsWith(LIVE_ACTIVITY_INSTALLATIONS_PREFIX)) return;
  const installation = pathname.slice(LIVE_ACTIVITY_INSTALLATIONS_PREFIX.length);
  return z.uuid().safeParse(installation).success ? installation : undefined;
}

// ---- 自建服务经官方网关（ADR-0007、SIGO-83）----
// 官方 App 在官方网关登记一个安装（安装号 + 只有手机知道的安装密钥），为每台电脑（每份推送登记）
// 领一份推送凭据。凭据随推送登记经端到端加密交给电脑；自建服务的 Companion 拿它把密封投递和实时活动
// 上报交给官方网关。网关只认凭据，不认来源服务器，按凭据限流；电脑撤销设备或 App 退出时凭据失效。
// 网关只存安装密钥和凭据的 SHA-256，不存原文。

/** 32 字节随机数的 base64url：安装密钥和推送凭据都是这个形状。 */
const gatewaySecret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const pushInstallationSecretSchema: z.ZodString = gatewaySecret;
export const pushCredentialSchema: z.ZodString = gatewaySecret;

export const PUSH_INSTALLATIONS_PREFIX = "/v1/push/installations/";
export const PUSH_CREDENTIAL_PATH = "/v1/push/credential";

/** 手机（安装密钥）调用的路由：`DELETE` 整个安装、`POST credentials` 领凭据、`PUT live-activity` 登记实时活动 token。 */
export interface PushInstallationRoute {
  installation: string;
  action: "installation" | "credentials" | "live-activity";
}

export function pushInstallationPath(
  installation: string,
  ...rest: [] | ["credentials"] | ["live-activity"]
): string {
  return PUSH_INSTALLATIONS_PREFIX + [installation, ...rest].map(encodeURIComponent).join("/");
}

export function readPushInstallationPath(pathname: string): PushInstallationRoute | undefined {
  if (!pathname.startsWith(PUSH_INSTALLATIONS_PREFIX)) return;
  const [installation, action, extra] = pathname.slice(PUSH_INSTALLATIONS_PREFIX.length).split("/");
  if (!installation || !z.uuid().safeParse(installation).success || extra !== undefined) return;
  if (action === undefined) return { installation, action: "installation" };
  if (action === "credentials" || action === "live-activity") return { installation, action };
}

/** Companion（推送凭据）调用的路由：`DELETE` 凭据本身、`POST send` / `receipts`、`PUT` / `DELETE live-activity`。 */
export type PushCredentialAction = "credential" | "send" | "receipts" | "live-activity";

export function pushCredentialPath(
  ...rest: [] | ["send"] | ["receipts"] | ["live-activity"]
): string {
  return [PUSH_CREDENTIAL_PATH, ...rest].join("/");
}

export function readPushCredentialPath(pathname: string): PushCredentialAction | undefined {
  if (pathname === PUSH_CREDENTIAL_PATH) return "credential";
  if (!pathname.startsWith(`${PUSH_CREDENTIAL_PATH}/`)) return;
  const action = pathname.slice(PUSH_CREDENTIAL_PATH.length + 1);
  if (action === "send" || action === "receipts" || action === "live-activity") return action;
}

/**
 * 手机 `POST installations/<安装号>/credentials`：为一份推送登记（一台电脑）领凭据。同一登记再领一次
 * 会换新凭据（旧的随即失效）并更新 token。第一次领凭据时安装随之建立，安装密钥从此固定。
 */
export const pushCredentialRequestSchema: z.ZodObject<{
  registration: z.ZodUUID;
  token: z.ZodString;
  platform: z.ZodEnum<{ ios: "ios"; android: "android" }>;
}> = pushRegistrationSchema.pick({ registration: true, token: true, platform: true }).strict();
export type PushCredentialRequest = z.infer<typeof pushCredentialRequestSchema>;

export const pushCredentialIssuedSchema: z.ZodObject<{ credential: z.ZodString }> = z.object({
  credential: pushCredentialSchema,
});

/** 推送登记里附带的凭据：哪个官方网关签发的，以及凭据本身。只有登录自建服务的官方 App 带。 */
export const gatewayCredentialSchema: z.ZodObject<{
  gateway: z.ZodString;
  credential: z.ZodString;
}> = z
  .object({
    gateway: z
      .string()
      .max(256)
      .refine((value) => {
        try {
          const url = new URL(value);
          return (
            url.origin === value &&
            (url.protocol === "https:" ||
              (url.protocol === "http:" && url.hostname === "127.0.0.1"))
          );
        } catch {
          return false;
        }
      }),
    credential: pushCredentialSchema,
  })
  .strict();
export type GatewayCredential = z.infer<typeof gatewayCredentialSchema>;

/** 带实时活动登记和官方网关凭据的推送登记；旧 Companion 会忽略这两项。 */
export const pushRegistrationForGatewaySchema: z.ZodObject<{
  registration: z.ZodUUID;
  encryptionKey: z.ZodString;
  token: z.ZodString;
  platform: z.ZodEnum<{ ios: "ios"; android: "android" }>;
  doneOnlyWhenAway: z.ZodDefault<z.ZodBoolean>;
  liveActivity: z.ZodOptional<typeof liveActivityKeySchema>;
  gatewayCredential: z.ZodOptional<typeof gatewayCredentialSchema>;
}> = pushRegistrationWithLiveActivitySchema.extend({
  gatewayCredential: gatewayCredentialSchema.optional(),
});
export type PushRegistrationForGateway = z.infer<typeof pushRegistrationForGatewaySchema>;
/** 登记的输入形状：`doneOnlyWhenAway` 可缺省（旧版 App）。 */
export type PushRegistrationForGatewayInput = z.input<typeof pushRegistrationForGatewaySchema>;

/** 凭据 `POST send`：设备由凭据决定，请求里只有转发 id 和密封消息。 */
export const pushCredentialSendSchema: z.ZodObject<{
  id: z.ZodUUID;
  message: typeof sealedPushMessageSchema;
}> = z.object({ id: z.uuid(), message: sealedPushMessageSchema }).strict();
