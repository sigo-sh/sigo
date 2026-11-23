import { describe, expect, it } from "vitest";

import {
  applyPairingEvent,
  openPairing,
  PAIRING_TTL_MS,
  pairingWebView,
  type PairingGrant,
  type PairingState,
} from "./pairing";

const T0 = Date.parse("2026-10-28T00:00:00.000Z");
const DEVICE = {
  client: "web",
  label: "Chrome on macOS",
  ua: "Mozilla/5.0",
  city: "Singapore",
  ipHash: "ip-web",
} as const;
const AGENT = { address: "0x" + "a1".repeat(20), name: "sigla-abcdef" } as const;
const GRANT: PairingGrant = {
  userId: "7a2e4b1c-9d3f-4e5a-8b6c-1d2e3f4a5b6c",
  walletAddress: "0x" + "ab".repeat(20),
  agentName: "sigla-abcdef",
  actions: [],
};

function created(): PairingState {
  return openPairing({
    pairingId: "p-1",
    webSecretHash: "web-secret",
    device: DEVICE,
    agent: AGENT,
    now: T0,
  });
}

const SCAN = {
  type: "scan",
  scanTicketHash: "scan-1",
  ipHash: "ip-web",
  phoneUserId: GRANT.userId,
  replaceSessionId: null,
} as const;

