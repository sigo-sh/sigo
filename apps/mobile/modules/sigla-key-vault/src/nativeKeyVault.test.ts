// `KeyVault` port → 原生模块的翻译：confirmAndSign 的整批过桥形状（bigint → 十进制串、typed data → JSON）
// 与回程映射；原生回来的条数不符 ⇒ 整批作废（宁可失败也不错位广播）。
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { BatchStep, TypedDataPayload } from "@sigla/wallet";

import { createNativeKeyVault, type KeyVaultAuthReasons } from "./nativeKeyVault";

const native = vi.hoisted(() => ({
  confirmAndSign: vi.fn(),
  signTypedData: vi.fn(),
  hasSilentKey: vi.fn(),
  enableCloudBackup: vi.fn(),
  backUpWalletToCloud: vi.fn(),
  restoreCloudBackups: vi.fn(),
  listCloudBackups: vi.fn(),
  deleteCloudBackup: vi.fn(),
  disableCloudBackup: vi.fn(),
  verifyBackupPassword: vi.fn(),
  changeBackupPassword: vi.fn(),
  resetBackupPassword: vi.fn(),
  discardSecretInput: vi.fn(),
  queueCloudBackupEntries: vi.fn(),
  flushCloudBackupQueue: vi.fn(),
}));
vi.mock("./SiglaKeyVault", () => ({ SiglaKeyVault: native }));

const SIGNER = "0x1111111111111111111111111111111111111111";
const REASONS: KeyVaultAuthReasons = {
  deriveAccount: "derive",
  remove: "remove",
  destroyWallet: "destroy",
  destroyAll: "destroyAll",
  createCloudBackup: "backup",
};

const NOTE: TypedDataPayload = {
  domain: { name: "Example", version: "1", chainId: 1337 },
  types: { Note: [{ name: "amount", type: "uint256" }] },
  primaryType: "Note",
  message: { amount: 10n ** 30n },
};

const BATCH: readonly BatchStep[] = [
  { kind: "typedData", typedData: NOTE },
  {
    kind: "evmTransaction",
    transaction: {
      chainId: 421614,
      nonce: 7,
      gas: 60_000n,
      maxFeePerGas: 200_000_000n,
      maxPriorityFeePerGas: 1n,
      to: SIGNER,
      value: 0n,
      data: "0xabcd",
    },
  },
  {
    kind: "cctpDepositIntent",
    intent: {
      chainId: 421614,
      amount: 25_000_000n,
      maxFee: 10_000n,
      nonce: 8,
      gas: 300_000n,
      maxFeePerGas: 2n,
      maxPriorityFeePerGas: 0n,
    },
  },
];

describe("createNativeKeyVault · hasSilentKey", () => {
  beforeEach(() => {
    native.hasSilentKey.mockReset();
  });

  it("只把归一后的地址交给原生，不列全库", async () => {
    native.hasSilentKey.mockResolvedValue(true);
    const { keyVault } = createNativeKeyVault(REASONS);
    const mixed = "0xABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCD";

    await expect(keyVault.hasSilentKey(mixed)).resolves.toBe(true);

    expect(native.hasSilentKey).toHaveBeenCalledExactlyOnceWith(mixed.toLowerCase());
  });
});

