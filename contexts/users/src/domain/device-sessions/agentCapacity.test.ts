import { describe, expect, it } from "vitest";

import { computerAgentCapacity, defaultReplacement } from "./agentCapacity";
import type { DeviceSession } from "./deviceSession";

function computer(sessionId: string, agentAddress: string, agentName: string): DeviceSession {
  return {
    sessionId,
    client: "web",
    deviceLabel: "Chrome on macOS",
    ua: null,
    ipGeo: null,
    agentAddress,
    agentName,
    createdAt: "2026-10-01T00:00:00.000Z",
    lastSeenAt: null,
    expiresAt: "2026-10-31T00:00:00.000Z",
    endedAt: null,
    agentRevokedAt: null,
    current: false,
  };
}

const A = "0x" + "a1".repeat(20);
const B = "0x" + "b2".repeat(20);
const MOBILE = { address: "0x" + "01".repeat(20), name: "sigla-mobile" };
const BOT = { address: "0x" + "02".repeat(20), name: "sigla-bot" };

describe("computerAgentCapacity（名额以链上 extraAgents 为准，SIGLA-1700 实测）", () => {
  it("链上 named 不足 3 把 → 不满；unnamed 不占 named 名额", () => {
    expect(
      computerAgentCapacity(
        [MOBILE, BOT, { address: B, name: "" }],
        [computer("s1", A, "sigla-aaaaaa")],
      ),
    ).toEqual({ full: false, evictable: [] });
  });

  it("满 3 把 → full，可顶掉的只有链上还挂着的 Sigla 电脑（第三方 agent 顶不掉）", () => {
    const capacity = computerAgentCapacity(
      [MOBILE, BOT, { address: A.toUpperCase().replace("0X", "0x"), name: "sigla-aaaaaa" }],
      [computer("s1", A, "sigla-aaaaaa"), computer("s2", B, "sigla-bbbbbb")],
    );
    expect(capacity.full).toBe(true);
    expect(capacity.evictable.map((item) => item.sessionId)).toEqual(["s1"]);
  });

  it("满额全是第三方 agent → full 且没有可顶掉的", () => {
    expect(
      computerAgentCapacity(
        [MOBILE, BOT, { address: B, name: "Mobile QR" }],
        [computer("s1", A, "sigla-aaaaaa")],
      ),
    ).toEqual({ full: true, evictable: [] });
  });
});

describe("defaultReplacement（满额自动顶掉最久未活跃的电脑，ADR-0208 §4）", () => {
  const seen = (session: DeviceSession, lastSeenAt: string | null): DeviceSession => ({
    ...session,
    lastSeenAt,
  });

  it("不满额 → 不顶替", () => {
    expect(
      defaultReplacement({ full: false, evictable: [computer("s1", A, "sigla-aaaaaa")] }),
    ).toBe(null);
  });

  it("满额且没有可顶掉的 → null（壳出「没有可顶替名额」例外页）", () => {
    expect(defaultReplacement({ full: true, evictable: [] })).toBe(null);
  });

  it("满额 → last_seen_at 最早的那台；从没活跃过的按创建时间算", () => {
    const recent = seen(computer("recent", A, "sigla-aaaaaa"), "2026-10-20T00:00:00.000Z");
    const stale = seen(computer("stale", B, "sigla-bbbbbb"), "2026-10-05T00:00:00.000Z");
    const never = {
      ...computer("never", B, "sigla-cccccc"),
      createdAt: "2026-10-10T00:00:00.000Z",
    };
    expect(defaultReplacement({ full: true, evictable: [recent, stale, never] })?.sessionId).toBe(
      "stale",
    );
    expect(
      defaultReplacement({
        full: true,
        evictable: [recent, { ...never, createdAt: "2026-10-01T00:00:00.000Z" }],
      })?.sessionId,
    ).toBe("never");
  });
});