function scanned(): PairingState {
  const result = applyPairingEvent(created(), SCAN, T0 + 1_000);
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

function signed(): PairingState {
  const result = applyPairingEvent(
    scanned(),
    { type: "sign", scanTicketHash: "scan-1", grant: GRANT },
    T0 + 3_000,
  );
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

describe("扫码配对状态机（ADR-0207 §3，ADR-0208 §2）", () => {
  it("新配对 2 分钟后到期", () => {
    expect(created()).toMatchObject({ status: "created", expiresAt: T0 + PAIRING_TTL_MS });
    expect(PAIRING_TTL_MS).toBe(120_000);
  });

  it("走完 创建 → 已扫 → 已签 → 已兑换，兑换交出授予", () => {
    const result = applyPairingEvent(
      signed(),
      { type: "redeem", webSecretHash: "web-secret" },
      T0 + 4_000,
    );
    expect(result).toEqual({
      ok: true,
      state: expect.objectContaining({ status: "redeemed" }),
      grant: GRANT,
    });
  });

  it("扫码时与发起端同 IP → sameNetwork；确认面不再有数字选项", () => {
    const result = applyPairingEvent(created(), SCAN, T0);
    expect(result.ok && result.view).toMatchObject({ sameNetwork: true });
    expect(result.ok && result.view).not.toHaveProperty("options");
    const other = applyPairingEvent(created(), { ...SCAN, ipHash: "ip-phone" }, T0);
    expect(other.ok && other.view).toMatchObject({ sameNetwork: false });
  });

  it("扫码记下扫码账户与 server 定的默认顶替对象（ADR-0208 §4）", () => {
    const result = applyPairingEvent(created(), { ...SCAN, replaceSessionId: "old-1" }, T0);
    expect(result).toMatchObject({
      ok: true,
      state: { status: "scanned", phoneUserId: GRANT.userId, replaceSessionId: "old-1" },
    });
  });

  it("第二次扫码（重放）被拒，状态不变", () => {
    const state = scanned();
    const result = applyPairingEvent(
      state,
      { ...SCAN, scanTicketHash: "scan-2", ipHash: "x" },
      T0 + 1_500,
    );
    expect(result).toEqual({ ok: false, error: "PAIRING_ALREADY_SCANNED", state });
  });

  it("不是扫码那台手机（票据不符）不能签或取消", () => {
    expect(
      applyPairingEvent(scanned(), { type: "sign", scanTicketHash: "other", grant: GRANT }, T0),
    ).toMatchObject({ ok: false, error: "PAIRING_FORBIDDEN", state: { status: "scanned" } });
    expect(
      applyPairingEvent(scanned(), { type: "decline", scanTicketHash: "other" }, T0),
    ).toMatchObject({ ok: false, error: "PAIRING_FORBIDDEN", state: { status: "scanned" } });
  });

  it("登录账户 = 扫码时的账户：换了账户签被拒（ADR-0208 §4）", () => {
    expect(
      applyPairingEvent(
        scanned(),
        { type: "sign", scanTicketHash: "scan-1", grant: { ...GRANT, userId: "someone-else" } },
        T0,
      ),
    ).toMatchObject({ ok: false, error: "PAIRING_FORBIDDEN", state: { status: "scanned" } });
  });

  it("没扫码前不能签或在手机上取消", () => {
    expect(
      applyPairingEvent(created(), { type: "sign", scanTicketHash: "scan-1", grant: GRANT }, T0),
    ).toMatchObject({ ok: false, error: "PAIRING_OUT_OF_ORDER" });
    expect(
      applyPairingEvent(created(), { type: "decline", scanTicketHash: "scan-1" }, T0),
    ).toMatchObject({ ok: false, error: "PAIRING_OUT_OF_ORDER" });
  });

  it("手机取消 → 作废，原因与 Web 自己取消可区分", () => {
    const declined = applyPairingEvent(
      scanned(),
      { type: "decline", scanTicketHash: "scan-1" },
      T0 + 2_000,
    );
    expect(declined).toMatchObject({ ok: true, state: { status: "voided", reason: "declined" } });
    if (!declined.ok) return;
    expect(pairingWebView(declined.state)).toEqual({
      status: "voided",
      expiresAt: T0 + PAIRING_TTL_MS,
      reason: "declined",
    });
    expect(
      applyPairingEvent(
        declined.state,
        { type: "sign", scanTicketHash: "scan-1", grant: GRANT },
        T0,
      ),
    ).toMatchObject({ ok: false, error: "PAIRING_CLOSED" });
  });

  it("已签之后手机不能再取消（授予已在路上）", () => {
    expect(
      applyPairingEvent(signed(), { type: "decline", scanTicketHash: "scan-1" }, T0 + 3_500),
    ).toMatchObject({ ok: false, error: "PAIRING_OUT_OF_ORDER", state: { status: "signed" } });
  });

  it("Web 帧在手机签名前后都不带账户 / 手机信息（ADR-0208 §2）", () => {
    for (const state of [created(), scanned(), signed()])
      expect(Object.keys(pairingWebView(state)).sort()).toEqual(["expiresAt", "status"]);
  });

  it("到期后任何事件都按过期处理，状态落到 expired", () => {
    for (const state of [created(), scanned(), signed()]) {
      const result = applyPairingEvent(
        state,
        { type: "redeem", webSecretHash: "web-secret" },
        T0 + PAIRING_TTL_MS,
      );
      expect(result).toMatchObject({
        ok: false,
        error: "PAIRING_EXPIRED",
        state: { status: "expired" },
      });
    }
  });

  it("到期闹钟只收非终态；终态不被改写", () => {
    expect(applyPairingEvent(scanned(), { type: "expire" }, T0 + PAIRING_TTL_MS)).toMatchObject({
      ok: true,
      state: { status: "expired" },
    });
    const redeemed = applyPairingEvent(
      signed(),
      { type: "redeem", webSecretHash: "web-secret" },
      T0 + 4_000,
    );
    if (!redeemed.ok) throw new Error(redeemed.error);
    expect(
      applyPairingEvent(redeemed.state, { type: "expire" }, T0 + PAIRING_TTL_MS),
    ).toMatchObject({ ok: false, error: "PAIRING_CLOSED", state: { status: "redeemed" } });
  });

  it("并发兑换：同一授予只交出一次，第二次是 PAIRING_CLOSED", () => {
    const first = applyPairingEvent(
      signed(),
      { type: "redeem", webSecretHash: "web-secret" },
      T0 + 4_000,
    );
    if (!first.ok) throw new Error(first.error);
    const second = applyPairingEvent(
      first.state,
      { type: "redeem", webSecretHash: "web-secret" },
      T0 + 4_001,
    );
    expect(second).toMatchObject({ ok: false, error: "PAIRING_CLOSED" });
    expect(second.ok ? null : second.state).not.toHaveProperty("grant");
  });

  it("兑换密钥不符 → 拒绝但不作废（看得见二维码的人不能把配对搅黄）", () => {
    const state = signed();
    expect(
      applyPairingEvent(state, { type: "redeem", webSecretHash: "guess" }, T0 + 4_000),
    ).toEqual({ ok: false, error: "PAIRING_FORBIDDEN", state });
  });

  it("Web 取消 → 作废", () => {
    expect(
      applyPairingEvent(scanned(), { type: "cancel", webSecretHash: "web-secret" }, T0),
    ).toMatchObject({ ok: true, state: { status: "voided", reason: "cancelled" } });
  });
});
