// 本地钱包 application 命令整机测试：真 domain 规则 + `/testing` 门的 fake 金库与内存仓储。
// 只断言对外可观察行为——命令结果 / 拒绝原因、落盘的钱包元数据、金库里留下了什么、金库被调了什么。
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import {
  DELETE_BACKUP_CHECK_WINDOW_MS,
  LOCAL_WALLET_ACCOUNT_LIMIT,
  type LocalWallet,
  type SeedWallet,
} from "../domain/localWallet";
import {
  createFakeKeyVault,
  createMemoryLocalWalletRepository,
  type FakeKeyVaultOptions,
} from "../testing";
import { KeyVaultError } from "./keyVaultError";
import { createLocalWalletCommands } from "./localWalletCommands";

// 公开测试向量（BIP-39 / Hardhat），不是任何真实资产的密钥。
const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";
const HARDHAT_ACCOUNT_0 = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address;
const HARDHAT_ACCOUNT_1 = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as Address;
const ANOTHER_MNEMONIC =
  "legal winner thank year wave sausage worth useful legal winner thank yellow";
const THIRD_MNEMONIC =
  "letter advice cage absurd amount doctor acoustic avoid letter advice cage above";
const HARDHAT_KEY_0 = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const ANVIL_KEY_9 = "0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6";
const ANVIL_ADDRESS_9 = "0xa0ee7a142d267c1f36714e4a8f75612f20a79720" as Address;
const PASSWORD = "violet-harbor-71-quietly";

function setup(options: FakeKeyVaultOptions = {}, wallets: readonly LocalWallet[] = []) {
  let t = 1_000;
  const vault = createFakeKeyVault({ mnemonics: [HARDHAT_MNEMONIC], ...options });
  const repository = createMemoryLocalWalletRepository(wallets);
  const commands = createLocalWalletCommands({
    keyVault: vault,
    repository,
    deviceSecurity: vault.deviceSecurity,
    now: () => (t += 1),
  });
  return { vault, repository, commands };
}

/** 造旧版遗留的稀疏态：账户集里没有这些地址（旧版允许单删派生账户，命令已不再提供）。 */
async function dropAccounts(
  context: ReturnType<typeof setup>,
  vaultId: Address,
  addresses: readonly Address[],
) {
  const wallet = (await context.repository.list()).find((item) => item.vaultId === vaultId);
  if (wallet?.kind !== "seed") throw new Error("seed wallet expected");
  await context.repository.save({
    ...wallet,
    accounts: wallet.accounts.filter((account) => !addresses.includes(account.address)),
  });
}

/** 打开 iCloud 开关（本机全部钱包一次上传）。 */
function cloudBackUp(context: ReturnType<typeof setup>) {
  return context.commands.enableCloudBackup(
    context.vault.stageSecretInput("backupPassword", PASSWORD),
    { accountOf: () => undefined },
  );
}

async function createdSeed(context: ReturnType<typeof setup>): Promise<SeedWallet> {
  const result = await context.commands.create();
  if (!result.ok) throw new Error(result.reason);
  return result.wallet;
}

