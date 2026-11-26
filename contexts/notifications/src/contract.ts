import {
  inboxRequestSchema,
  inboxResolutionSchema,
  terminalReferenceSchema,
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

/** 推送的可见文案：不含任何终端内容，真正的内容在密封字段里由设备解密后替换。 */
export const PUSH_PLACEHOLDER = { title: "Sigo", body: "有新提醒，打开应用查看。" } as const;
/** 设备解不开密封内容时显示的提示。 */
export const PUSH_UNREADABLE = {
  title: "Sigo",
  body: "无法解密这条提醒，打开 Sigo 重新登记提醒。",
} as const;

/**
 * 密封在推送里的明文：投递号、状态、标题、问题文本和末尾几行。`thread` 是终端的不透明标识，
 * 同一终端的提醒按它归组。
 */
export interface PushContent {
  deliveryId: string;
  state: PushAlertState;
  title: string;
  message: string | null;
  tail: string[];
  thread: string;
}

export const pushContentSchema: z.ZodType<PushContent> = z.object({
  deliveryId: z.uuid(),
  state: z.enum(PUSH_ALERT_STATES),
  title: z.string(),
  message: z.string().nullable(),
  tail: z.array(z.string()),
  thread: z.string(),
});

const STATE_LABELS: Record<PushAlertState, string> = {
  blocked: "等你处理",
  error: "出错了",
  done: "已完成",
};

/** 解密后显示的标题和正文；iOS 扩展里的 Swift 实现与此保持同一格式。 */
export function pushAlertText(content: PushContent): { title: string; body: string } {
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
