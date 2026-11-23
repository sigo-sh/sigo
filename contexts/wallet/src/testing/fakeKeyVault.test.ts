// fake 金库的契约测试：下游（account）依赖的那几条可观察行为——真签可验、档位记录、跨档拒签、句柄一次性。
import {
  recoverTransactionAddress,
  verifyTypedData,
  type TransactionSerialized,
  type TypedDataDefinition,
} from "viem";
import { describe, expect, it } from "vitest";

import type { TypedDataPayload } from "../application/ports";
import { createFakeKeyVault } from "./fakeKeyVault";

const MAIL: TypedDataPayload = {
  domain: {
    name: "Example",
    version: "1",
    chainId: 1337,
    verifyingContract: "0x0000000000000000000000000000000000000000",
  },
  types: {
    EIP712Domain: [
      { name: "name", type: "string" },
      { name: "version", type: "string" },
      { name: "chainId", type: "uint256" },
      { name: "verifyingContract", type: "address" },
    ],
    Note: [{ name: "body", type: "string" }],
  },
  primaryType: "Note",
  message: { body: "hello" },
};

function verify(address: `0x${string}`, signature: `0x${string}`) {
  const { EIP712Domain: _domain, ...types } = MAIL.types;
  return verifyTypedData({ ...MAIL, types, address, signature } as unknown as Parameters<
    typeof verifyTypedData
  >[0] &
    TypedDataDefinition);
}

