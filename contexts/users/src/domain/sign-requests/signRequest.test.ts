import { describe, expect, it } from "vitest";

import {
  applySignRequestEvent,
  canOpenSignRequest,
  initiatorSameNetwork,
  openSignRequest,
  SIGN_REQUEST_TTL_MS,
  type SignRequest,
} from "./signRequest";

const T0 = Date.parse("2026-10-28T00:00:00.000Z");
const SIG = { r: "0x" + "1".repeat(64), s: "0x" + "2".repeat(64), v: 27 } as const;
const PHONE_A = { sessionId: "phone-a", client: "mobile" } as const;
const PHONE_B = { sessionId: "phone-b", client: "mobile" } as const;
const WEB = { sessionId: "web-1", client: "web" } as const;

function pending(kind: SignRequest["kind"] = "withdraw"): SignRequest {
  return openSignRequest({
    requestId: "r-1",
    userId: "u-1",
    kind,
    payload: { actions: [{ primaryType: "HyperliquidTransaction:Withdraw" }] },
    initiator: { sessionId: WEB.sessionId, client: "web", deviceLabel: "Chrome on macOS" },
    now: T0,
  });
}

describe("手机待签请求（ADR-0207 §2）", () => {
  it("2 分钟过期，绑定发起它的设备会话", () => {
    expect(pending()).toMatchObject({
      status: "pending",
      expiresAt: T0 + SIGN_REQUEST_TTL_MS,
      initiator: { sessionId: "web-1" },
    });
    expect(SIGN_REQUEST_TTL_MS).toBe(120_000);
  });

  it("手机回传签名后，发起会话读得到签名", () => {
    const signed = applySignRequestEvent(
      pending(),
      { type: "sign", by: PHONE_A, signatures: [SIG] },
      T0 + 5_000,
    );
    expect(signed).toMatchObject({ ok: true, request: { status: "signed", signatures: [SIG] } });
    if (!signed.ok) return;
    expect(applySignRequestEvent(signed.request, { type: "read", by: WEB }, T0 + 6_000)).toEqual({
      ok: true,
      request: signed.request,
    });
  });

  it("同一地址多台手机：先签者胜，后到的签名被拒且不覆盖", () => {
    const first = applySignRequestEvent(
      pending(),
      { type: "sign", by: PHONE_A, signatures: [SIG] },
      T0 + 1_000,
    );
    if (!first.ok) throw new Error(first.error);
    const other = { ...SIG, v: 28 } as const;
    expect(
      applySignRequestEvent(
        first.request,
        { type: "sign", by: PHONE_B, signatures: [other] },
        T0 + 1_001,
      ),
    ).toEqual({ ok: false, error: "SIGN_REQUEST_CLOSED", request: first.request });
  });

  it("同一台手机重放签名 / 签后拒绝都不改结果", () => {
    const first = applySignRequestEvent(
      pending(),
      { type: "sign", by: PHONE_A, signatures: [SIG] },
      T0 + 1_000,
    );
    if (!first.ok) throw new Error(first.error);
    expect(
      applySignRequestEvent(
        first.request,
        { type: "sign", by: PHONE_A, signatures: [SIG] },
        T0 + 1,
      ),
    ).toMatchObject({ ok: false, error: "SIGN_REQUEST_CLOSED" });
    expect(
      applySignRequestEvent(first.request, { type: "reject", by: PHONE_A }, T0 + 2),
    ).toMatchObject({ ok: false, error: "SIGN_REQUEST_CLOSED", request: { status: "signed" } });
  });

  it("只有 mobile 会话能签或拒；Web 会话不能替自己签", () => {
    expect(
      applySignRequestEvent(pending(), { type: "sign", by: WEB, signatures: [SIG] }, T0),
    ).toMatchObject({ ok: false, error: "SIGN_REQUEST_FORBIDDEN", request: { status: "pending" } });
  });

  it("只有发起会话能读结果", () => {
    expect(applySignRequestEvent(pending(), { type: "read", by: PHONE_A }, T0)).toMatchObject({
      ok: false,
      error: "SIGN_REQUEST_FORBIDDEN",
    });
    expect(
      applySignRequestEvent(
        pending(),
        { type: "read", by: { sessionId: "web-2", client: "web" } },
        T0,
      ),
    ).toMatchObject({ ok: false, error: "SIGN_REQUEST_FORBIDDEN" });
  });

  it("过期后不能再签，状态落到 expired；读到的是 expired", () => {
    const late = applySignRequestEvent(
      pending(),
      { type: "sign", by: PHONE_A, signatures: [SIG] },
      T0 + SIGN_REQUEST_TTL_MS,
    );
    expect(late).toMatchObject({
      ok: false,
      error: "SIGN_REQUEST_EXPIRED",
      request: { status: "expired" },
    });
    expect(
      applySignRequestEvent(pending(), { type: "read", by: WEB }, T0 + SIGN_REQUEST_TTL_MS),
    ).toMatchObject({ ok: true, request: { status: "expired" } });
  });

  it("已签的请求过了 2 分钟仍可被发起会话取走（签名在期限内完成）", () => {
    const signed = applySignRequestEvent(
      pending(),
      { type: "sign", by: PHONE_A, signatures: [SIG] },
      T0 + SIGN_REQUEST_TTL_MS - 1,
    );
    if (!signed.ok) throw new Error(signed.error);
    expect(
      applySignRequestEvent(
        signed.request,
        { type: "read", by: WEB },
        T0 + SIGN_REQUEST_TTL_MS + 10,
      ),
    ).toMatchObject({ ok: true, request: { status: "signed" } });
  });

  it("发起会话结束 → 待签请求作废；撤销设备的请求例外（它就是为退出而生）", () => {
    expect(
      applySignRequestEvent(pending(), { type: "sessionEnded", sessionId: "web-1" }, T0),
    ).toMatchObject({ ok: true, request: { status: "voided" } });
    expect(
      applySignRequestEvent(
        pending("revokeDevice"),
        { type: "sessionEnded", sessionId: "web-1" },
        T0,
      ),
    ).toMatchObject({ ok: true, request: { status: "pending" } });
    expect(
      applySignRequestEvent(pending(), { type: "sessionEnded", sessionId: "other" }, T0),
    ).toMatchObject({ ok: true, request: { status: "pending" } });
  });

  it("手机拒绝 → rejected，发起会话读到拒绝", () => {
    const rejected = applySignRequestEvent(pending(), { type: "reject", by: PHONE_A }, T0 + 1);
    expect(rejected).toMatchObject({ ok: true, request: { status: "rejected" } });
  });
});

