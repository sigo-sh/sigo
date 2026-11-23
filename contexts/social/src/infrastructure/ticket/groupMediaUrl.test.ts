import { describe, expect, it } from "vitest";

import { signGroupMediaUrl, verifyGroupMediaUrl } from "./groupMediaUrl";
import { signGroupTicket, verifyGroupTicket } from "./groupTicket";

const SECRET = "test-secret";
const claims = {
  groupId: "grp_01JZ0000000000000000000000",
  messageId: "01JZ0000000000000000000003",
  position: 1,
  ref: "ch_01JZ0000000000000000000001/01JZ0000000000000000000002",
  expiresAt: 2_000_000_000_000,
};

function parse(url: string) {
  const parsed = new URL(url, "https://api.test");
  const [, , , , , groupId, , messageId, position] = parsed.pathname.split("/");
  return {
    groupId: groupId!,
    messageId: messageId!,
    position: Number(position),
    ref: parsed.searchParams.get("r") ?? "",
    expiresAt: parsed.searchParams.get("e") ?? "",
    signature: parsed.searchParams.get("s") ?? "",
  };
}

describe("群图片签名 URL", () => {
  it("签出的路径按群 / 消息 / 位置落在 /api/social/v1/groups/…/media 下，原样验签通过", async () => {
    const url = await signGroupMediaUrl(SECRET, claims);
    expect(
      url.startsWith(`/api/social/v1/groups/${claims.groupId}/media/${claims.messageId}/1?`),
    ).toBe(true);
    expect(await verifyGroupMediaUrl(SECRET, { ...parse(url), nowMs: claims.expiresAt - 1 })).toBe(
      true,
    );
  });

  it("过期、换位置、换引用、换消息、换密钥、篡改签名都拒绝", async () => {
    const input = parse(await signGroupMediaUrl(SECRET, claims));
    const now = claims.expiresAt - 1;
    expect(await verifyGroupMediaUrl(SECRET, { ...input, nowMs: claims.expiresAt })).toBe(false);
    expect(await verifyGroupMediaUrl(SECRET, { ...input, position: 0, nowMs: now })).toBe(false);
    expect(
      await verifyGroupMediaUrl(SECRET, {
        ...input,
        ref: "ch_01JZ0000000000000000000001/01JZ0000000000000000000009",
        nowMs: now,
      }),
    ).toBe(false);
    expect(
      await verifyGroupMediaUrl(SECRET, {
        ...input,
        messageId: "01JZ0000000000000000000004",
        nowMs: now,
      }),
    ).toBe(false);
    expect(
      await verifyGroupMediaUrl(SECRET, {
        ...input,
        expiresAt: String(claims.expiresAt + 3_600_000),
        nowMs: now,
      }),
    ).toBe(false);
    expect(await verifyGroupMediaUrl("other-secret", { ...input, nowMs: now })).toBe(false);
    const flipped = (input.signature[0] === "A" ? "B" : "A") + input.signature.slice(1);
    expect(await verifyGroupMediaUrl(SECRET, { ...input, signature: flipped, nowMs: now })).toBe(
      false,
    );
    expect(await verifyGroupMediaUrl(SECRET, { ...input, signature: "", nowMs: now })).toBe(false);
  });

  it("与分片票据共用密钥也互不冒充：票据签名过不了图片验签", async () => {
    const ticket = await signGroupTicket(SECRET, {
      groupId: claims.groupId,
      shard: 0,
      userId: "u1",
      role: "member",
      expiresAt: claims.expiresAt,
    });
    const [, ticketSignature] = ticket.split(".");
    const input = parse(await signGroupMediaUrl(SECRET, claims));
    expect(
      await verifyGroupMediaUrl(SECRET, {
        ...input,
        signature: ticketSignature!,
        nowMs: claims.expiresAt - 1,
      }),
    ).toBe(false);
    expect(
      await verifyGroupTicket(SECRET, `${input.signature}.${input.signature}`, {
        groupId: claims.groupId,
        nowMs: 0,
      }),
    ).toBeNull();
  });
});
