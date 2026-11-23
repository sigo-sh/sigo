// 预授权槽位（ADR-0362）：只在 `withPreauthorizedLogin` 期间、且 master 命中时走预授权签名；其余仍走原生确认面。
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { signLoginWithVault, withPreauthorizedLogin } from "./nativeLoginSigner";

const MASTER = "0x00000000000000000000000000000000000000aa" as Address;
const OTHER = "0x00000000000000000000000000000000000000bb" as Address;
const SIGNATURE = `0x${"11".repeat(65)}`;

const vault = vi.hoisted(() => ({
  confirmAndSign: vi.fn(),
  signIn: vi.fn(),
}));

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("../../../modules/sigla-key-vault/src", () => ({
  SiglaKeyVault: {
    confirmAndSign: vault.confirmAndSign,
    signInPreauthorization: { signIn: vault.signIn },
  },
  toKeyVaultError: (error: unknown) => error,
}));

beforeEach(() => {
  vault.confirmAndSign
    .mockReset()
    .mockResolvedValue([{ kind: "personalMessage", signature: SIGNATURE }]);
  vault.signIn.mockReset().mockResolvedValue(SIGNATURE);
});

describe("signLoginWithVault 预授权槽位", () => {
  it("槽位外：走原生确认面", async () => {
    await signLoginWithVault(MASTER, "msg", "id-1");
    expect(vault.confirmAndSign).toHaveBeenCalledTimes(1);
    expect(vault.signIn).not.toHaveBeenCalled();
  });

  it("槽位内命中 master：走预授权，不弹确认面；槽位随 run 结束清空", async () => {
    await withPreauthorizedLogin(MASTER, () => signLoginWithVault(MASTER, "msg", "id-1"));
    expect(vault.signIn).toHaveBeenCalledExactlyOnceWith(MASTER, "msg", "id-1");
    expect(vault.confirmAndSign).not.toHaveBeenCalled();

    await signLoginWithVault(MASTER, "msg", "id-2");
    expect(vault.confirmAndSign).toHaveBeenCalledTimes(1);
  });

  it("槽位内但是别的 master：仍走确认面", async () => {
    await withPreauthorizedLogin(MASTER, () => signLoginWithVault(OTHER, "msg", "id-1"));
    expect(vault.signIn).not.toHaveBeenCalled();
    expect(vault.confirmAndSign).toHaveBeenCalledTimes(1);
  });

  it("run 抛错也清槽位", async () => {
    await withPreauthorizedLogin(MASTER, () => Promise.reject(new Error("x"))).catch(
      () => undefined,
    );
    await signLoginWithVault(MASTER, "msg", "id-3");
    expect(vault.confirmAndSign).toHaveBeenCalledTimes(1);
  });
});