describe("create —— 新建助记词钱包", () => {
  it("金库生成 seed，落盘 seed 钱包：vaultId = index-0 地址、未备份", async () => {
    const context = setup();

    const result = await context.commands.create();

    expect(result).toEqual({
      ok: true,
      wallet: {
        kind: "seed",
        name: "Recovery phrase 1",
        vaultId: HARDHAT_ACCOUNT_0,
        accounts: [{ index: 0, address: HARDHAT_ACCOUNT_0 }],
        backup: "unbacked",
        backupUpdatedAt: undefined,
        createdAt: expect.any(Number),
      },
      address: HARDHAT_ACCOUNT_0,
      backupQueued: false,
    });
    expect(context.repository.snapshot()).toEqual([result.ok && result.wallet]);
    expect(context.vault.hasSeed(HARDHAT_ACCOUNT_0)).toBe(true);
    expect(context.vault.keyTier(HARDHAT_ACCOUNT_0)).toBe("confirmed");
  });

  it("无锁屏拒建：不碰金库、不落盘", async () => {
    const context = setup({ passcodeSet: false });

    expect(await context.commands.create()).toEqual({ ok: false, reason: "deviceNotSecure" });
    expect(context.vault.callsOf("createMnemonic")).toHaveLength(0);
    expect(context.repository.snapshot()).toEqual([]);
  });

  it("无硬件级密钥保护拒建：级别由金库判（构建档放行规则只在原生），安全门错误码收敛成业务拒绝", async () => {
    const context = setup({ securityLevel: "softwareRefused" });

    expect(await context.commands.create()).toEqual({ ok: false, reason: "securityLevelRefused" });
    expect(context.repository.snapshot()).toEqual([]);
  });

  it("软件级 keystore 且原生已放行（Debug 模拟器）：可建，不当成拒建", async () => {
    const context = setup({ securityLevel: "software" });

    const result = await context.commands.create();
    expect(result.ok).toBe(true);
    expect(context.vault.callsOf("createMnemonic")).toHaveLength(1);
  });

  it("预判之后锁屏被关掉（竞态）：金库自己拒，同样收敛成 deviceNotSecure", async () => {
    const context = setup();
    context.vault.failNext("createMnemonic", "ERR_VAULT_DEVICE_NOT_SECURE");

    expect(await context.commands.create()).toEqual({ ok: false, reason: "deviceNotSecure" });
  });

  it("金库失败（用户取消认证等）原样以 KeyVaultError 抛出，不落盘", async () => {
    const context = setup();
    context.vault.failNext("createMnemonic", "ERR_VAULT_USER_CANCELED");

    await expect(context.commands.create()).rejects.toMatchObject({
      name: "KeyVaultError",
      code: "ERR_VAULT_USER_CANCELED",
    });
    expect(context.repository.snapshot()).toEqual([]);
  });
});

describe("importMnemonic —— 导入助记词", () => {
  it("经原生输入句柄导入：落盘 seed 钱包，视为已手抄（用户手里本就有这份助记词）", async () => {
    const context = setup({ mnemonics: [] });
    const handle = context.vault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC);

    const result = await context.commands.importMnemonic(handle);

    expect(result).toMatchObject({
      ok: true,
      outcome: "imported",
      address: HARDHAT_ACCOUNT_0,
      wallet: { kind: "seed", vaultId: HARDHAT_ACCOUNT_0, backup: "manualVerified" },
    });
    expect(context.vault.callsOf("importMnemonic")).toEqual([{ method: "importMnemonic", handle }]);
  });

  it("已在本机的钱包：返回 existing、不另建；再输一遍助记词即证明持有 ⇒ 记手抄已验", async () => {
    const context = setup();
    const created = await createdSeed(context);

    const result = await context.commands.importMnemonic(
      context.vault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
    );

    expect(result).toEqual({
      ok: true,
      outcome: "existing",
      wallet: { ...created, backup: "manualVerified", backupUpdatedAt: expect.any(Number) },
      address: HARDHAT_ACCOUNT_0,
      backupQueued: false,
    });
    expect(context.repository.snapshot()).toHaveLength(1);
  });

  it("index-0 账户移除过的钱包再导入同一助记词：按 vaultId 认出，派生账户与备份不被覆盖", async () => {
    const context = setup();
    const created = await createdSeed(context);
    await context.commands.deriveAccount(created.vaultId);
    await cloudBackUp(context);
    await dropAccounts(context, created.vaultId, [HARDHAT_ACCOUNT_0]);

    const result = await context.commands.importMnemonic(
      context.vault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
    );

    expect(result).toMatchObject({
      ok: true,
      outcome: "existing",
      wallet: {
        accounts: [
          { index: 0, address: HARDHAT_ACCOUNT_0 },
          { index: 1, address: HARDHAT_ACCOUNT_1 },
        ],
        backup: "fullyBacked",
      },
    });
    expect(context.repository.snapshot()).toHaveLength(1);
  });

  it("导入私钥钱包上再导入它的助记词：升级成 seed 钱包（金库里的 seed 不成孤儿）", async () => {
    const context = setup({ mnemonics: [] });
    const hardhatKey0 = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
    await context.commands.importPrivateKey(
      context.vault.stageSecretInput("privateKey", hardhatKey0),
    );

    const result = await context.commands.importMnemonic(
      context.vault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
    );

    expect(result).toMatchObject({
      ok: true,
      outcome: "existing",
      wallet: { kind: "seed", vaultId: HARDHAT_ACCOUNT_0, backup: "manualVerified" },
    });
    expect(context.vault.hasSeed(HARDHAT_ACCOUNT_0)).toBe(true);
    expect(await context.commands.deriveAccount(HARDHAT_ACCOUNT_0)).toMatchObject({ ok: true });
  });

  it("无锁屏拒绝导入", async () => {
    const context = setup({ passcodeSet: false });
    const handle = context.vault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC);

    expect(await context.commands.importMnemonic(handle)).toEqual({
      ok: false,
      reason: "deviceNotSecure",
    });
    expect(context.vault.callsOf("importMnemonic")).toHaveLength(0);
  });
});