describe("createNativeKeyVault · confirmAndSign", () => {
  beforeEach(() => {
    native.confirmAndSign.mockReset();
  });

  it("带 requester（电脑待签请求）⇒ 作为原生 pairing 入参过桥，其余不带", async () => {
    native.confirmAndSign.mockResolvedValue([{ kind: "typedData", signature: "0xsig" }]);
    const { keyVault } = createNativeKeyVault(REASONS);

    await keyVault.confirmAndSign(SIGNER, [{ kind: "typedData", typedData: NOTE }], {
      computer: "MacBook",
    });

    expect(native.confirmAndSign.mock.calls[0]?.[2]).toEqual({ computer: "MacBook" });
  });

  it("整批按原生 Record 形状过桥（数量一律十进制串），回程同序映射成 port 的签名", async () => {
    native.confirmAndSign.mockResolvedValue([
      { kind: "typedData", signature: "0xsig" },
      { kind: "evmTransaction", rawTransaction: "0xraw1", hash: "0xhash1" },
      { kind: "evmTransaction", rawTransaction: "0xraw2", hash: "0xhash2" },
    ]);
    const { keyVault } = createNativeKeyVault(REASONS);

    const signed = await keyVault.confirmAndSign(SIGNER, BATCH);

    expect(native.confirmAndSign).toHaveBeenCalledExactlyOnceWith(SIGNER, [
      {
        kind: "typedData",
        typedDataJson: JSON.stringify({ ...NOTE, message: { amount: "1" + "0".repeat(30) } }),
      },
      {
        kind: "evmTransaction",
        transaction: {
          chainId: "421614",
          nonce: "7",
          gasLimit: "60000",
          maxFeePerGas: "200000000",
          maxPriorityFeePerGas: "1",
          to: SIGNER,
          value: "0",
          data: "0xabcd",
        },
      },
      {
        kind: "cctpDepositIntent",
        intent: {
          chainId: "421614",
          amount: "25000000",
          maxFee: "10000",
          nonce: "8",
          gasLimit: "300000",
          maxFeePerGas: "2",
          maxPriorityFeePerGas: "0",
        },
      },
    ]);
    expect(signed).toEqual([
      { kind: "typedData", signature: "0xsig" },
      { kind: "transaction", rawTransaction: "0xraw1", hash: "0xhash1" },
      { kind: "transaction", rawTransaction: "0xraw2", hash: "0xhash2" },
    ]);
  });

  it("原生回来的条数与批不符 ⇒ 整批作废", async () => {
    native.confirmAndSign.mockResolvedValue([{ kind: "typedData", signature: "0xsig" }]);
    const { keyVault } = createNativeKeyVault(REASONS);

    await expect(keyVault.confirmAndSign(SIGNER, BATCH)).rejects.toThrow(/mismatched batch/);
  });
});

