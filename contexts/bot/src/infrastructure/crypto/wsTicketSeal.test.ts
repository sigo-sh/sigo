import { describe, expect, it } from "vitest";

import { CredentialKekError } from "@sigla/shared-kernel/server";

import { deriveWsTicketKey, openWsTicket, sealWsTicket } from "./wsTicketSeal";

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const RAW = "r".repeat(43);

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** 末字符只翻最低位：32 字节的 base64url 末字符低 2 位是填充位，解码后字节不变。 */
function flipPaddingBit(text: string): string {
  return text.slice(0, -1) + ALPHABET[ALPHABET.indexOf(text.at(-1)!) ^ 1]!;
}

function kekSecret(version: number, fill: number): string {
  return `${version}:${btoa(String.fromCharCode(...new Uint8Array(32).fill(fill)))}`;
}

describe("WS ticket 签名（Worker 自证前缀，SIGLA-1666）", () => {
  it("签出的 ticket 原样验回 user_id 与原文", async () => {
    const key = await deriveWsTicketKey(kekSecret(1, 7));
    const ticket = await sealWsTicket(key, USER, RAW);
    expect(ticket).toMatch(new RegExp(`^${USER}\\.${RAW}\\.[A-Za-z0-9_-]{43}$`));
    await expect(openWsTicket(key, ticket)).resolves.toEqual({ userId: USER, raw: RAW });
  });

  it("改前缀 / 改原文 / 改 MAC / 缺 MAC 都拒", async () => {
    const key = await deriveWsTicketKey(kekSecret(1, 7));
    const ticket = await sealWsTicket(key, USER, RAW);
    const [, raw, mac] = ticket.split(".") as [string, string, string];
    await expect(openWsTicket(key, `${OTHER}.${raw}.${mac}`)).resolves.toBeNull();
    await expect(openWsTicket(key, `${USER}.${"s".repeat(43)}.${mac}`)).resolves.toBeNull();
    await expect(openWsTicket(key, `${USER}.${raw}.${"A".repeat(43)}`)).resolves.toBeNull();
    await expect(openWsTicket(key, `${USER}.${raw}`)).resolves.toBeNull();
  });

  it("只认规范 base64url：MAC 末字符只改填充位的变体也拒（SIGLA-2510）", async () => {
    const key = await deriveWsTicketKey(kekSecret(1, 7));
    const ticket = await sealWsTicket(key, USER, RAW);
    await expect(openWsTicket(key, flipPaddingBit(ticket))).resolves.toBeNull();
  });

  it("另一把 KEK 派生的 key 验不过（轮换后旧票失效）", async () => {
    const ticket = await sealWsTicket(await deriveWsTicketKey(kekSecret(1, 7)), USER, RAW);
    await expect(
      openWsTicket(await deriveWsTicketKey(kekSecret(2, 9)), ticket),
    ).resolves.toBeNull();
  });

  it("KEK 格式不对 → CredentialKekError", async () => {
    await expect(deriveWsTicketKey("nope")).rejects.toBeInstanceOf(CredentialKekError);
  });
});