describe("importPrivateKey —— 导入私钥", () => {
  it("落盘单地址钱包，仍未备份（本机可能是唯一副本，同受备份门）", async () => {
    const context = setup();

    const result = await context.commands.importPrivateKey(
      context.vault.stageSecretInput("privateKey", ANVIL_KEY_9),
    );

    expect(result).toMatchObject({
      ok: true,
      outcome: "imported",
      address: ANVIL_ADDRESS_9,
      wallet: { kind: "importedKey", vaultId: ANVIL_ADDRESS_9, backup: "unbacked" },
    });
  });

  it("私钥对应地址已是某个 seed 钱包的派生账户 ⇒ existing，不另建钱包", async () => {
    const context = setup();
    const created = await createdSeed(context);
    const hardhatKey0 = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";

    const result = await context.commands.importPrivateKey(
      context.vault.stageSecretInput("privateKey", hardhatKey0),
    );

    expect(result).toEqual({
      ok: true,
      outcome: "existing",
      wallet: created,
      address: HARDHAT_ACCOUNT_0,
      backupQueued: false,
    });
    expect(context.repository.snapshot()).toHaveLength(1);
  });

  it("无锁屏拒绝导入", async () => {
    const context = setup({ passcodeSet: false });
    const handle = context.vault.stageSecretInput("privateKey", ANVIL_KEY_9);

    expect(await context.commands.importPrivateKey(handle)).toEqual({
      ok: false,
      reason: "deviceNotSecure",
    });
  });
});

