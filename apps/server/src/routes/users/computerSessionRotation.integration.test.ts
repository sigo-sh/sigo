/**
 * Web / 桌面扫码配对的设备会话接入轮换凭据（SIGLA-2067，ADR-0249 §3）：配对签发一对 token，刷新轮换但不延长会话；
 * 手机签名续期后同一条会话的 refresh token 继续刷新到新的到期时间；重用检测与 mobile 相同。只经 HTTP 路由观察。
 */
import { env } from "cloudflare:workers";
import { parseSignature } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  call,
  clock,
  pairComputer,
  phoneLogin,
  redeem,
  resetUsers,
} from "./testing/pairingTestKit";

beforeEach(resetUsers);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NEW_AGENT = `0x${"c3".repeat(20)}` as const;

interface ComputerSession {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  sessionExpiresAt: string;
  sessionId: string;
  userId: string;
  walletAddress: string;
}

interface Refreshed {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  sessionExpiresAt: string;
  user: { userId: string };
}

async function pairedComputer() {
  const phone = await phoneLogin();
  const { pairing } = await pairComputer(phone);
  const response = await redeem(pairing);
  expect(response.status).toBe(200);
  return { phone, web: await response.json<ComputerSession>() };
}

function refresh(refreshToken: string) {
  return call("/auth/refresh", "POST", { refreshToken });
}

async function refreshed(refreshToken: string): Promise<Refreshed> {
  const response = await refresh(refreshToken);
  expect(response.status).toBe(200);
  return response.json<Refreshed>();
}

function renewTypedData(agentName: string, validUntil: number) {
  return {
    domain: {
      name: "HyperliquidSignTransaction",
      version: "1",
      chainId: 421614,
      verifyingContract: "0x0000000000000000000000000000000000000000",
    },
    types: {
      "HyperliquidTransaction:ApproveAgent": [
        { name: "hyperliquidChain", type: "string" },
        { name: "agentAddress", type: "address" },
        { name: "agentName", type: "string" },
        { name: "nonce", type: "uint64" },
      ],
    },
    primaryType: "HyperliquidTransaction:ApproveAgent",
    message: {
      hyperliquidChain: "Testnet",
      agentAddress: NEW_AGENT,
      agentName: `${agentName} valid_until ${validUntil}`,
      nonce: clock.now(),
    },
  } as const;
}

/** 手机签同名 approveAgent 续期请求，电脑凭它把会话延到新 agent 的有效期。 */
async function renew(
  phone: Awaited<ReturnType<typeof phoneLogin>>,
  accessToken: string,
): Promise<string> {
  const typedData = renewTypedData("sigla-abcdef", clock.now() + 30 * DAY);
  const created = await (
    await call(
      "/me/sign-requests",
      "POST",
      { kind: "renew", payload: { actions: [typedData] } },
      accessToken,
    )
  ).json<{ requestId: string }>();
  const signature = parseSignature(await phone.account.signTypedData(typedData as never));
  await call(
    `/me/sign-requests/${created.requestId}/signature`,
    "POST",
    { signatures: [{ r: signature.r, s: signature.s, v: Number(signature.v) }] },
    phone.token,
  );
  const response = await call(
    "/me/sessions/current/renewal",
    "POST",
    { requestId: created.requestId },
    accessToken,
  );
  expect(response.status).toBe(200);
  return (await response.json<{ expiresAt: string }>()).expiresAt;
}

describe("Web / 桌面设备会话的轮换凭据（SIGLA-2067）", () => {
  it("配对签发一对 token：access 1 小时、会话 30 天；刷新轮换后会话到期时间不变", async () => {
    const { web } = await pairedComputer();
    expect(web.accessTokenExpiresAt).toBe(new Date(clock.now() + HOUR).toISOString());
    expect(web.sessionExpiresAt).toBe(new Date(clock.now() + 30 * DAY).toISOString());
    expect(web.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(web.refreshToken).not.toBe(web.accessToken);

    clock.advance(HOUR);
    expect((await call("/me/sessions", "GET", undefined, web.accessToken)).status).toBe(401);
    const next = await refreshed(web.refreshToken);
    expect(next.user.userId).toBe(web.userId);
    expect(next.sessionExpiresAt).toBe(web.sessionExpiresAt);
    expect(next.accessTokenExpiresAt).toBe(new Date(clock.now() + HOUR).toISOString());
    const sessions = await call("/me/sessions", "GET", undefined, next.accessToken);
    expect(sessions.status).toBe(200);
    // 轮换后仍认得「本机」这条设备会话。
    const items = (await sessions.json<{ items: { sessionId: string; current: boolean }[] }>())
      .items;
    expect(items.find((item) => item.current)?.sessionId).toBe(web.sessionId);
  });

  it("手机续期后同一条会话继续刷新到新的到期时间；到期后刷新返回 SESSION_EXPIRED", async () => {
    const { phone, web } = await pairedComputer();
    clock.advance(25 * DAY);
    const beforeRenewal = await refreshed(web.refreshToken);
    expect(beforeRenewal.sessionExpiresAt).toBe(web.sessionExpiresAt);

    clock.advance(60_000);
    // 手机自己的 access 早过期了：同一钱包重新登录一次拿当场可用的手机会话。
    const renewedUntil = await renew(await phoneLogin(phone.account), beforeRenewal.accessToken);
    expect(Date.parse(renewedUntil)).toBeGreaterThan(Date.parse(web.sessionExpiresAt));

    clock.advance(10 * DAY);
    const afterRenewal = await refreshed(beforeRenewal.refreshToken);
    expect(afterRenewal.sessionExpiresAt).toBe(renewedUntil);

    clock.advance(Date.parse(renewedUntil) - clock.now());
    const expired = await refresh(afterRenewal.refreshToken);
    expect(expired.status).toBe(401);
    expect(await expired.json()).toEqual({ error: "SESSION_EXPIRED" });
  });

  it("旧 refresh 过了 60 秒宽限再出现 ⇒ SESSION_COMPROMISED，整条设备会话被撤销", async () => {
    const { web } = await pairedComputer();
    clock.advance(2 * HOUR);
    const next = await refreshed(web.refreshToken);

    clock.advance(61_000);
    const reused = await refresh(web.refreshToken);
    expect(reused.status).toBe(401);
    expect(await reused.json()).toEqual({ error: "SESSION_COMPROMISED" });

    expect((await call("/me/sessions", "GET", undefined, next.accessToken)).status).toBe(401);
    const owner = await refresh(next.refreshToken);
    expect(await owner.json()).toEqual({ error: "SESSION_COMPROMISED" });
    const row = await env.USER_DB.prepare("SELECT end_reason FROM user_sessions WHERE session_id=?")
      .bind(web.sessionId)
      .first<{ end_reason: string }>();
    expect(row).toEqual({ end_reason: "compromised" });
  });
});
