import { describe, expect, it, vi } from "vitest";

import { listDeviceSessionsEndpoint } from "../../contract";
import { createComputerApi } from "./computerApi";

const ORIGIN = "https://api.testnet.sigla.pro";
const PAIRING_ID = "p".repeat(43);
const INPUT = {
  webSecret: "s".repeat(43),
  client: "web",
  agentAddress: "0x" + "a1".repeat(20),
  agentName: "sigla-abcdef",
} as const;

function fetchOf(status: number, body: unknown) {
  const requests: { url: string; method: string; body: string }[] = [];
  const fetch = vi.fn(async (input: Request) => {
    requests.push({ url: input.url, method: input.method, body: await input.text() });
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, requests };
}

describe("登记本机出的码（ADR-0207 修订 2026-11-06）", () => {
  it("PUT /pairings/:id 带密钥与设备 agent，解出 server 定的到期时间", async () => {
    const { fetch, requests } = fetchOf(201, { expiresAt: "2026-11-06T00:02:00.000Z" });
    const registered = await createComputerApi(ORIGIN, { fetch }).registerPairing(
      PAIRING_ID,
      INPUT,
    );
    expect(registered).toEqual({ expiresAt: Date.parse("2026-11-06T00:02:00.000Z") });
    expect(requests).toEqual([
      {
        method: "PUT",
        url: `${ORIGIN}/api/user/v1/pairings/${PAIRING_ID}`,
        body: JSON.stringify(INPUT),
      },
    ]);
  });

  it("编号被占的 409 映射成带业务码的错误；响应缺到期时间 → malformed", async () => {
    const taken = fetchOf(409, { error: "PAIRING_ID_TAKEN" });
    await expect(
      createComputerApi(ORIGIN, { fetch: taken.fetch }).registerPairing(PAIRING_ID, INPUT),
    ).rejects.toMatchObject({ serverCode: "PAIRING_ID_TAKEN" });

    const broken = fetchOf(200, {});
    await expect(
      createComputerApi(ORIGIN, { fetch: broken.fetch }).registerPairing(PAIRING_ID, INPUT),
    ).rejects.toMatchObject({ kind: "malformed" });
  });
});

describe("兑换配对（ADR-0249：电脑端同样拿一对轮换凭据）", () => {
  const WIRE = {
    accessToken: "a".repeat(43),
    accessTokenExpiresAt: "2026-11-06T01:00:00.000Z",
    refreshToken: "r".repeat(43),
    sessionExpiresAt: "2026-12-06T00:00:00.000Z",
    sessionId: "session-1",
    userId: "user-1",
    client: "web",
    agentName: "sigla-abcdef",
    walletAddress: "0x" + "BB".repeat(20),
    actions: [],
  };

  it("解出 access + refresh、两个到期时间与 userId", async () => {
    const { fetch } = fetchOf(200, WIRE);
    const redeemed = await createComputerApi(ORIGIN, { fetch }).redeemPairing(
      PAIRING_ID,
      INPUT.webSecret,
    );
    expect(redeemed).toEqual({
      accessToken: WIRE.accessToken,
      accessTokenExpiresAt: Date.parse(WIRE.accessTokenExpiresAt),
      refreshToken: WIRE.refreshToken,
      sessionExpiresAt: Date.parse(WIRE.sessionExpiresAt),
      sessionId: "session-1",
      userId: "user-1",
      client: "web",
      agentName: "sigla-abcdef",
      walletAddress: "0x" + "bb".repeat(20),
      actions: [],
    });
  });

  it("缺 refresh token → malformed", async () => {
    const { refreshToken: _, ...withoutRefresh } = WIRE;
    const { fetch } = fetchOf(200, withoutRefresh);
    await expect(
      createComputerApi(ORIGIN, { fetch }).redeemPairing(PAIRING_ID, INPUT.webSecret),
    ).rejects.toMatchObject({ kind: "malformed" });
  });
});

describe("本人设备会话（契约门 `GET /me/sessions`，ADR-0319）", () => {
  const [example] = listDeviceSessionsEndpoint.examples;

  it("带 Bearer 取列表；契约样例解成领域形（location → ipGeo、地址小写），多出来的字段剥掉", async () => {
    const wire = example.response.items.map((item) => ({ ...item, addedLater: "x" }));
    const { fetch, requests } = fetchOf(200, { items: wire, addedLater: 1 });
    const sessions = await createComputerApi(ORIGIN, { fetch }).listSessions("t".repeat(43));
    expect(requests).toEqual([
      { method: "GET", url: `${ORIGIN}/api/user/v1/me/sessions`, body: "" },
    ]);
    expect(sessions).toEqual(
      example.response.items.map((item) => {
        const { location, ...rest } = item;
        return { ...rest, ipGeo: location, agentAddress: item.agentAddress?.toLowerCase() ?? null };
      }),
    );
  });

  it("响应不合契约 → malformed；401 → unauthorized", async () => {
    const broken = fetchOf(200, { items: [{ sessionId: "s" }] });
    await expect(
      createComputerApi(ORIGIN, { fetch: broken.fetch }).listSessions("t".repeat(43)),
    ).rejects.toMatchObject({ kind: "malformed" });
    const expired = fetchOf(401, { error: "SESSION_INVALID" });
    await expect(
      createComputerApi(ORIGIN, { fetch: expired.fetch }).listSessions("t".repeat(43)),
    ).rejects.toMatchObject({ kind: "unauthorized" });
  });
});