describe("deriveAccount —— 派生", () => {
  it("同一 vault 下按索引递增派生，地址落金库确认档", async () => {
    const context = setup();
    const created = await createdSeed(context);

    const result = await context.commands.deriveAccount(created.vaultId);

    expect(result).toMatchObject({ ok: true, account: { index: 1, address: HARDHAT_ACCOUNT_1 } });
    expect(result.ok && result.wallet.accounts.map((a) => a.index)).toEqual([0, 1]);
    expect(context.vault.callsOf("deriveAccount")).toEqual([
      { method: "deriveAccount", vaultId: HARDHAT_ACCOUNT_0, index: 1 },
    ]);
    expect(context.vault.keyTier(HARDHAT_ACCOUNT_1)).toBe("confirmed");
  });

  it("withSignIn 且金库提供建号确认面 ⇒ 走 deriveAccountWithSignIn（不再单走 deriveAccount），带回预授权结果", async () => {
    const context = setup();
    const created = await createdSeed(context);
    const withSignIn: string[] = [];
    const keyVault = {
      ...context.vault,
      deriveAccountWithSignIn: async (vaultId: Address, index: number) => {
        withSignIn.push(`${vaultId}:${index}`);
        return {
          address: await context.vault.deriveAccount(vaultId, index),
          signInAuthorized: true,
        };
      },
    };
    const commands = createLocalWalletCommands({
      keyVault,
      repository: context.repository,
      deviceSecurity: context.vault.deviceSecurity,
      now: () => 1,
    });

    const result = await commands.deriveAccount(created.vaultId, { withSignIn: true });

    expect(result).toMatchObject({ ok: true, account: { index: 1 }, signInAuthorized: true });
    expect(withSignIn).toEqual([`${HARDHAT_ACCOUNT_0}:1`]);
  });

  it("金库没有建号确认面（Android）/ 不要预授权 ⇒ 普通派生，signInAuthorized 恒 false", async () => {
    const context = setup();
    const created = await createdSeed(context);

    const plain = await context.commands.deriveAccount(created.vaultId, { withSignIn: true });
    const noOption = await context.commands.deriveAccount(created.vaultId);

    expect(plain).toMatchObject({ ok: true, signInAuthorized: false });
    expect(noOption).toMatchObject({ ok: true, signInAuthorized: false });
  });

  it(`派生到 ${LOCAL_WALLET_ACCOUNT_LIMIT} 条上限：第 ${LOCAL_WALLET_ACCOUNT_LIMIT + 1} 条拒绝，且不为它弹认证读 seed`, async () => {
    const context = setup();
    const created = await createdSeed(context);
    for (let i = 1; i < LOCAL_WALLET_ACCOUNT_LIMIT; i += 1) {
      const derived = await context.commands.deriveAccount(created.vaultId);
      expect(derived.ok).toBe(true);
    }

    const overflow = await context.commands.deriveAccount(created.vaultId);

    expect(overflow).toEqual({ ok: false, reason: "accountLimitReached" });
    expect(context.vault.callsOf("deriveAccount")).toHaveLength(LOCAL_WALLET_ACCOUNT_LIMIT - 1);
    const [persisted] = context.repository.snapshot() as SeedWallet[];
    expect(persisted?.accounts).toHaveLength(LOCAL_WALLET_ACCOUNT_LIMIT);
  });

  it("派生账户共享 vault 的备份状态", async () => {
    const context = setup();
    const created = await createdSeed(context);
    await context.commands.recordManualBackupVerified(created.vaultId);

    const result = await context.commands.deriveAccount(created.vaultId);

    expect(result.ok && result.wallet.backup).toBe("manualVerified");
  });

  it("并发派生拿到不同索引（命令串行）", async () => {
    const context = setup();
    const created = await createdSeed(context);

    const [a, b] = await Promise.all([
      context.commands.deriveAccount(created.vaultId),
      context.commands.deriveAccount(created.vaultId),
    ]);

    expect([a.ok && a.account.index, b.ok && b.account.index]).toEqual([1, 2]);
  });

  it("导入私钥钱包不可派生；未知 vault 拒绝", async () => {
    const context = setup();
    await context.commands.importPrivateKey(
      context.vault.stageSecretInput("privateKey", ANVIL_KEY_9),
    );

    expect(await context.commands.deriveAccount(ANVIL_ADDRESS_9)).toEqual({
      ok: false,
      reason: "notSeedWallet",
    });
    expect(await context.commands.deriveAccount(HARDHAT_ACCOUNT_1)).toEqual({
      ok: false,
      reason: "unknownWallet",
    });
  });
});