describe("canOpenSignRequest", () => {
  it("每个会话最多同时挂 5 条待签", () => {
    const now = T0 + 1;
    const open = Array.from({ length: 5 }, () => pending());
    expect(canOpenSignRequest(open, "web-1", now)).toBe(false);
    expect(canOpenSignRequest(open.slice(1), "web-1", now)).toBe(true);
    expect(canOpenSignRequest(open, "web-2", now)).toBe(true);
    expect(canOpenSignRequest(open, "web-1", T0 + SIGN_REQUEST_TTL_MS)).toBe(true);
  });
});

describe("bot 委托授权请求（SIGLA-1830）", () => {
  it("恒收一条签名作回执：payload 里没有 actions 也不按 0 条卡", () => {
    const request = openSignRequest({
      requestId: "r-bot",
      userId: "u-1",
      kind: "botDelegation",
      payload: { authorization: { request: { requestId: "req-1" } } },
      initiator: { sessionId: WEB.sessionId, client: "web", deviceLabel: null },
      now: T0,
    });
    const signed = applySignRequestEvent(
      request,
      { type: "sign", by: PHONE_A, signatures: [SIG] },
      T0 + 1_000,
    );
    expect(signed).toMatchObject({ ok: true, request: { status: "signed", signatures: [SIG] } });
    expect(
      applySignRequestEvent(request, { type: "sign", by: PHONE_A, signatures: [SIG, SIG] }, T0),
    ).toMatchObject({ ok: false, error: "SIGN_REQUEST_MISMATCH" });
  });
});

describe("发起电脑与手机是否同网（SIGLA-2113）", () => {
  function from(ipHash: string | null | undefined): Pick<SignRequest, "initiator"> {
    return {
      initiator: {
        sessionId: WEB.sessionId,
        client: "web",
        deviceLabel: null,
        ...(ipHash === undefined ? {} : { ipHash }),
      },
    };
  }

  it("同一出口哈希 = true，不同 = false", () => {
    expect(initiatorSameNetwork(from("h-1"), "h-1")).toBe(true);
    expect(initiatorSameNetwork(from("h-1"), "h-2")).toBe(false);
  });

  it("任一侧缺出口哈希（无 IP / 上线前的旧请求）⇒ null", () => {
    expect(initiatorSameNetwork(from("h-1"), null)).toBeNull();
    expect(initiatorSameNetwork(from(null), "h-1")).toBeNull();
    expect(initiatorSameNetwork(from(undefined), "h-1")).toBeNull();
  });
});
