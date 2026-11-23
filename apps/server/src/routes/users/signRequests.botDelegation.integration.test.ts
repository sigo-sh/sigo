/**
 * bot 委托授权的手机待签请求（SIGLA-1830，ADR-0207 修订）——真 workerd：payload 是 bot 所有者 DO 签发的 attested 原文，
 * 手机签完自己交回 DO，再回一条签名作回执结掉请求。
 */
import { beforeEach, describe, expect, it } from "vitest";

import {
  call,
  pairComputer,
  phoneLogin,
  redeem,
  resetUsers,
  SIG,
  type Redeemed,
} from "./testing/pairingTestKit";

beforeEach(resetUsers);

const PAYLOAD = { actions: [{ primaryType: "HyperliquidTransaction:Withdraw", amount: "1" }] };

async function pairedWeb() {
  const phone = await phoneLogin();
  const { pairing } = await pairComputer(phone);
  const web = await (await redeem(pairing)).json<Redeemed>();
  return { phone, web };
}

describe("bot 委托授权待签请求", () => {
  it("payload 是 attested 原文；手机回一条签名作回执；与 actions 契约不混用", async () => {
    const { phone, web } = await pairedWeb();
    const authorization = {
      request: { requestId: "req-1", kind: "activate" },
      attestation: "0x01",
    };
    const mixed = await call(
      "/me/sign-requests",
      "POST",
      { kind: "botDelegation", payload: PAYLOAD },
      web.accessToken,
    );
    expect(mixed.status).toBe(400);
    const smuggled = await call(
      "/me/sign-requests",
      "POST",
      { kind: "withdraw", payload: { authorization } },
      web.accessToken,
    );
    expect(smuggled.status).toBe(400);
    const response = await call(
      "/me/sign-requests",
      "POST",
      { kind: "botDelegation", payload: { authorization } },
      web.accessToken,
    );
    expect(response.status).toBe(201);
    const created = await response.json<{ requestId: string }>();
    const inbox = await (
      await call("/me/sign-requests", "GET", undefined, phone.token)
    ).json<{ items: { requestId: string; kind: string; payload: unknown }[] }>();
    expect(inbox.items).toEqual([
      expect.objectContaining({
        requestId: created.requestId,
        kind: "botDelegation",
        payload: { authorization },
      }),
    ]);
    const signed = await call(
      `/me/sign-requests/${created.requestId}/signature`,
      "POST",
      { signatures: [SIG] },
      phone.token,
    );
    expect(signed.status).toBe(200);
    const result = await call(
      `/me/sign-requests/${created.requestId}`,
      "GET",
      undefined,
      web.accessToken,
    );
    expect(await result.json()).toMatchObject({ status: "signed", kind: "botDelegation" });
  });
});
