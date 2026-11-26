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
}> = z.object({
  registration: z.uuid(),
  encryptionKey: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
  token: z
    .string()
    .max(256)
    .regex(/^(?:Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$/),
  platform: z.enum(PUSH_PLATFORMS),
});
export type PushRegistration = z.infer<typeof pushRegistrationSchema>;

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

/** 推送的可见文案：不含任何终端内容，真正的内容在密封字段里由设备解密后替换。 */
export const PUSH_PLACEHOLDER = { title: "Sigo", body: "有新提醒，打开应用查看。" } as const;
/** 设备解不开密封内容时显示的提示。 */
export const PUSH_UNREADABLE = {
  title: "Sigo",
  body: "无法解密这条提醒，打开 Sigo 重新登记提醒。",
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
  blocked: "等你处理",
  error: "出错了",
  done: "已完成",
  handled: "已在别处处理",
};

/** 解密后显示的标题和正文；iOS 扩展里的 Swift 实现与此保持同一格式。 */
export function pushAlertText(content: PushContent): { title: string; body: string } {
  if (content.state === "handled") return { title: content.title, body: STATE_LABELS.handled };
  return {
    title: content.title,
    body: [content.message?.trim() || STATE_LABELS[content.state], ...content.tail].join("\n"),
  };
}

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
  // suppressed：当时有设备在前台查看这个终端，没有推送，只留下去重记录。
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
  body: z.ZodOptional<z.ZodLiteral<"有新提醒，打开应用查看。">>;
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
    body: z.literal(PUSH_PLACEHOLDER.body).optional(),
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
    device_not_registered: "device_not_registered";
    duplicate: "duplicate";
    provider_unavailable: "provider_unavailable";
    rate_limited: "rate_limited";
  }>;
}> = z.object({
  error: z.enum([
    "invalid_request",
    "invalid_signature",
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

export const LIVE_ACTIVITY_INSTALLATIONS_PREFIX = "/v1/live-activity/installations/";

export function liveActivityInstallationPath(installation: string): string {
  return LIVE_ACTIVITY_INSTALLATIONS_PREFIX + encodeURIComponent(installation);
}

export function readLiveActivityInstallationPath(pathname: string): string | undefined {
  if (!pathname.startsWith(LIVE_ACTIVITY_INSTALLATIONS_PREFIX)) return;
  const installation = pathname.slice(LIVE_ACTIVITY_INSTALLATIONS_PREFIX.length);
  return z.uuid().safeParse(installation).success ? installation : undefined;
}
