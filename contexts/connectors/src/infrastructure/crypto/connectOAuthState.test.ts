import { describe, expect, it } from "vitest";

import {
  deriveConnectStateKey,
  hashOAuthNonce,
  newOAuthNonce,
  newPkcePair,
  openConnectOAuthState,
  pkceChallenge,
  sealConnectOAuthState,
  type ConnectOAuthState,
} from "./connectOAuthState";

const KEK_A = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(1)))}`;
const KEK_B = `2:${btoa(String.fromCharCode(...new Uint8Array(32).fill(2)))}`;
const NOW = Date.parse("2026-11-14T00:00:00Z");

function state(overrides: Partial<ConnectOAuthState> = {}): ConnectOAuthState {
  return {
    ownerId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    draftId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    nonce: newOAuthNonce(),
    issuer: "https://accounts.google.com",
    client: "web",
    connectorId: "google_calendar",
    expiresAt: NOW + 10 * 60_000,
    ...overrides,
  };
}

describe("加密 state（SIGLA-2391，ADR-0289 §4）", () => {
  it("往返；密文里看不出所有者与草稿", async () => {
    const key = await deriveConnectStateKey(KEK_A);
    const original = state();
    const sealed = await sealConnectOAuthState(key, original);
    expect(sealed).not.toContain(original.ownerId);
    expect(sealed).not.toContain("google_calendar");
    expect(await openConnectOAuthState([key], sealed, NOW)).toEqual({ ok: true, state: original });
  });

  it("篡改任一字节 → malformed", async () => {
    const key = await deriveConnectStateKey(KEK_A);
    const sealed = await sealConnectOAuthState(key, state());
    const index = sealed.length - 10;
    const flipped = `${sealed.slice(0, index)}${sealed[index] === "A" ? "B" : "A"}${sealed.slice(index + 1)}`;
    expect(await openConnectOAuthState([key], flipped, NOW)).toEqual({
      ok: false,
      reason: "malformed",
    });
  });

  it("过期 → expired；别的 KEK 派生的 key 解不开；轮换窗口里旧 key 仍能解", async () => {
    const a = await deriveConnectStateKey(KEK_A);
    const b = await deriveConnectStateKey(KEK_B);
    const sealed = await sealConnectOAuthState(a, state());
    expect(await openConnectOAuthState([a], sealed, NOW + 10 * 60_000)).toEqual({
      ok: false,
      reason: "expired",
    });
    expect(await openConnectOAuthState([b], sealed, NOW)).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect((await openConnectOAuthState([b, a], sealed, NOW)).ok).toBe(true);
  });

  it.each([
    ["空串", ""],
    ["无版本前缀", "abc"],
    ["超长", `v1.${"A".repeat(2000)}`],
  ])("形状不对 → malformed：%s", async (_label, sealed) => {
    const key = await deriveConnectStateKey(KEK_A);
    expect(await openConnectOAuthState([key], sealed, NOW)).toEqual({
      ok: false,
      reason: "malformed",
    });
  });
});

describe("PKCE S256 与 nonce", () => {
  it("challenge = base64url(SHA-256(verifier))（RFC 7636 附录 B 向量）", async () => {
    expect(await pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
    const pair = await newPkcePair();
    expect(pair.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(pair.challenge).toBe(await pkceChallenge(pair.verifier));
  });

  it("nonce 43 字符随机；哈希是 64 位 hex", async () => {
    const a = newOAuthNonce();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(newOAuthNonce());
    expect(await hashOAuthNonce(a)).toMatch(/^[0-9a-f]{64}$/);
  });
});
