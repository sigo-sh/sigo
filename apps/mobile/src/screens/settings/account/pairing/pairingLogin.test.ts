import { describe, expect, it, vi } from "vitest";

import { type PairingScan } from "@sigla/users";
import { UserApiError } from "@sigla/users/shell";
import { KeyVaultError } from "@sigla/wallet/testing";

import { runPairingLogin, type PairingLoginDeps } from "./pairingLogin";

const SCAN: PairingScan = {
  scanTicket: "ticket-1",
  device: { client: "desktop", label: "MacBook Pro", ua: "ua", city: "Shanghai" },
  agent: { address: "0x00000000000000000000000000000000000000a1", name: "sigla-k3q9tz" },
  sameNetwork: true,
  replace: null,
  noRoom: false,
  expiresAt: "2026-10-29T12:00:00.000Z",
};

function notFound(): UserApiError {
  return new UserApiError("validation", { status: 404, serverCode: "PAIRING_NOT_FOUND" });
}

function deps(overrides: Partial<PairingLoginDeps> = {}): PairingLoginDeps {
  // 假时钟：只有 sleep 推进时间，请求本身耗时由各用例的 scan 自行推进。
  const clock = { ms: 0 };
  return {
    now: () => clock.ms,
    scan: vi.fn(() => Promise.resolve(SCAN)),
    readiness: vi.fn(() => Promise.resolve({ funded: true, builderFeeApproved: true })),
    approve: vi.fn(() => Promise.resolve({ agentName: "sigla-k3q9tz", tradingEnabled: true })),
    decline: vi.fn(() => Promise.resolve()),
    sleep: vi.fn((ms: number) => {
      clock.ms += ms;
      return Promise.resolve();
    }),
    ...overrides,
  };
}

describe("runPairingLogin", () => {
  it("扫码 → 读就绪 → 签批，完成后报出电脑名", async () => {
    const d = deps();
    await expect(runPairingLogin(d)).resolves.toEqual({
      kind: "done",
      computer: "MacBook Pro",
      tradingEnabled: true,
    });
    expect(d.approve).toHaveBeenCalledWith(SCAN, { funded: true, builderFeeApproved: true });
    expect(d.decline).not.toHaveBeenCalled();
  });

  it("原生窗点取消：作废配对（Web 换码），安静退回", async () => {
    const d = deps({
      approve: vi.fn(() => Promise.reject(new KeyVaultError("ERR_VAULT_USER_CANCELED", "cancel"))),
    });
    await expect(runPairingLogin(d)).resolves.toEqual({ kind: "cancelled" });
    expect(d.decline).toHaveBeenCalledWith(SCAN);
  });

  it("取消后作废请求失败也照样退回", async () => {
    const d = deps({
      approve: vi.fn(() => Promise.reject(new KeyVaultError("ERR_VAULT_USER_CANCELED", "cancel"))),
      decline: vi.fn(() => Promise.reject(new Error("offline"))),
    });
    await expect(runPairingLogin(d)).resolves.toEqual({ kind: "cancelled" });
  });

  it("链上没有可顶替的名额：作废配对、出例外页，不弹原生窗", async () => {
    const d = deps({ scan: vi.fn(() => Promise.resolve({ ...SCAN, noRoom: true })) });
    await expect(runPairingLogin(d)).resolves.toEqual({ kind: "gate", gate: "no-room" });
    expect(d.approve).not.toHaveBeenCalled();
    expect(d.decline).toHaveBeenCalledOnce();
  });

  it("扫码时码已过期：回扫码页就地说明", async () => {
    const d = deps({
      scan: vi.fn(() =>
        Promise.reject(
          new UserApiError("validation", { status: 410, serverCode: "PAIRING_EXPIRED" }),
        ),
      ),
    });
    await expect(runPairingLogin(d)).resolves.toEqual({ kind: "problem", problem: "expired" });
  });

  it("签批时码已被用：回扫码页就地说明", async () => {
    const d = deps({
      approve: vi.fn(() =>
        Promise.reject(
          new UserApiError("validation", { status: 409, serverCode: "PAIRING_CLOSED" }),
        ),
      ),
    });
    await expect(runPairingLogin(d)).resolves.toEqual({ kind: "problem", problem: "used" });
  });

  it("扫到还没登记完的码：静默重试，窗口内扫到即照常登录", async () => {
    const scan = vi
      .fn<() => Promise<PairingScan>>()
      .mockRejectedValueOnce(notFound())
      .mockRejectedValueOnce(notFound())
      .mockResolvedValue(SCAN);
    const d = deps({ scan });
    await expect(runPairingLogin(d)).resolves.toEqual({
      kind: "done",
      computer: "MacBook Pro",
      tradingEnabled: true,
    });
    expect(scan).toHaveBeenCalledTimes(3);
    expect(d.sleep).toHaveBeenCalledWith(500);
  });

  it("约 3 秒窗口用尽仍找不到：落现有「找不到」说明", async () => {
    const scan = vi.fn(() => Promise.reject(notFound()));
    const d = deps({ scan });
    await expect(runPairingLogin(d)).resolves.toEqual({ kind: "problem", problem: "expired" });
    // 首扫 + 每 500 ms 一次、共 3 秒 ⇒ 6 次重试
    expect(scan).toHaveBeenCalledTimes(7);
    expect(d.sleep).toHaveBeenCalledTimes(6);
    expect(d.approve).not.toHaveBeenCalled();
  });

  it("窗口按时钟截止：请求往返计入 3 秒，不在次数上叠加", async () => {
    let ms = 0;
    const scan = vi.fn(() => {
      ms += 400; // 每次请求往返 400 ms
      return Promise.reject(notFound());
    });
    const sleep = vi.fn((wait: number) => {
      ms += wait;
      return Promise.resolve();
    });
    const d = deps({ scan, sleep, now: () => ms });
    await expect(runPairingLogin(d)).resolves.toEqual({ kind: "problem", problem: "expired" });
    // 0→400 →900→1300 →1800→2200 →2700→3100：第 4 次请求后再等就越过 3 秒
    expect(scan).toHaveBeenCalledTimes(4);
    expect(ms).toBeLessThanOrEqual(3_000 + 400);
  });

  it.each([
    [410, "PAIRING_EXPIRED", "expired"],
    [409, "PAIRING_ALREADY_SCANNED", "used"],
    [409, "PAIRING_CLOSED", "used"],
    [403, "PAIRING_FORBIDDEN", "used"],
  ] as const)("扫码报 %s %s：不重试，立即说明", async (status, serverCode, problem) => {
    const scan = vi.fn(() =>
      Promise.reject(new UserApiError("validation", { status, serverCode })),
    );
    const d = deps({ scan });
    await expect(runPairingLogin(d)).resolves.toEqual({ kind: "problem", problem });
    expect(scan).toHaveBeenCalledOnce();
    expect(d.sleep).not.toHaveBeenCalled();
  });

  it("扫码网络失败不重试，原样抛出由调用方给重试", async () => {
    const boom = new Error("network");
    const d = deps({ scan: vi.fn(() => Promise.reject(boom)) });
    await expect(runPairingLogin(d)).rejects.toBe(boom);
    expect(d.sleep).not.toHaveBeenCalled();
  });

  it("其余失败原样抛出，由调用方给重试", async () => {
    const boom = new Error("network");
    await expect(
      runPairingLogin(deps({ readiness: vi.fn(() => Promise.reject(boom)) })),
    ).rejects.toBe(boom);
  });
});
