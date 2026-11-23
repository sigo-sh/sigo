import { z } from "zod";

import { isSupportedLocale } from "@sigla/i18n-locales/server";

import { pushKind, type PushKind } from "./pushKinds";

export const opaqueId = z.uuid();
export const localeSchema = z.string().refine(isSupportedLocale);
export const expoToken = z
  .string()
  .max(250)
  .regex(/^(?:ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$/);

/** 开通：Bearer = 当前账户的 users 会话（只在这一次用），回这次订阅专用的管理凭据。 */
export const openSubscriptionSchema = z.strictObject({
  installationId: opaqueId,
  token: expoToken,
  locale: localeSchema,
  platform: z.enum(["ios", "android"]),
  kind: pushKind,
});
export type OpenSubscriptionInput = z.infer<typeof openSubscriptionSchema>;

/** 换 token / 同步 locale：只认管理凭据，作用于该订阅所在设备。 */
export const deviceUpdateSchema = z
  .strictObject({ token: expoToken.optional(), locale: localeSchema.optional() })
  .refine((value) => value.token !== undefined || value.locale !== undefined);
export type DeviceUpdateInput = z.infer<typeof deviceUpdateSchema>;

/** 推送设备（一个 App 安装 × 一个 Expo token）。 */
export interface PushDevice {
  device_id: string;
  installation_id: string;
  expo_token: string;
  platform: "ios" | "android";
  locale: string;
  disabled_at: string | null;
  created_at: string;
  updated_at: string;
}

/** 订阅 = 设备 × `user_id` × 种类；之后的管理只认 `management_hash` 对应的凭据。 */
export interface PushSubscription {
  subscription_id: string;
  device_id: string;
  user_id: string;
  kind: PushKind;
  management_hash: string;
  created_at: string;
  revoked_at: string | null;
  login_device_id: string | null;
  login_generation: number | null;
}

/** 一条订阅所在设备的投递目标（含开通时记下的登录设备与代次：登录失效的设备不投）。 */
export interface PushTarget {
  device_id: string;
  expo_token: string;
  locale: string;
  installation_id: string;
  login_device_id: string | null;
  login_generation: number | null;
}

/** 会话型推送（私信 / 已读同步）用的设备：多带平台（iOS 才发 badge-only）。 */
export interface ConversationDevice {
  device_id: string;
  expo_token: string;
  platform: "ios" | "android";
  installation_id: string;
  login_device_id: string | null;
  login_generation: number | null;
}
