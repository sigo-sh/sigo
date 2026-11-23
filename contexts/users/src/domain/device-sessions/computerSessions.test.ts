import { describe, expect, it } from "vitest";

import { computerDevicesOf, phoneSessionsOf } from "./computerSessions";
import type { DeviceSession } from "./deviceSession";

const NOW = Date.parse("2026-10-25T00:00:00.000Z");
const ON_CHAIN = "0x1111111111111111111111111111111111111111";

function session(overrides: Partial<DeviceSession>): DeviceSession {
  return {
    sessionId: "s",
    client: "web",
    deviceLabel: "Chrome on macOS",
    ua: null,
    ipGeo: null,
    agentAddress: "0x9999999999999999999999999999999999999999",
    agentName: "sigla-oldmac",
    createdAt: "2026-10-01T00:00:00.000Z",
    lastSeenAt: null,
    expiresAt: "2026-10-31T00:00:00.000Z",
    endedAt: null,
    agentRevokedAt: null,
    current: false,
    ...overrides,
  };
}

describe("computerDevicesOf（两端设备列表里的电脑）", () => {
  it("活着的会话 = 已登录；已登出 / 已过期但 agent 仍在链上 = 待撤销；手机、已撤销、已从链上消失的不列", () => {
    const devices = computerDevicesOf(
      [
        session({ sessionId: "live" }),
        session({ sessionId: "phone", client: "mobile" }),
        session({ sessionId: "revoked", agentRevokedAt: "2026-10-20T00:00:00.000Z" }),
        session({
          sessionId: "pending",
          endedAt: "2026-10-20T00:00:00.000Z",
          agentAddress: ON_CHAIN,
        }),
        session({ sessionId: "gone", endedAt: "2026-10-20T00:00:00.000Z" }),
        session({
          sessionId: "expired",
          expiresAt: "2026-10-24T00:00:00.000Z",
          agentAddress: "0x2222222222222222222222222222222222222222",
        }),
        session({ sessionId: "expired-gone", expiresAt: "2026-10-24T00:00:00.000Z" }),
      ],
      [
        { address: ON_CHAIN, name: "sigla-oldmac", validUntil: 1_800_000_000_000 },
        { address: "0x2222222222222222222222222222222222222222", name: "sigla-abcdef" },
      ],
      NOW,
    );
    expect(devices.map((device) => [device.session.sessionId, device.state])).toEqual([
      ["live", "active"],
      ["pending", "revokePending"],
      ["expired", "revokePending"],
    ]);
  });

  it("agent 到期取链上 validUntil；未上链（未入金登录、没开过交易）为 null", () => {
    const [onChain, offChain] = computerDevicesOf(
      [
        session({ sessionId: "a", agentAddress: ON_CHAIN.toUpperCase().replace("0X", "0x") }),
        session({ sessionId: "b", createdAt: "2026-09-01T00:00:00.000Z" }),
      ],
      [{ address: ON_CHAIN, name: "sigla-oldmac", validUntil: 1_800_000_000_000 }],
      NOW,
    );
    expect(onChain).toMatchObject({ agentOnChain: true, agentExpiresAt: 1_800_000_000_000 });
    expect(offChain).toMatchObject({ agentOnChain: false, agentExpiresAt: null });
  });

  it("5 分钟内活跃过的已登录电脑标「Active now」", () => {
    const [recent, idle] = computerDevicesOf(
      [
        session({ sessionId: "recent", lastSeenAt: "2026-10-24T23:57:00.000Z" }),
        session({ sessionId: "idle", lastSeenAt: "2026-10-24T23:50:00.000Z" }),
      ],
      [],
      NOW,
    );
    expect([recent?.activeNow, idle?.activeNow]).toEqual([true, false]);
  });

  it("链上 agent 已过 validUntil（未剪枝）：不能交易，不算待撤销", () => {
    const devices = computerDevicesOf(
      [
        session({
          sessionId: "stale",
          endedAt: "2026-10-20T00:00:00.000Z",
          agentAddress: ON_CHAIN,
        }),
        session({ sessionId: "live", agentAddress: ON_CHAIN }),
      ],
      [{ address: ON_CHAIN, name: "sigla-oldmac", validUntil: NOW - 1 }],
      NOW,
    );
    expect(devices.map((device) => [device.session.sessionId, device.agentOnChain])).toEqual([
      ["live", false],
    ]);
  });

  it("本机排最前，其余已登录按最近活跃，待撤销垫底", () => {
    const devices = computerDevicesOf(
      [
        session({
          sessionId: "pending",
          endedAt: "2026-10-20T00:00:00.000Z",
          agentAddress: ON_CHAIN,
        }),
        session({ sessionId: "older", lastSeenAt: "2026-10-22T00:00:00.000Z" }),
        session({ sessionId: "newer", lastSeenAt: "2026-10-24T00:00:00.000Z" }),
        session({ sessionId: "me", current: true, lastSeenAt: "2026-10-01T00:00:00.000Z" }),
      ],
      [{ address: ON_CHAIN, name: "sigla-oldmac" }],
      NOW,
    );
    expect(devices.map((device) => device.session.sessionId)).toEqual([
      "me",
      "newer",
      "older",
      "pending",
    ]);
  });
});

describe("phoneSessionsOf", () => {
  it("只列还登着的手机会话", () => {
    const phones = phoneSessionsOf(
      [
        session({ sessionId: "phone", client: "mobile" }),
        session({ sessionId: "old", client: "mobile", endedAt: "2026-10-20T00:00:00.000Z" }),
        session({ sessionId: "expired", client: "mobile", expiresAt: "2026-10-24T00:00:00.000Z" }),
        session({ sessionId: "web" }),
      ],
      NOW,
    );
    expect(phones.map((item) => item.sessionId)).toEqual(["phone"]);
  });
});