describe("备份命令", () => {
  it("手抄已验 → manualVerified；再记云备份 → fullyBacked；时间戳随之刷新", async () => {
    const context = setup();
    const created = await createdSeed(context);

    const manual = await context.commands.recordManualBackupVerified(created.vaultId);
    const cloud = await cloudBackUp(context);

    expect(manual.ok && manual.wallet.backup).toBe("manualVerified");
    expect(cloud.ok && cloud.wallets[0]?.backup).toBe("fullyBacked");
    expect(
      cloud.ok && manual.ok && cloud.wallets[0]!.backupUpdatedAt! > manual.wallet.backupUpdatedAt!,
    ).toBe(true);
    expect(context.repository.snapshot()[0]?.backup).toBe("fullyBacked");
  });

  it("未知 vault 拒绝", async () => {
    const context = setup();
    expect(await context.commands.recordManualBackupVerified(HARDHAT_ACCOUNT_0)).toEqual({
      ok: false,
      reason: "unknownWallet",
    });
  });
});

describe("deleteAllWallets —— 重置钱包", () => {
  it("一次认证清空金库全部条目（seed / 确认档 / 静默档）与全部钱包元数据，无需备份前置检查", async () => {
    const context = setup();
    const created = await createdSeed(context);
    await context.commands.deriveAccount(created.vaultId);
    await context.commands.importPrivateKey(
      context.vault.stageSecretInput("privateKey", ANVIL_KEY_9),
    );
    const agent = await context.vault.createSilentKey();

    const result = await context.commands.deleteAllWallets();

    expect(result).toEqual({ ok: true, removedVaultIds: [created.vaultId, ANVIL_ADDRESS_9] });
    expect(context.vault.callsOf("destroyAll")).toHaveLength(1);
    expect(context.vault.callsOf("destroyWallet")).toHaveLength(0);
    expect(context.vault.hasSeed(created.vaultId)).toBe(false);
    expect(context.vault.keyTier(HARDHAT_ACCOUNT_1)).toBeUndefined();
    expect(context.vault.keyTier(ANVIL_ADDRESS_9)).toBeUndefined();
    expect(context.vault.keyTier(agent)).toBeUndefined();
    expect(context.repository.snapshot()).toEqual([]);
  });

  it("不触碰云备份：重置后云端文件原样在，且仍可恢复", async () => {
    const context = setup();
    const created = await createdSeed(context);
    await cloudBackUp(context);
    const before = context.vault.cloud.files();
    expect(before).toHaveLength(2);

    await context.commands.deleteAllWallets();

    expect(context.vault.cloud.files()).toEqual(before);
    expect(context.vault.callsOf("deleteCloudBackup")).toHaveLength(0);
    const restored = await context.commands.restoreCloudBackups(
      context.vault.stageSecretInput("backupPassword", PASSWORD),
    );
    expect(restored).toMatchObject({ ok: true, wallets: [{ outcome: "restored" }] });
  });

  it("重置把云备份开关置关（本机备份密钥随金库清空），钱包编号计数器保留（云备份里还有旧名字）", async () => {
    const context = setup();
    await createdSeed(context);
    await cloudBackUp(context);
    expect((await context.commands.cloudBackupSettings()).enabled).toBe(true);

    await context.commands.deleteAllWallets();

    expect(await context.commands.cloudBackupSettings()).toEqual({
      enabled: false,
      passwordVerifiedAt: undefined,
    });
    expect(context.vault.backupKeysId()).toBeUndefined();
    const next = await context.commands.importMnemonic(
      context.vault.stageSecretInput("mnemonic", ANOTHER_MNEMONIC),
    );
    expect(next).toMatchObject({ ok: true, wallet: { name: "Recovery phrase 2" } });
  });

  it("用户取消认证：金库与元数据都不动，可直接重试", async () => {
    const context = setup();
    const created = await createdSeed(context);
    const before = context.repository.snapshot();
    context.vault.failNext("destroyAll", "ERR_VAULT_USER_CANCELED");

    await expect(context.commands.deleteAllWallets()).rejects.toBeInstanceOf(KeyVaultError);

    expect(context.vault.hasSeed(created.vaultId)).toBe(true);
    expect(context.repository.snapshot()).toEqual(before);
    expect(await context.commands.deleteAllWallets()).toMatchObject({ ok: true });
    expect(context.vault.hasSeed(created.vaultId)).toBe(false);
  });

  it("本机没有任何钱包也可重置（幂等）", async () => {
    const context = setup();
    expect(await context.commands.deleteAllWallets()).toEqual({ ok: true, removedVaultIds: [] });
  });
});

