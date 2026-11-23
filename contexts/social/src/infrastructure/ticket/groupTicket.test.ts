import { describe, expect, it } from "vitest";

import { signGroupTicket, verifyGroupTicket, type GroupTicketClaims } from "./groupTicket";

const SECRET = "test-secret";
const GROUP = "grp_01KS1G1A0000000000000000AA";
const NOW = 1_800_000_000_000;
const claims: GroupTicketClaims = {
  groupId: GROUP,
  shard: 0,
  userId: "user-1",
  role: "member",
  expiresAt: NOW + 60_000,
};

describe("群分片票据", () => {
  it("签出的票据能验回同一份声明", async () => {
    const ticket = await signGroupTicket(SECRET, claims);
    expect(await verifyGroupTicket(SECRET, ticket, { groupId: GROUP, nowMs: NOW })).toEqual(claims);
  });

  it("过期、换群、换密钥、篡改载荷都验不过", async () => {
    const ticket = await signGroupTicket(SECRET, claims);
    expect(
      await verifyGroupTicket(SECRET, ticket, { groupId: GROUP, nowMs: claims.expiresAt }),
    ).toBeNull();
    expect(
      await verifyGroupTicket(SECRET, ticket, {
        groupId: "grp_01KS1G1A0000000000000000AB",
        nowMs: NOW,
      }),
    ).toBeNull();
    expect(await verifyGroupTicket("other", ticket, { groupId: GROUP, nowMs: NOW })).toBeNull();
    const [, signature] = ticket.split(".");
    const forged = await signGroupTicket("attacker", { ...claims, role: "owner" });
    const [forgedPayload] = forged.split(".");
    expect(
      await verifyGroupTicket(SECRET, `${forgedPayload}.${signature}`, {
        groupId: GROUP,
        nowMs: NOW,
      }),
    ).toBeNull();
    expect(await verifyGroupTicket(SECRET, "garbage", { groupId: GROUP, nowMs: NOW })).toBeNull();
  });
});
