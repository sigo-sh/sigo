// 用户会话寿命按客户端区分（SIGLA-2066，PRD SIGLA-2062，ADR-0249）：
// mobile = 闲置过期（每次刷新顺延到「现在 + 90 天」，无绝对上限）；web / desktop 刷新不顺延。
// 只经 HTTP 路由观察行为；时间用请求上下文注入的 nowMs（测试时钟）。
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  call,
  clock,
  pairComputer,
  phoneLogin,
  redeem,
  resetUsers,
  siwe,
} from "./testing/pairingTestKit";

const DAY = 86_400_000;

interface TokenPair {
  accessToken: string;
  refreshToken: string;
  sessionExpiresAt: string;
}

async function mobileLogin(): Promise<TokenPair> {
  const response = await call(
    "/auth/session",
    "POST",
    await siwe(privateKeyToAccount(generatePrivateKey())),
  );
  expect(response.status).toBe(200);
  return response.json<TokenPair>();
}

function refresh(refreshToken: string) {
  return call("/auth/refresh", "POST", { refreshToken });
}

async function rotated(refreshToken: string): Promise<TokenPair> {
  const response = await refresh(refreshToken);
  expect(response.status).toBe(200);
  return response.json<TokenPair>();
}

const inNinetyDays = () => new Date(clock.now() + 90 * DAY).toISOString();

beforeEach(resetUsers);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("mobile 会话闲置过期", () => {
  it("登录即按闲置口径到期：现在 + 90 天", async () => {
    const pair = await mobileLogin();
    expect(pair.sessionExpiresAt).toBe(inNinetyDays());
  });

  it("持续刷新可超过 90 天依然有效，每次刷新顺延到现在 + 90 天", async () => {
    let pair = await mobileLogin();
    for (let round = 0; round < 4; round += 1) {
      clock.advance(89 * DAY);
      pair = await rotated(pair.refreshToken);
      expect(pair.sessionExpiresAt).toBe(inNinetyDays());
    }
    expect((await call("/me", "GET", undefined, pair.accessToken)).status).toBe(200);
  });

  it("距上次刷新 90 天整：刷新返回 SESSION_EXPIRED；差 1 毫秒仍可刷新", async () => {
    const login = await mobileLogin();
    clock.advance(90 * DAY - 1);
    const pair = await rotated(login.refreshToken);

    clock.advance(90 * DAY);
    const expired = await refresh(pair.refreshToken);
    expect(expired.status).toBe(401);
    expect(await expired.json()).toEqual({ error: "SESSION_EXPIRED" });
  });
});

describe("web / desktop 会话不闲置顺延", () => {
  it("刷新不延长到期时间；到期后刷新返回 SESSION_EXPIRED", async () => {
    const phone = await phoneLogin();
    const { pairing } = await pairComputer(phone);
    const redeemed = await redeem(pairing);
    expect(redeemed.status).toBe(200);
    const web = await redeemed.json<TokenPair>();

    clock.advance(DAY);
    const next = await rotated(web.refreshToken);
    expect(next.sessionExpiresAt).toBe(web.sessionExpiresAt);

    clock.advance(Date.parse(web.sessionExpiresAt) - clock.now());
    const expired = await refresh(next.refreshToken);
    expect(expired.status).toBe(401);
    expect(await expired.json()).toEqual({ error: "SESSION_EXPIRED" });
  });
});