describe("deleteWallet —— 删除钱包", () => {
  it("未备份 ⇒ backupCheckRequired：金库与元数据都不动", async () => {
    const context = setup();
    const created = await createdSeed(context);

    expect(await context.commands.deleteWallet(created.vaultId)).toEqual({
      ok: false,
      reason: "backupCheckRequired",
    });
    expect(context.vault.hasSeed(created.vaultId)).toBe(true);
    expect(context.vault.callsOf("destroyWallet")).toHaveLength(0);
    expect(context.repository.snapshot()).toEqual([created]);
  });

  it("元数据记着已备份也拦：导入助记词（视为已手抄）/ 云备份都不算本次删除前的检查", async () => {
    const context = setup();
    const imported = await context.commands.importMnemonic(
      context.vault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
    );
    await cloudBackUp(context);

    expect(imported.ok && imported.wallet.backup).toBe("manualVerified");
    expect(await context.commands.deleteWallet(HARDHAT_ACCOUNT_0)).toEqual({
      ok: false,
      reason: "backupCheckRequired",
    });
    expect(context.vault.hasSeed(HARDHAT_ACCOUNT_0)).toBe(true);
  });

  it("抽查通过后放行：一次销毁全部挂着的 key 与 seed、删元数据，返回被删的账户地址", async () => {
    const context = setup();
    const created = await createdSeed(context);
    await context.commands.deriveAccount(created.vaultId);
    await context.commands.recordManualBackupVerified(created.vaultId);

    const result = await context.commands.deleteWallet(created.vaultId);

    expect(result).toEqual({
      ok: true,
      cloudBackup: "deleted",
      removedAddresses: [HARDHAT_ACCOUNT_0, HARDHAT_ACCOUNT_1],
    });
    expect(context.vault.callsOf("destroyWallet")).toEqual([
      {
        method: "destroyWallet",
        vaultId: HARDHAT_ACCOUNT_0,
        addresses: [HARDHAT_ACCOUNT_0, HARDHAT_ACCOUNT_1],
      },
    ]);
    expect(context.vault.hasSeed(created.vaultId)).toBe(false);
    expect(await context.vault.listAccounts()).toEqual([]);
    expect(context.repository.snapshot()).toEqual([]);
  });

  it("检查有时效：抽查过了 10 分钟再删 ⇒ 重新检查", async () => {
    let t = 1_000;
    const vault = createFakeKeyVault({ mnemonics: [HARDHAT_MNEMONIC] });
    const commands = createLocalWalletCommands({
      keyVault: vault,
      repository: createMemoryLocalWalletRepository(),
      deviceSecurity: vault.deviceSecurity,
      now: () => t,
    });
    await commands.create();
    await commands.recordManualBackupVerified(HARDHAT_ACCOUNT_0);

    t += DELETE_BACKUP_CHECK_WINDOW_MS + 1;

    expect(await commands.deleteWallet(HARDHAT_ACCOUNT_0)).toEqual({
      ok: false,
      reason: "backupCheckRequired",
    });
    expect(vault.hasSeed(HARDHAT_ACCOUNT_0)).toBe(true);
  });

  it("移除过的派生账户 key 已不在：只销毁仍挂着的那些", async () => {
    const context = setup();
    const created = await createdSeed(context);
    await context.commands.deriveAccount(created.vaultId);
    await dropAccounts(context, created.vaultId, [HARDHAT_ACCOUNT_1]);
    await context.commands.recordManualBackupVerified(created.vaultId);

    expect(await context.commands.deleteWallet(created.vaultId)).toEqual({
      ok: true,
      removedAddresses: [HARDHAT_ACCOUNT_0],
      cloudBackup: "deleted",
    });
    expect(context.vault.hasSeed(created.vaultId)).toBe(false);
  });

  it("导入私钥钱包：抽查后删 key 与元数据", async () => {
    const context = setup();
    await context.commands.importPrivateKey(
      context.vault.stageSecretInput("privateKey", ANVIL_KEY_9),
    );
    await context.commands.recordManualBackupVerified(ANVIL_ADDRESS_9);

    expect(await context.commands.deleteWallet(ANVIL_ADDRESS_9)).toEqual({
      ok: true,
      removedAddresses: [ANVIL_ADDRESS_9],
      cloudBackup: "deleted",
    });
    expect(context.vault.keyTier(ANVIL_ADDRESS_9)).toBeUndefined();
    expect(context.repository.snapshot()).toEqual([]);
  });

  it("用户取消认证：什么都不删、元数据不动，检查仍有效可直接重试", async () => {
    const context = setup();
    const created = await createdSeed(context);
    await context.commands.deriveAccount(created.vaultId);
    await context.commands.recordManualBackupVerified(created.vaultId);
    const before = context.repository.snapshot();
    context.vault.failNext("destroyWallet", "ERR_VAULT_USER_CANCELED");

    await expect(context.commands.deleteWallet(created.vaultId)).rejects.toBeInstanceOf(
      KeyVaultError,
    );

    expect(context.vault.hasSeed(created.vaultId)).toBe(true);
    expect(context.vault.keyTier(HARDHAT_ACCOUNT_1)).toBe("confirmed");
    expect(context.repository.snapshot()).toEqual(before);
    expect(await context.commands.deleteWallet(created.vaultId)).toMatchObject({ ok: true });
  });

  it("未知 vault 拒绝", async () => {
    const context = setup();
    expect(await context.commands.deleteWallet(HARDHAT_ACCOUNT_0)).toEqual({
      ok: false,
      reason: "unknownWallet",
    });
  });
});

