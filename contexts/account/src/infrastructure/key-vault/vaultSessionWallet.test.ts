// 金库静默档 key → agent SessionWallet：单签不弹认证、只签不发；确认档 key 在这条路径上被金库拒（只走原生确认面）。
import { describe, expect, it } from "vitest";

import type { TypedDataPayload } from "@sigla/wallet";
import { createFakeKeyVault } from "@sigla/wallet/testing";

import { createVaultSessionWallet } from "./vaultSessionWallet";

const NOTE: TypedDataPayload = {
  domain: { name: "Example", version: "1", chainId: 1337 },
  types: { Note: [{ name: "body", type: "string" }] },
  primaryType: "Note",
  message: { body: "hello" },
};

async function setup() {
  const vault = createFakeKeyVault();
  const silent = await vault.createSilentKey();
  const { address: confirmed } = await vault.createMnemonic();
  const walletFor = (address: typeof silent) =>
    createVaultSessionWallet(vault, address, { custody: "local", label: "Agent", chainId: 1337 });
  return { vault, silent, confirmed, walletFor };
}

describe("createVaultSessionWallet（静默档 agent）", () => {
  it("eth_signTypedData_v4 ⇒ 金库静默档单签，完整 typed data 原样交给金库", async () => {
    const { vault, silent, walletFor } = await setup();
    const provider = await walletFor(silent).getEthereumProvider();

    const signature = await provider.request({
      method: "eth_signTypedData_v4",
      params: [silent, JSON.stringify(NOTE)],
    });

    expect(signature).toMatch(/^0x[0-9a-f]{130}$/);
    expect(vault.callsOf("signTypedData")).toEqual([
      { method: "signTypedData", address: silent, tier: "silent", typedData: NOTE },
    ]);
    expect(vault.callsOf("confirmAndSign")).toEqual([]);
  });

  it("确认档 key 走这条路径 ⇒ 金库拒（ConfirmationRequired）", async () => {
    const { confirmed, walletFor } = await setup();
    const provider = await walletFor(confirmed).getEthereumProvider();

    await expect(
      provider.request({ method: "eth_signTypedData_v4", params: [confirmed, NOTE] }),
    ).rejects.toMatchObject({ code: "ERR_VAULT_POLICY_REJECTED", detail: "ConfirmationRequired" });
  });

  it("只签不发：没有 eth_sendTransaction；链协商如实模拟", async () => {
    const { silent, walletFor } = await setup();
    const wallet = walletFor(silent);
    const provider = await wallet.getEthereumProvider();

    await expect(
      provider.request({ method: "eth_sendTransaction", params: [{ from: silent }] }),
    ).rejects.toThrow(/unsupported method eth_sendTransaction/);
    expect(await provider.request({ method: "eth_accounts" })).toEqual([silent]);
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: "0x3e6" }],
    });
    expect(await provider.request({ method: "eth_chainId" })).toBe("0x3e6");
    await wallet.switchChain(1);
    expect(await provider.request({ method: "eth_chainId" })).toBe("0x1");
    expect(wallet.nativeConfirmation).toBeUndefined();
  });
});