describe("createNativeKeyVault · 云备份（ADR-0183）", () => {
  const OTHER = "0x2222222222222222222222222222222222222222";
  const CHECKSUM = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
  const LOWER = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";

  beforeEach(() => {
    native.enableCloudBackup.mockReset();
    native.backUpWalletToCloud.mockReset();
    native.restoreCloudBackups.mockReset();
    native.listCloudBackups.mockReset();
  });

  it("打开开关：元数据过桥，缺省字段给 null；只过句柄，不过任何秘密", async () => {
    native.enableCloudBackup.mockResolvedValue({ joined: true });
    const { keyVault } = createNativeKeyVault(REASONS);

    const result = await keyVault.enableCloudBackup("pw-handle", [
      {
        vaultId: SIGNER,
        kind: "seed",
        walletName: "Savings",
        accounts: [
          { index: 0, name: "Main", hidden: false },
          { index: 2, name: undefined, hidden: true },
        ],
      },
      {
        vaultId: OTHER,
        kind: "importedKey",
        walletName: undefined,
        accounts: [{ index: 0, name: undefined, hidden: false }],
      },
    ]);

    expect(result).toEqual({ joined: true });
    expect(native.enableCloudBackup).toHaveBeenCalledWith(
      "pw-handle",
      [
        {
          vaultId: SIGNER,
          kind: "seed",
          walletName: "Savings",
          accounts: [
            { index: 0, name: "Main", hidden: false },
            { index: 2, name: null, hidden: true },
          ],
        },
        {
          vaultId: OTHER,
          kind: "importedKey",
          walletName: null,
          accounts: [{ index: 0, name: null, hidden: false }],
        },
      ],
      "backup",
    );
  });

  it("补一个钱包：同一形状、带认证面文案", async () => {
    native.backUpWalletToCloud.mockResolvedValue(undefined);
    const { keyVault } = createNativeKeyVault(REASONS);

    await keyVault.backUpWalletToCloud({
      vaultId: SIGNER,
      kind: "seed",
      walletName: "Savings",
      accounts: [{ index: 0, name: undefined, hidden: false }],
    });

    expect(native.backUpWalletToCloud).toHaveBeenCalledWith(
      {
        vaultId: SIGNER,
        kind: "seed",
        walletName: "Savings",
        accounts: [{ index: 0, name: null, hidden: false }],
      },
      "backup",
    );
  });

  it("清单与恢复结果：原生回来的 EIP-55 地址一律小写归一，缺省字段保持 undefined", async () => {
    native.listCloudBackups.mockResolvedValue({
      provider: "icloud",
      keyFile: true,
      entries: [{ vaultId: CHECKSUM, kind: "walletMetadata", sealedAt: 5 }],
    });
    native.restoreCloudBackups.mockResolvedValue({
      wallets: [
        {
          vaultId: CHECKSUM,
          kind: "seed",
          alreadyExisted: false,
          accounts: [{ index: 0, address: CHECKSUM, hidden: true }],
        },
      ],
      rejectedEntries: 1,
    });
    const { keyVault } = createNativeKeyVault(REASONS);

    expect(await keyVault.listCloudBackups({ interactive: false })).toEqual({
      provider: "icloud",
      keyFile: true,
      entries: [{ vaultId: LOWER, kind: "walletMetadata", sealedAt: 5 }],
    });
    expect(await keyVault.restoreCloudBackups("pw-handle")).toEqual({
      wallets: [
        {
          vaultId: LOWER,
          kind: "seed",
          alreadyExisted: false,
          walletName: undefined,
          accounts: [{ index: 0, address: LOWER, name: undefined, hidden: true }],
        },
      ],
      rejectedEntries: 1,
    });
    expect(native.listCloudBackups).toHaveBeenCalledWith(false);
  });

  it("删云端备份 / 关闭开关 / 释放句柄原样转给原生", async () => {
    native.deleteCloudBackup.mockResolvedValue(undefined);
    native.disableCloudBackup.mockResolvedValue(undefined);
    native.discardSecretInput.mockResolvedValue(undefined);
    const { keyVault } = createNativeKeyVault(REASONS);

    await keyVault.deleteCloudBackup(SIGNER, { interactive: false });
    await keyVault.disableCloudBackup();
    await keyVault.discardSecretInput("pw-handle");

    expect(native.deleteCloudBackup).toHaveBeenCalledWith(SIGNER, false);
    expect(native.disableCloudBackup).toHaveBeenCalledWith();
    expect(native.discardSecretInput).toHaveBeenCalledWith("pw-handle");
  });

  it("备份密码三条命令：句柄原样过桥；重置的元数据同开开关的形状（缺省给 null）、带认证文案", async () => {
    native.verifyBackupPassword.mockResolvedValue(undefined);
    native.changeBackupPassword.mockResolvedValue(undefined);
    native.resetBackupPassword.mockResolvedValue({ removedEntries: 2, leftoverEntries: 0 });
    const { keyVault } = createNativeKeyVault(REASONS);

    await keyVault.verifyBackupPassword("pw");
    await keyVault.changeBackupPassword("old", "new");
    const reset = await keyVault.resetBackupPassword("pw", [
      {
        vaultId: SIGNER,
        kind: "importedKey",
        walletName: undefined,
        accounts: [{ index: 0, name: undefined, hidden: false }],
      },
    ]);

    expect(native.verifyBackupPassword).toHaveBeenCalledWith("pw");
    expect(native.changeBackupPassword).toHaveBeenCalledWith("old", "new");
    expect(native.resetBackupPassword).toHaveBeenCalledWith(
      "pw",
      [
        {
          vaultId: SIGNER,
          kind: "importedKey",
          walletName: null,
          accounts: [{ index: 0, name: null, hidden: false }],
        },
      ],
      "backup",
    );
    expect(reset).toEqual({ removedEntries: 2, leftoverEntries: 0 });
  });

  it("静默同步：排队按同一形状过桥（缺省字段给 null），上传结果的地址小写归一", async () => {
    native.queueCloudBackupEntries.mockResolvedValue(undefined);
    native.flushCloudBackupQueue.mockResolvedValue({
      uploaded: [{ vaultId: CHECKSUM, kind: "seed", removal: false }],
      pending: [{ vaultId: CHECKSUM, kind: "walletMetadata", removal: true }],
    });
    const { keyVault } = createNativeKeyVault(REASONS);

    await keyVault.queueCloudBackupEntries({
      wallets: [
        {
          vaultId: SIGNER,
          kind: "importedKey",
          walletName: undefined,
          accounts: [{ index: 0, name: undefined, hidden: false }],
        },
      ],
    });

    expect(native.queueCloudBackupEntries).toHaveBeenCalledWith([
      {
        vaultId: SIGNER,
        kind: "importedKey",
        walletName: null,
        accounts: [{ index: 0, name: null, hidden: false }],
      },
    ]);
    expect(await keyVault.flushCloudBackupQueue()).toEqual({
      uploaded: [{ vaultId: LOWER, kind: "seed", removal: false }],
      pending: [{ vaultId: LOWER, kind: "walletMetadata", removal: true }],
    });
  });
});