describe("查询", () => {
  it("wallets() 列出全部本地钱包；walletOf() 按任一账户地址找所属钱包", async () => {
    const context = setup();
    const created = await createdSeed(context);
    await context.commands.deriveAccount(created.vaultId);

    expect(await context.commands.wallets()).toHaveLength(1);
    expect((await context.commands.walletOf(HARDHAT_ACCOUNT_1))?.vaultId).toBe(HARDHAT_ACCOUNT_0);
    expect(await context.commands.walletOf(ANVIL_ADDRESS_9)).toBeUndefined();
  });
});

describe("钱包名与编号", () => {
  it("新建 / 导入助记词默认「Recovery phrase N」，编号逐个递增", async () => {
    const context = setup({ mnemonics: [HARDHAT_MNEMONIC, ANOTHER_MNEMONIC] });
    const first = await context.commands.create();
    const second = await context.commands.importMnemonic(
      context.vault.stageSecretInput("mnemonic", THIRD_MNEMONIC),
    );

    expect(first.ok && first.wallet.name).toBe("Recovery phrase 1");
    expect(second.ok && second.wallet.kind === "seed" && second.wallet.name).toBe(
      "Recovery phrase 2",
    );
  });

  it("删除钱包后编号不回收：下一个仍是 Recovery phrase 3", async () => {
    const context = setup({ mnemonics: [HARDHAT_MNEMONIC, ANOTHER_MNEMONIC, THIRD_MNEMONIC] });
    const first = await createdSeed(context);
    await createdSeed(context);
    await context.commands.recordManualBackupVerified(first.vaultId);
    expect(await context.commands.deleteWallet(first.vaultId)).toMatchObject({ ok: true });

    const third = await createdSeed(context);

    expect(third.name).toBe("Recovery phrase 3");
    expect(context.repository.snapshot().map((w) => (w.kind === "seed" ? w.name : null))).toEqual([
      "Recovery phrase 2",
      "Recovery phrase 3",
    ]);
  });

  it("导入时可传钱包名（去空白）；已在本机的助记词不改名也不烧编号", async () => {
    const context = setup({ mnemonics: [] });
    const named = await context.commands.importMnemonic(
      context.vault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
      { walletName: "  Savings  " },
    );
    expect(named.ok && named.wallet.kind === "seed" && named.wallet.name).toBe("Savings");

    const again = await context.commands.importMnemonic(
      context.vault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
      { walletName: "Other" },
    );
    expect(again.ok && again.outcome).toBe("existing");
    expect(again.ok && again.wallet.kind === "seed" && again.wallet.name).toBe("Savings");

    // 自定义名没占编号：下一个默认钱包仍是 Recovery phrase 1
    const next = await context.commands.importMnemonic(
      context.vault.stageSecretInput("mnemonic", ANOTHER_MNEMONIC),
    );
    expect(next.ok && next.wallet.kind === "seed" && next.wallet.name).toBe("Recovery phrase 1");
  });

  it("导入钱包名超 24 字 ⇒ invalidName，金库零调用、输入句柄未消耗", async () => {
    const context = setup({ mnemonics: [] });

    const result = await context.commands.importMnemonic(
      context.vault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
      { walletName: "n".repeat(25) },
    );

    expect(result).toEqual({ ok: false, reason: "invalidName" });
    expect(context.vault.callsOf("importMnemonic")).toEqual([]);
    expect(context.repository.snapshot()).toEqual([]);
  });

  it("导入私钥钱包没有钱包名；再导入它的助记词升级成 seed 时才领「Recovery phrase N」", async () => {
    const context = setup({ mnemonics: [] });
    const imported = await context.commands.importPrivateKey(
      context.vault.stageSecretInput("privateKey", HARDHAT_KEY_0),
    );
    expect(imported.ok && imported.wallet).not.toHaveProperty("name");

    const upgraded = await context.commands.importMnemonic(
      context.vault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
    );
    expect(upgraded.ok && upgraded.wallet).toMatchObject({
      kind: "seed",
      name: "Recovery phrase 1",
    });
  });

  it("renameWallet：改名落盘（去空白），24 字上限，未知 / 导入私钥钱包被拒", async () => {
    const context = setup();
    const wallet = await createdSeed(context);

    const renamed = await context.commands.renameWallet(wallet.vaultId, "  Trading  ");
    expect(renamed).toMatchObject({ ok: true, wallet: { name: "Trading" } });
    expect(context.repository.snapshot()[0]).toMatchObject({ name: "Trading" });

    expect(await context.commands.renameWallet(wallet.vaultId, "a".repeat(24))).toMatchObject({
      ok: true,
    });
    expect(await context.commands.renameWallet(wallet.vaultId, "a".repeat(25))).toEqual({
      ok: false,
      reason: "invalidName",
    });
    expect(await context.commands.renameWallet(wallet.vaultId, "   ")).toEqual({
      ok: false,
      reason: "invalidName",
    });
    expect(context.repository.snapshot()[0]).toMatchObject({ name: "a".repeat(24) });

    expect(await context.commands.renameWallet(HARDHAT_ACCOUNT_1, "x")).toEqual({
      ok: false,
      reason: "unknownWallet",
    });
    const key = await context.commands.importPrivateKey(
      context.vault.stageSecretInput("privateKey", ANVIL_KEY_9),
    );
    expect(key.ok && (await context.commands.renameWallet(key.wallet.vaultId, "x"))).toEqual({
      ok: false,
      reason: "notSeedWallet",
    });
  });

  it("改名不动其余元数据（账户集 / 备份状态）", async () => {
    const context = setup();
    const wallet = await createdSeed(context);
    await context.commands.deriveAccount(wallet.vaultId);
    await context.commands.recordManualBackupVerified(wallet.vaultId);

    await context.commands.renameWallet(wallet.vaultId, "Cold");

    expect(context.repository.snapshot()[0]).toMatchObject({
      name: "Cold",
      backup: "manualVerified",
      accounts: [{ index: 0 }, { index: 1 }],
    });
  });
});
