import { describe, expect, it } from "vitest";

import { decodePhoneSignRequest, decodePhoneSignRequests } from "./pairingWire";

function item(kind: string, requestId: string) {
  return {
    requestId,
    kind,
    payload: { actions: [] },
    initiator: { client: "web", deviceLabel: "Chrome on macOS" },
    createdAt: "2026-10-31T00:00:00.000Z",
    expiresAt: "2026-10-31T00:02:00.000Z",
    status: "pending",
  };
}

describe("decodePhoneSignRequests", () => {
  it("不认识的种类整条跳过，其余照常解（server 先于 App 上新种类，SIGLA-1830）", () => {
    const known = "6f9c1d2e-3b4a-4c5d-8e6f-7a8b9c0d1e2f";
    const decoded = decodePhoneSignRequests({
      items: [item("futureKind", "1f9c1d2e-3b4a-4c5d-8e6f-7a8b9c0d1e2f"), item("withdraw", known)],
    });
    expect(decoded.map((request) => request.requestId)).toEqual([known]);
  });
});

describe("待签请求发起方的位置 / 同网（SIGLA-2113）", () => {
  const id = "6f9c1d2e-3b4a-4c5d-8e6f-7a8b9c0d1e2f";
  function withInitiator(initiator: Record<string, unknown>) {
    return {
      ...item("withdraw", id),
      initiator: { client: "web", deviceLabel: "Chrome on macOS", ...initiator },
    };
  }

  it("字段齐：城市与同网原样解出", () => {
    expect(
      decodePhoneSignRequest(withInitiator({ city: "Singapore, SG", sameNetwork: true })).initiator,
    ).toEqual({
      client: "web",
      deviceLabel: "Chrome on macOS",
      city: "Singapore, SG",
      sameNetwork: true,
    });
    expect(
      decodePhoneSignRequest(withInitiator({ city: null, sameNetwork: false })).initiator,
    ).toMatchObject({ city: null, sameNetwork: false });
  });

  it("旧 server 不带这两项 ⇒ null", () => {
    expect(decodePhoneSignRequest(item("withdraw", id)).initiator).toMatchObject({
      city: null,
      sameNetwork: null,
    });
  });

  it("类型 / 长度不对 ⇒ 降级 null，整条请求照常解", () => {
    expect(
      decodePhoneSignRequest(withInitiator({ city: 42, sameNetwork: "yes" })).initiator,
    ).toMatchObject({ city: null, sameNetwork: null });
    expect(
      decodePhoneSignRequests({
        items: [withInitiator({ city: "x".repeat(121), sameNetwork: 1 })],
      })[0]?.initiator,
    ).toMatchObject({ city: null, sameNetwork: null });
  });
});