describe("createFakeKeyVault", () => {
  it("静默档单签、确认档只经 confirmAndSign 批签，都是真签可验；调用记录带档位", async () => {
    const vault = createFakeKeyVault();
    const { address } = await vault.createMnemonic();
    const silent = await vault.createSilentKey();

    expect(await verify(silent, await vault.signTypedData(silent, MAIL))).toBe(true);
    const [step] = await vault.confirmAndSign(address, [{ kind: "typedData", typedData: MAIL }]);
    expect(step?.kind === "typedData" && (await verify(address, step.signature))).toBe(true);
    expect(vault.callsOf("signTypedData").map((call) => call.tier)).toEqual(["silent"]);
    expect(vault.callsOf("confirmAndSign").map((call) => call.tier)).toEqual(["confirmed"]);
    expect(await vault.listAccounts()).toEqual([
      { address, tier: "confirmed" },
      { address: silent, tier: "silent" },
    ]);
  });

  it("档位契约同原生：确认档 key 单签 ⇒ ConfirmationRequired；静默档 key 批签 ⇒ TierMismatch", async () => {
    const vault = createFakeKeyVault();
    const { address } = await vault.createMnemonic();
    const silent = await vault.createSilentKey();

    await expect(vault.signTypedData(address, MAIL)).rejects.toMatchObject({
      code: "ERR_VAULT_POLICY_REJECTED",
      detail: "ConfirmationRequired",
    });
    await expect(
      vault.confirmAndSign(silent, [{ kind: "typedData", typedData: MAIL }]),
    ).rejects.toMatchObject({ code: "ERR_VAULT_POLICY_REJECTED", detail: "TierMismatch" });
  });

  it("注入策略表后：跨档拒签（TierMismatch）、表外拒签（UnknownType）", async () => {
    const vault = createFakeKeyVault({
      requiredTier: (typedData) => (typedData.primaryType === "Note" ? "silent" : undefined),
    });
    const { address } = await vault.createMnemonic();
    const silent = await vault.createSilentKey();

    await expect(
      vault.confirmAndSign(address, [{ kind: "typedData", typedData: MAIL }]),
    ).rejects.toMatchObject({ code: "ERR_VAULT_POLICY_REJECTED", detail: "TierMismatch" });
    await expect(
      vault.signTypedData(silent, { ...MAIL, primaryType: "Other" }),
    ).rejects.toMatchObject({
      code: "ERR_VAULT_POLICY_REJECTED",
      detail: "UnknownType",
    });
    await expect(vault.signTypedData(silent, MAIL)).resolves.toMatch(/^0x/);
  });

  it("原子批签：整批同序真签（typed data / EVM 交易 / CCTP 意图）；任一步拒 ⇒ 一签不出；步数 1–4", async () => {
    const vault = createFakeKeyVault({
      requiredTier: (typedData) => (typedData.primaryType === "Note" ? "confirmed" : undefined),
    });
    const { address } = await vault.createMnemonic();
    const transaction = {
      chainId: 421614,
      nonce: 7,
      gas: 21_000n,
      maxFeePerGas: 2n,
      maxPriorityFeePerGas: 1n,
      to: address,
      value: 0n,
      data: "0x" as const,
    };
    const intent = {
      chainId: 421614,
      amount: 25_000_000n,
      maxFee: 10_000n,
      nonce: 8,
      gas: 300_000n,
      maxFeePerGas: 2n,
      maxPriorityFeePerGas: 0n,
    };

    const signed = await vault.confirmAndSign(address, [
      { kind: "typedData", typedData: MAIL },
      { kind: "evmTransaction", transaction },
      { kind: "cctpDepositIntent", intent },
    ]);

    expect(signed.map((step) => step.kind)).toEqual(["typedData", "transaction", "transaction"]);
    for (const step of signed.slice(1)) {
      if (step.kind !== "transaction") throw new Error("expected a transaction");
      expect(
        (
          await recoverTransactionAddress({
            serializedTransaction: step.rawTransaction as TransactionSerialized,
          })
        ).toLowerCase(),
      ).toBe(address);
    }
    expect(vault.callsOf("confirmAndSign")).toHaveLength(1);

    await expect(
      vault.confirmAndSign(address, [
        { kind: "evmTransaction", transaction },
        { kind: "typedData", typedData: { ...MAIL, primaryType: "Other" } },
      ]),
    ).rejects.toMatchObject({ code: "ERR_VAULT_POLICY_REJECTED", detail: "UnknownType" });
    await expect(vault.confirmAndSign(address, [])).rejects.toMatchObject({
      code: "ERR_VAULT_INVALID_REQUEST",
    });
    await expect(
      vault.confirmAndSign(
        address,
        Array.from({ length: 5 }, () => ({ kind: "typedData" as const, typedData: MAIL })),
      ),
    ).rejects.toMatchObject({ code: "ERR_VAULT_INVALID_REQUEST" });

    vault.failNext("confirmAndSign", "ERR_VAULT_USER_CANCELED");
    await expect(
      vault.confirmAndSign(address, [{ kind: "typedData", typedData: MAIL }]),
    ).rejects.toMatchObject({ code: "ERR_VAULT_USER_CANCELED" });
  });

  it("秘密输入句柄一次性、种类必须匹配", async () => {
    const vault = createFakeKeyVault();
    const handle = vault.stageSecretInput("privateKey", `0x${"11".repeat(32)}`);

    await expect(vault.importMnemonic(handle)).rejects.toMatchObject({
      code: "ERR_VAULT_INPUT_NOT_FOUND",
    });
    await expect(vault.importPrivateKey(handle)).rejects.toMatchObject({
      code: "ERR_VAULT_INPUT_NOT_FOUND",
    });
  });

  it("关掉锁屏后金库自己也拒建（与 deviceSecurity 共享设备状态）", async () => {
    const vault = createFakeKeyVault();
    vault.deviceSecurity.setPasscodeSet(false);

    expect(await vault.deviceSecurity.passcodeSet()).toBe(false);
    await expect(vault.createMnemonic()).rejects.toMatchObject({
      code: "ERR_VAULT_DEVICE_NOT_SECURE",
    });
  });

  it("签不存在的 key ⇒ KEY_NOT_FOUND；删不存在的条目不算错", async () => {
    const vault = createFakeKeyVault();
    const missing = "0x00000000000000000000000000000000000000aa";

    await expect(vault.signTypedData(missing, MAIL)).rejects.toMatchObject({
      code: "ERR_VAULT_KEY_NOT_FOUND",
    });
    await expect(vault.remove(missing)).resolves.toBeUndefined();
    await expect(vault.destroyWallet(missing, [missing])).resolves.toBeUndefined();
  });
});
