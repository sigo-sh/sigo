import { accountProviderSchema, MOBILE_SCHEME } from "@herdbeat/accounts/contract";
import { isRelayId, readRelayOrigin } from "@herdbeat/relay/contract";
import { z } from "zod";

import { deviceKindSchema, deviceLabelSchema, proofSchema, token } from "./proof.ts";

// AddDeviceTicket：环境本机签发、扫码兑换的一次性凭据（「添加手机」二维码）。

/** 二维码 5 分钟内有效。 */
export const ADD_DEVICE_TICKET_LIFETIME_MS: number = 5 * 60 * 1000;

/**
 * `/api/ticket`：扫码的设备在端到端加密隧道里出示 AddDeviceTicket 与 `ticket` 用途的持钥证明。
 * 兑换等同已批准：不论 AccessPolicy，设备直接成为已确认的受信设备并拿到 AccessSession（200 `{ trusted: true }`）。
 * ticket 不存在、已用过或已过期 403 `invalid_ticket`；设备被本机撤销过 403 `device_revoked`（ticket 不消耗）。
 */
export const ticketRedemptionSchema: z.ZodObject<{
  challenge: z.ZodString;
  key: z.ZodObject<{
    kty: z.ZodLiteral<"EC">;
    crv: z.ZodLiteral<"P-256">;
    x: z.ZodString;
    y: z.ZodString;
  }>;
  signature: z.ZodString;
  ticket: z.ZodString;
  device: z.ZodOptional<typeof deviceLabelSchema>;
}> = proofSchema.extend({ ticket: token, device: deviceLabelSchema.optional() });
export type TicketRedemption = z.infer<typeof ticketRedemptionSchema>;
export type TicketRejection = "invalid_ticket" | "device_revoked";

/** 环境本机查看自己签出的 ticket：等待扫码、已被某台设备兑换、或已过期（含被作废）。 */
export const ticketStatusSchema: z.ZodDiscriminatedUnion<
  [
    z.ZodObject<{ state: z.ZodLiteral<"waiting">; expiresAt: z.ZodNumber }>,
    z.ZodObject<{
      state: z.ZodLiteral<"redeemed">;
      device: z.ZodObject<{
        name: z.ZodNullable<z.ZodString>;
        kind: z.ZodNullable<typeof deviceKindSchema>;
      }>;
    }>,
    z.ZodObject<{ state: z.ZodLiteral<"expired"> }>,
  ],
  "state"
> = z.discriminatedUnion("state", [
  z.object({ state: z.literal("waiting"), expiresAt: z.number().int() }),
  z.object({
    state: z.literal("redeemed"),
    device: z.object({ name: z.string().nullable(), kind: deviceKindSchema.nullable() }),
  }),
  z.object({ state: z.literal("expired") }),
]);
export type TicketStatus = z.infer<typeof ticketStatusSchema>;

/**
 * 添加设备二维码的内容：服务、环境、环境公钥指纹（`environmentKeyFingerprint`）、AddDeviceTicket、
 * 一次性账号登录交接凭据，以及给扫码方确认页显示的账号名、登录方式、电脑名和账号里的电脑数。
 * 显示字段只用于让用户辨认「是不是我的电脑」，不参与任何信任判断。
 */
export const addDeviceCodeSchema: z.ZodObject<{
  service: z.ZodString;
  environmentId: z.ZodString;
  fingerprint: z.ZodString;
  ticket: z.ZodString;
  login: z.ZodString;
  account: z.ZodString;
  provider: z.ZodOptional<z.ZodEnum<{ github: "github"; google: "google"; apple: "apple" }>>;
  computer: z.ZodString;
  computers: z.ZodOptional<z.ZodNumber>;
}> = z.object({
  service: z.string().refine((value) => readRelayOrigin(value)?.origin === value),
  environmentId: z.string().refine(isRelayId),
  fingerprint: token,
  ticket: token,
  login: token,
  account: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
  provider: accountProviderSchema.optional(),
  computer: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u),
  computers: z.number().int().positive().max(999).optional(),
});
export type AddDeviceCode = z.infer<typeof addDeviceCodeSchema>;

/** 二维码里的深链主机名：`herdbeat://add?…`。 */
const ADD_DEVICE_HOST = "add";

/** 二维码内容：`herdbeat://add?s=&e=&k=&t=&l=&a=&p=&c=&n=`（短参数名让二维码更稀疏、好扫）。 */
export function addDeviceLink(code: AddDeviceCode): string {
  const params = new URLSearchParams({
    s: code.service,
    e: code.environmentId,
    k: code.fingerprint,
    t: code.ticket,
    l: code.login,
    a: code.account,
  });
  if (code.provider) params.set("p", code.provider);
  params.set("c", code.computer);
  if (code.computers !== undefined) params.set("n", String(code.computers));
  return `${MOBILE_SCHEME}://${ADD_DEVICE_HOST}?${params.toString()}`;
}

/** 读扫到的二维码或深链；不是添加设备链接或字段不合法时返回 undefined。 */
export function readAddDeviceLink(link: string): AddDeviceCode | undefined {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return;
  }
  if (url.protocol !== `${MOBILE_SCHEME}:` || url.hostname !== ADD_DEVICE_HOST) return;
  const read = (name: string) => url.searchParams.get(name) ?? undefined;
  const computers = read("n");
  const parsed = addDeviceCodeSchema.safeParse({
    service: read("s"),
    environmentId: read("e"),
    fingerprint: read("k"),
    ticket: read("t"),
    login: read("l"),
    account: read("a"),
    provider: read("p"),
    computer: read("c"),
    computers: computers === undefined ? undefined : Number(computers),
  });
  return parsed.success ? parsed.data : undefined;
}

function decodeBase64url(value: string): Uint8Array {
  const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function encodeBase64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/**
 * 环境公钥指纹：raw P-256 公钥（pin 的 base64url 解码）的 SHA-256，base64url。
 * 哈希由调用方提供（环境 node:crypto，手机 noble），本函数保持纯函数。
 */
export async function environmentKeyFingerprint(
  pin: string,
  sha256: (bytes: Uint8Array) => Uint8Array | Promise<Uint8Array>,
): Promise<string> {
  return encodeBase64url(await sha256(decodeBase64url(pin)));
}
