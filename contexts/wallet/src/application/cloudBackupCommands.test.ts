// 云备份命令整机测试（ADR-0183）：真 domain 规则 + `/testing` 门的 fake 金库 / fake 云端 / 内存仓储。
// 「卸载重装 / 换机」= 同一个 fake cloud 交给一只全新的金库与空仓储。只断言对外可观察行为：命令结果、备份状态、
// 云端条目集合、开关状态、金库被调了什么。
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import type { BackupAccountState } from "../domain/backupMetadata";
import type { LocalWallet } from "../domain/localWallet";
import {
  createFakeCloud,
  createFakeKeyVault,
  createMemoryLocalWalletRepository,
  type FakeCloud,
} from "../testing";
import { createLocalWalletCommands, type BackupAccountsSnapshot } from "./localWalletCommands";

// 公开测试向量（BIP-39 / Hardhat），不是任何真实资产的密钥。
const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";
const HARDHAT_ACCOUNT_0 = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address;
const HARDHAT_ACCOUNT_1 = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as Address;
const HARDHAT_ACCOUNT_2 = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc" as Address;
const ANOTHER_MNEMONIC =
  "legal winner thank year wave sausage worth useful legal winner thank yellow";
const ANOTHER_ACCOUNT_0 = "0x58a57ed9d8d624cbd12e2c467d34787555bb1b25" as Address;
const ATTACKER_MNEMONIC =
  "letter advice cage absurd amount doctor acoustic avoid letter advice cage above";
const ANVIL_KEY_9 = "0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6";
const ANVIL_ADDRESS_9 = "0xa0ee7a142d267c1f36714e4a8f75612f20a79720" as Address;
const PASSWORD = "violet-harbor-71-quietly";

/** 一台设备：金库 + 仓储 + 命令，共享传入的云端。 */
function device(
  cloud: FakeCloud = createFakeCloud(),
  options: { mnemonics?: readonly string[]; wallets?: readonly LocalWallet[] } = {},
) {
  let t = 1_000;
  const vault = createFakeKeyVault({ mnemonics: options.mnemonics ?? [HARDHAT_MNEMONIC], cloud });
  const repository = createMemoryLocalWalletRepository(options.wallets);
  const commands = createLocalWalletCommands({
    keyVault: vault,
    repository,
    deviceSecurity: vault.deviceSecurity,
    now: () => (t += 1),
  });
  const password = (text = PASSWORD) => vault.stageSecretInput("backupPassword", text);
  return { cloud, vault, repository, commands, password };
}

/** account 侧的状态（账户名 / 隐藏），按地址查。 */
function accounts(
  states: Readonly<Record<string, BackupAccountState>> = {},
): BackupAccountsSnapshot {
  return { accountOf: (address) => states[address] };
}

const ACCOUNT_STATES = {
  [HARDHAT_ACCOUNT_0]: { name: "Main", hidden: false },
  [HARDHAT_ACCOUNT_2]: { name: "Cold", hidden: true },
};

/** 新建钱包并派生到 index 2（三个账户）。 */
async function seedWithThreeAccounts(context: ReturnType<typeof device>) {
  const created = await context.commands.create();
  if (!created.ok) throw new Error(created.reason);
  await context.commands.deriveAccount(created.wallet.vaultId);
  await context.commands.deriveAccount(created.wallet.vaultId);
  return created.wallet.vaultId;
}

async function importKey(context: ReturnType<typeof device>) {
  await context.commands.importPrivateKey(
    context.vault.stageSecretInput("privateKey", ANVIL_KEY_9),
  );
}

/** 云端条目集合（槽位 = 种类 + vaultId），与封装时间无关。 */
function cloudEntries(cloud: FakeCloud): string[] {
  return cloud
    .files()
    .map((file) => `${file.entry.kind}:${file.entry.vaultId}`)
    .sort();
}

describe("cloudBackupPlan —— 开开关的形态", () => {
  it("云端没有密钥文件 ⇒ setup；有 ⇒ join（沿用那套备份，不另起一套）", async () => {
    const first = device();
    await seedWithThreeAccounts(first);
    expect(await first.commands.cloudBackupPlan()).toEqual({
      ok: true,
      mode: "setup",
      localWallets: 1,
    });
    await first.commands.enableCloudBackup(first.password(), accounts());

    const second = device(first.cloud);
    expect(await second.commands.cloudBackupPlan()).toEqual({
      ok: true,
      mode: "join",
      localWallets: 0,
    });
  });

  it("云端不可用 / 读不到 ⇒ 业务拒绝带原因", async () => {
    const context = device(createFakeCloud({ available: false, reason: "noAccount" }));
    expect(await context.commands.cloudBackupPlan()).toEqual({
      ok: false,
      reason: "cloudUnavailable",
      unavailable: "noAccount",
    });
    const offline = device();
    offline.cloud.failNextList();
    expect(await offline.commands.cloudBackupPlan()).toEqual({
      ok: false,
      reason: "cloudUnreachable",
    });
  });
});

describe("enableCloudBackup —— 打开开关", () => {
  it("本机全部钱包（秘密 + 元数据）一次上传、一次 user presence；全部记云备份腿，开关置开", async () => {
    const context = device();
    const vaultId = await seedWithThreeAccounts(context);
    await importKey(context);

    const result = await context.commands.enableCloudBackup(
      context.password(),
      accounts(ACCOUNT_STATES),
    );

    expect(result).toMatchObject({ ok: true, joined: false });
    expect(result.ok && result.wallets.map((wallet) => wallet.backup)).toEqual([
      "cloudBacked",
      "cloudBacked",
    ]);
    expect(context.vault.callsOf("enableCloudBackup")).toHaveLength(1);
    expect(context.cloud.keyFile()).toBeDefined();
    expect(cloudEntries(context.cloud)).toEqual(
      [
        `seed:${vaultId}`,
        `walletMetadata:${vaultId}`,
        `importedKey:${ANVIL_ADDRESS_9}`,
        `walletMetadata:${ANVIL_ADDRESS_9}`,
      ].sort(),
    );
    expect(context.repository.snapshot().every((wallet) => wallet.backup === "cloudBacked")).toBe(
      true,
    );
    expect(await context.commands.cloudBackupSettings()).toEqual({
      enabled: true,
      passwordVerifiedAt: expect.any(Number),
    });
  });

  it("元数据带入账户名、隐藏状态与助记词名；金库只收句柄与非秘密元数据，句柄随后释放", async () => {
    const context = device();
    const vaultId = await seedWithThreeAccounts(context);
    const handle = context.password();

    await context.commands.enableCloudBackup(handle, accounts(ACCOUNT_STATES));

    const [call] = context.vault.callsOf("enableCloudBackup");
    expect(call).toEqual({
      method: "enableCloudBackup",
      password: handle,
      wallets: [
        {
          vaultId,
          kind: "seed",
          walletName: "Recovery phrase 1",
          accounts: [
            { index: 0, name: "Main", hidden: false },
            { index: 1, name: undefined, hidden: false },
            { index: 2, name: "Cold", hidden: true },
          ],
        },
      ],
    });
    expect(JSON.stringify(call)).not.toContain("test test");
    expect(context.vault.callsOf("discardSecretInput")).toEqual([
      { method: "discardSecretInput", handle },
    ]);
  });

  it("弱密码被拒：什么都不上传、开关不动、句柄照样释放", async () => {
    const context = device();
    await seedWithThreeAccounts(context);

    const result = await context.commands.enableCloudBackup(
      context.password("aaaaaaaaaaaa"),
      accounts(),
    );

    expect(result).toEqual({ ok: false, reason: "weakPassword" });
    expect(context.cloud.files()).toEqual([]);
    expect(context.cloud.keyFile()).toBeUndefined();
    expect((await context.commands.cloudBackupSettings()).enabled).toBe(false);
    expect(context.vault.callsOf("discardSecretInput")).toHaveLength(1);
  });

  it("加入既有备份时密码不对 ⇒ wrongPassword（与篡改同一个错），什么都不写", async () => {
    const first = device();
    await seedWithThreeAccounts(first);
    await first.commands.enableCloudBackup(first.password(), accounts());
    const before = cloudEntries(first.cloud);

    const second = device(first.cloud, { mnemonics: [ANOTHER_MNEMONIC] });
    await second.commands.create();
    const result = await second.commands.enableCloudBackup(
      second.password("another-strong-pass-42"),
      accounts(),
    );

    expect(result).toEqual({ ok: false, reason: "wrongPassword" });
    expect(cloudEntries(first.cloud)).toEqual(before);
    expect(second.repository.snapshot()[0]?.backup).toBe("unbacked");
  });

  it("两台设备都开着、各自新增：按条目分文件，互不覆盖", async () => {
    const first = device();
    const firstVault = await seedWithThreeAccounts(first);
    await first.commands.enableCloudBackup(first.password(), accounts());

    const second = device(first.cloud, { mnemonics: [ANOTHER_MNEMONIC] });
    await second.commands.create();
    const joined = await second.commands.enableCloudBackup(second.password(), accounts());

    expect(joined).toMatchObject({ ok: true, joined: true });
    expect(first.cloud.keyFile()?.keysId).toBe(first.vault.backupKeysId());
    expect(second.vault.backupKeysId()).toBe(first.vault.backupKeysId());
    expect(cloudEntries(first.cloud)).toEqual(
      [
        `seed:${firstVault}`,
        `walletMetadata:${firstVault}`,
        `seed:${ANOTHER_ACCOUNT_0}`,
        `walletMetadata:${ANOTHER_ACCOUNT_0}`,
      ].sort(),
    );
  });

  it("上传中断 ⇒ cloudUnreachable：钱包仍未备份、开关不开（收款门不会提前打开）", async () => {
    const context = device();
    await seedWithThreeAccounts(context);
    context.cloud.failNextWrite();

    const result = await context.commands.enableCloudBackup(context.password(), accounts());

    expect(result).toEqual({ ok: false, reason: "cloudUnreachable" });
    expect(context.repository.snapshot()[0]?.backup).toBe("unbacked");
    expect((await context.commands.cloudBackupSettings()).enabled).toBe(false);
    expect(context.cloud.keyFile()).toBeUndefined();
  });

  it("用户取消认证 ⇒ 金库错误原样抛出，状态不动", async () => {
    const context = device();
    await seedWithThreeAccounts(context);
    context.vault.failNext("enableCloudBackup", "ERR_VAULT_USER_CANCELED");

    await expect(
      context.commands.enableCloudBackup(context.password(), accounts()),
    ).rejects.toMatchObject({ code: "ERR_VAULT_USER_CANCELED" });
    expect(context.repository.snapshot()[0]?.backup).toBe("unbacked");
    expect((await context.commands.cloudBackupSettings()).enabled).toBe(false);
  });

  it("云端不可用 ⇒ cloudUnavailable 带原因", async () => {
    const context = device(createFakeCloud({ available: false, reason: "noAccount" }));
    await seedWithThreeAccounts(context);
    expect(await context.commands.enableCloudBackup(context.password(), accounts())).toEqual({
      ok: false,
      reason: "cloudUnavailable",
      unavailable: "noAccount",
    });
  });

  it("已手抄的钱包打开开关后 ⇒ fullyBacked", async () => {
    const context = device();
    const vaultId = await seedWithThreeAccounts(context);
    await context.commands.recordManualBackupVerified(vaultId);

    await context.commands.enableCloudBackup(context.password(), accounts());

    expect(context.repository.snapshot()[0]?.backup).toBe("fullyBacked");
  });
});

describe("backUpWalletToCloud —— 开关开着时补一个钱包", () => {
  it("开关没开 ⇒ cloudBackupOff，金库零调用", async () => {
    const context = device();
    const vaultId = await seedWithThreeAccounts(context);

    expect(await context.commands.backUpWalletToCloud(vaultId, () => undefined)).toEqual({
      ok: false,
      reason: "cloudBackupOff",
    });
    expect(context.vault.callsOf("backUpWalletToCloud")).toHaveLength(0);
  });

  it("开着：不要密码，用本机备份密钥封装上传，记云备份腿", async () => {
    const context = device(createFakeCloud(), { mnemonics: [HARDHAT_MNEMONIC, ANOTHER_MNEMONIC] });
    await seedWithThreeAccounts(context);
    await context.commands.enableCloudBackup(context.password(), accounts());
    await context.commands.create();

    const result = await context.commands.backUpWalletToCloud(ANOTHER_ACCOUNT_0, () => undefined);

    expect(result).toMatchObject({ ok: true, wallet: { backup: "cloudBacked" } });
    expect(cloudEntries(context.cloud)).toContain(`seed:${ANOTHER_ACCOUNT_0}`);
    expect(cloudEntries(context.cloud)).toContain(`walletMetadata:${ANOTHER_ACCOUNT_0}`);
  });

  it("开关记着开、本机备份密钥却不在 ⇒ cloudBackupOff（引导重新打开）", async () => {
    const context = device();
    const vaultId = await seedWithThreeAccounts(context);
    await context.repository.saveCloudBackupSettings({ enabled: true, passwordVerifiedAt: 1 });

    expect(await context.commands.backUpWalletToCloud(vaultId, () => undefined)).toEqual({
      ok: false,
      reason: "cloudBackupOff",
    });
  });
});

describe("disableCloudBackup —— 关闭开关", () => {
  it("删除全部云文件（含密钥文件）与本机备份密钥；云腿回退（只云 ⇒ 未备份，另有手抄 ⇒ 手抄态），开关置关", async () => {
    const context = device();
    const vaultId = await seedWithThreeAccounts(context);
    await importKey(context);
    await context.commands.recordManualBackupVerified(vaultId);
    await context.commands.enableCloudBackup(context.password(), accounts());

    const result = await context.commands.disableCloudBackup();

    expect(result.ok && result.wallets.map((wallet) => [wallet.vaultId, wallet.backup])).toEqual([
      [vaultId, "manualVerified"],
      [ANVIL_ADDRESS_9, "unbacked"],
    ]);
    expect(context.cloud.files()).toEqual([]);
    expect(context.cloud.keyFile()).toBeUndefined();
    expect(context.vault.backupKeysId()).toBeUndefined();
    expect(context.repository.snapshot().map((wallet) => wallet.backup)).toEqual([
      "manualVerified",
      "unbacked",
    ]);
    expect(await context.commands.cloudBackupSettings()).toEqual({
      enabled: false,
      passwordVerifiedAt: undefined,
    });
  });

  it("关闭后补备份被当作开关没开；重新打开 = 另起一套（setup）", async () => {
    const context = device();
    const vaultId = await seedWithThreeAccounts(context);
    await context.commands.enableCloudBackup(context.password(), accounts());
    await context.commands.disableCloudBackup();

    expect(await context.commands.backUpWalletToCloud(vaultId, () => undefined)).toEqual({
      ok: false,
      reason: "cloudBackupOff",
    });
    expect(await context.commands.cloudBackupPlan()).toMatchObject({ ok: true, mode: "setup" });
  });

  it("删云文件中途失败（离线）⇒ cloudUnreachable：开关仍开、本机备份密钥仍在、备份状态不动，可重试", async () => {
    const context = device();
    await seedWithThreeAccounts(context);
    await context.commands.enableCloudBackup(context.password(), accounts());
    context.cloud.failNextDelete();

    expect(await context.commands.disableCloudBackup()).toEqual({
      ok: false,
      reason: "cloudUnreachable",
    });
    expect((await context.commands.cloudBackupSettings()).enabled).toBe(true);
    expect(context.vault.backupKeysId()).toBeDefined();
    expect(context.cloud.keyFile()).toBeDefined();
    expect(context.repository.snapshot()[0]?.backup).toBe("cloudBacked");

    expect(await context.commands.disableCloudBackup()).toMatchObject({ ok: true });
    expect(context.cloud.files()).toEqual([]);
  });

  it("云端不可用 ⇒ cloudUnavailable 带原因，什么都不动", async () => {
    const context = device();
    await seedWithThreeAccounts(context);
    await context.commands.enableCloudBackup(context.password(), accounts());
    context.cloud.setAvailability({ available: false, reason: "noAccount" });

    expect(await context.commands.disableCloudBackup()).toEqual({
      ok: false,
      reason: "cloudUnavailable",
      unavailable: "noAccount",
    });
    expect((await context.commands.cloudBackupSettings()).enabled).toBe(true);
  });
});

describe("deleteWallet —— 开关开着时连带删云文件（ADR-0183 决策 8）", () => {
  /** 开着开关的设备：seed（三个账户）+ 导入私钥，seed 刚过手抄抽查（删除前置检查）。 */
  async function backedUpDevice() {
    const context = device();
    const vaultId = await seedWithThreeAccounts(context);
    await importKey(context);
    await context.commands.enableCloudBackup(context.password(), accounts());
    await context.commands.recordManualBackupVerified(vaultId);
    return { context, vaultId };
  }

  it("删除助记词 ⇒ 云端没有它的秘密 / 元数据文件；其余条目与密钥文件原样在", async () => {
    const { context, vaultId } = await backedUpDevice();

    expect(await context.commands.deleteWallet(vaultId)).toMatchObject({
      ok: true,
      cloudBackup: "deleted",
    });
    expect(cloudEntries(context.cloud)).toEqual(
      [`importedKey:${ANVIL_ADDRESS_9}`, `walletMetadata:${ANVIL_ADDRESS_9}`].sort(),
    );
    expect(context.cloud.keyFile()).toBeDefined();
  });

  it("恢复时不会把删掉的助记词带回来", async () => {
    const { context, vaultId } = await backedUpDevice();
    await context.commands.deleteWallet(vaultId);

    const other = device(context.cloud);
    const restored = await other.commands.restoreCloudBackups(other.password());

    expect(restored.ok && restored.wallets.map((wallet) => wallet.wallet.vaultId)).toEqual([
      ANVIL_ADDRESS_9,
    ]);
  });

  it("开关关着也删（不拉起授权面）：重置后重新导入再删，重置前那套备份里它的文件不再被恢复带回来", async () => {
    const { context, vaultId } = await backedUpDevice();
    await context.commands.deleteAllWallets();
    await context.commands.importMnemonic(
      context.vault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
    );
    await context.commands.recordManualBackupVerified(vaultId);

    expect(await context.commands.deleteWallet(vaultId)).toMatchObject({
      ok: true,
      cloudBackup: "deleted",
    });
    expect(context.vault.callsOf("deleteCloudBackup").at(-1)).toMatchObject({
      interactive: false,
    });
    expect(cloudEntries(context.cloud)).not.toContain(`seed:${vaultId}`);
    expect(cloudEntries(context.cloud)).not.toContain(`walletMetadata:${vaultId}`);
  });

  it("本机已删、云端没删成（离线）⇒ 删除照常成功、记 pending；下次核对补删，删干净后不再重试", async () => {
    const { context, vaultId } = await backedUpDevice();
    context.cloud.failNextDelete();

    expect(await context.commands.deleteWallet(vaultId)).toMatchObject({
      ok: true,
      cloudBackup: "pending",
    });
    expect(context.vault.hasSeed(vaultId)).toBe(false);
    expect(await context.repository.pendingCloudDeletions()).toEqual([vaultId]);
    expect(cloudEntries(context.cloud)).toContain(`seed:${vaultId}`);

    expect(await context.commands.reconcileCloudBackups()).toEqual({ ok: true, lost: [] });
    expect(cloudEntries(context.cloud)).not.toContain(`seed:${vaultId}`);
    expect(cloudEntries(context.cloud)).not.toContain(`walletMetadata:${vaultId}`);
    expect(await context.repository.pendingCloudDeletions()).toEqual([]);
  });

  it("待删的钱包又回到本机（重新导入并补进备份）⇒ 出队，不删它的新云文件；补删走后台、不拉起授权面", async () => {
    const { context, vaultId } = await backedUpDevice();
    context.cloud.failNextDelete();
    await context.commands.deleteWallet(vaultId);
    await context.commands.importMnemonic(
      context.vault.stageSecretInput("mnemonic", HARDHAT_MNEMONIC),
    );
    await context.commands.backUpWalletToCloud(vaultId, () => undefined);

    expect(await context.commands.reconcileCloudBackups()).toEqual({ ok: true, lost: [] });
    expect(cloudEntries(context.cloud)).toContain(`seed:${vaultId}`);
    expect(await context.repository.pendingCloudDeletions()).toEqual([]);
    expect(
      context.vault.callsOf("deleteCloudBackup").filter((call) => call.interactive),
    ).toHaveLength(1);
  });

  it("核对读清单失败 ⇒ 待删的留着，不丢", async () => {
    const { context, vaultId } = await backedUpDevice();
    context.cloud.failNextDelete();
    await context.commands.deleteWallet(vaultId);
    context.cloud.failNextList();

    expect(await context.commands.reconcileCloudBackups()).toMatchObject({ ok: false });
    expect(await context.repository.pendingCloudDeletions()).toEqual([vaultId]);
  });

  it("恢复前先补删待删的：删掉的助记词不会被恢复带回来", async () => {
    const { context, vaultId } = await backedUpDevice();
    context.cloud.failNextDelete();
    await context.commands.deleteWallet(vaultId);
    await context.commands.deleteAllWallets();

    const restored = await context.commands.restoreCloudBackups(context.password());

    expect(restored.ok && restored.wallets.map((wallet) => wallet.wallet.vaultId)).toEqual([
      ANVIL_ADDRESS_9,
    ]);
    expect(await context.repository.pendingCloudDeletions()).toEqual([]);
  });

  it("重置钱包保留全部云文件", async () => {
    const { context, vaultId } = await backedUpDevice();
    const before = cloudEntries(context.cloud);

    await context.commands.deleteAllWallets();

    expect(cloudEntries(context.cloud)).toEqual(before);
    expect(before).toContain(`seed:${vaultId}`);
    expect(context.cloud.keyFile()).toBeDefined();
  });
});

describe("countCloudOnlyWallets —— 云端有、本机没有的已备份钱包数", () => {
  it("本机都在 ⇒ 0；本机缺一个钱包 ⇒ 1；没有备份 ⇒ 0；不弹授权面", async () => {
    const context = device();
    expect(await context.commands.countCloudOnlyWallets()).toEqual({ ok: true, count: 0 });

    const vaultId = await seedWithThreeAccounts(context);
    await importKey(context);
    await context.commands.enableCloudBackup(context.password(), accounts());
    expect(await context.commands.countCloudOnlyWallets()).toEqual({ ok: true, count: 0 });

    await context.repository.remove(vaultId);
    expect(await context.commands.countCloudOnlyWallets()).toEqual({ ok: true, count: 1 });
    expect(
      context.vault.callsOf("listCloudBackups").filter((call) => call.interactive),
    ).toHaveLength(0);
  });
});

describe("reconcileCloudBackups —— 云腿判据 = 秘密条目在", () => {
  async function backedUp() {
    const context = device();
    const vaultId = await seedWithThreeAccounts(context);
    await importKey(context);
    await context.commands.enableCloudBackup(context.password(), accounts());
    return { context, vaultId };
  }

  it("秘密条目被删 ⇒ 回退并报出；其余钱包不动", async () => {
    const { context, vaultId } = await backedUp();
    context.cloud.delete(vaultId);

    const result = await context.commands.reconcileCloudBackups();

    expect(result.ok && result.lost.map((wallet) => wallet.vaultId)).toEqual([vaultId]);
    expect(context.repository.snapshot().map((wallet) => wallet.backup)).toEqual([
      "unbacked",
      "cloudBacked",
    ]);
  });

  it("只删元数据条目不算丢（秘密还在，恢复只少名字）", async () => {
    const { context, vaultId } = await backedUp();
    context.cloud.store.delete(`wallet:${vaultId}`);

    expect(await context.commands.reconcileCloudBackups()).toEqual({ ok: true, lost: [] });
  });

  it("密钥文件被删 ⇒ 整套备份打不开，全部回退", async () => {
    const { context } = await backedUp();
    context.cloud.deleteKeyFile();

    const result = await context.commands.reconcileCloudBackups();

    expect(result.ok && result.lost).toHaveLength(2);
  });

  it("清单读失败（离线）/ 云端不可用 ⇒ 不回退：读不到不等于没有；后台核对不拉起授权面", async () => {
    const { context } = await backedUp();
    context.cloud.failNextList();
    expect(await context.commands.reconcileCloudBackups()).toEqual({
      ok: false,
      reason: "cloudUnreachable",
    });
    context.cloud.setAvailability({ available: false, reason: "authRequired" });
    expect(await context.commands.reconcileCloudBackups()).toMatchObject({
      ok: false,
      reason: "cloudUnavailable",
    });
    expect(context.repository.snapshot().every((wallet) => wallet.backup === "cloudBacked")).toBe(
      true,
    );
    expect(
      context.vault.callsOf("listCloudBackups").every((call) => call.interactive === false),
    ).toBe(true);
  });
});

describe("restoreCloudBackups —— 一次密码恢复全部", () => {
  /** 一台开着开关的旧设备：seed（三个账户，index 2 隐藏、改过名）+ 导入私钥。 */
  async function oldDevice() {
    const context = device();
    const vaultId = await seedWithThreeAccounts(context);
    await context.commands.renameWallet(vaultId, "Savings");
    await importKey(context);
    await context.commands.enableCloudBackup(
      context.password(),
      accounts({ ...ACCOUNT_STATES, [ANVIL_ADDRESS_9]: { name: "Hot key", hidden: false } }),
    );
    return { context, vaultId };
  }

  it("换机：账户名、助记词名、隐藏状态原样回来；每个钱包记云备份腿，开关置开、钉上同一套密钥", async () => {
    const { context: old } = await oldDevice();
    const fresh = device(old.cloud, { mnemonics: [] });

    const result = await fresh.commands.restoreCloudBackups(fresh.password());

    expect(result).toEqual({
      ok: true,
      rejectedEntries: 0,
      wallets: [
        {
          outcome: "restored",
          wallet: expect.objectContaining({ kind: "seed", name: "Savings", backup: "cloudBacked" }),
          accounts: [
            { index: 0, address: HARDHAT_ACCOUNT_0, name: "Main", hidden: false },
            { index: 1, address: HARDHAT_ACCOUNT_1, name: undefined, hidden: false },
            { index: 2, address: HARDHAT_ACCOUNT_2, name: "Cold", hidden: true },
          ],
        },
        {
          outcome: "restored",
          wallet: expect.objectContaining({ kind: "importedKey", backup: "cloudBacked" }),
          accounts: [{ index: 0, address: ANVIL_ADDRESS_9, name: "Hot key", hidden: false }],
        },
      ],
    });
    expect(fresh.vault.keyTier(HARDHAT_ACCOUNT_2)).toBe("confirmed");
    expect(fresh.vault.keyTier(ANVIL_ADDRESS_9)).toBe("confirmed");
    expect(await fresh.commands.cloudBackupSettings()).toEqual({
      enabled: true,
      passwordVerifiedAt: expect.any(Number),
    });
    expect(fresh.vault.backupKeysId()).toBe(old.vault.backupKeysId());
    expect(fresh.vault.callsOf("restoreCloudBackups")).toHaveLength(1);
    expect(fresh.vault.callsOf("discardSecretInput")).toHaveLength(1);
  });

  it("恢复后开关开着：新建的钱包可直接补进同一套备份，不用再输密码", async () => {
    const { context: old } = await oldDevice();
    const fresh = device(old.cloud, { mnemonics: [ANOTHER_MNEMONIC] });
    await fresh.commands.restoreCloudBackups(fresh.password());
    await fresh.commands.create();

    expect(
      await fresh.commands.backUpWalletToCloud(ANOTHER_ACCOUNT_0, () => undefined),
    ).toMatchObject({ ok: true });
  });

  it("他机默认助记词名把本机计数器抬过去：之后新建不撞名", async () => {
    const old = device();
    await seedWithThreeAccounts(old);
    await old.commands.enableCloudBackup(old.password(), accounts());
    const fresh = device(old.cloud, { mnemonics: [ANOTHER_MNEMONIC] });

    await fresh.commands.restoreCloudBackups(fresh.password());
    const created = await fresh.commands.create();

    expect(created.ok && created.wallet.name).toBe("Recovery phrase 2");
  });

  it("伪造条目（只用公钥封、没有合法签名）被拒：不进金库、不进结果，只计数；其余照常恢复", async () => {
    const { context: old } = await oldDevice();
    const forged = old.cloud.forgeSeedEntry(ATTACKER_MNEMONIC);
    const fresh = device(old.cloud, { mnemonics: [] });

    const result = await fresh.commands.restoreCloudBackups(fresh.password());

    expect(result.ok && result.rejectedEntries).toBe(1);
    expect(result.ok && result.wallets.map((wallet) => wallet.wallet.vaultId)).toEqual([
      HARDHAT_ACCOUNT_0,
      ANVIL_ADDRESS_9,
    ]);
    expect(fresh.vault.hasSeed(forged)).toBe(false);
    expect(fresh.repository.snapshot().some((wallet) => wallet.vaultId === forged)).toBe(false);
  });

  it("本机已有其中一个钱包 ⇒ existing：金库不覆盖，元数据补挂恢复出的派生账户", async () => {
    const { context: old } = await oldDevice();
    const here = device(old.cloud);
    await here.commands.create();

    const result = await here.commands.restoreCloudBackups(here.password());

    expect(result.ok && result.wallets.map((wallet) => wallet.outcome)).toEqual([
      "existing",
      "restored",
    ]);
    expect(here.repository.snapshot()[0]).toMatchObject({
      name: "Recovery phrase 1",
      accounts: [{ index: 0 }, { index: 1 }, { index: 2 }],
      backup: "cloudBacked",
    });
  });

  it("错误密码 ⇒ decryptionFailed（与篡改不区分），金库与仓储什么都没多、开关不开", async () => {
    const { context: old } = await oldDevice();
    const fresh = device(old.cloud, { mnemonics: [] });

    const result = await fresh.commands.restoreCloudBackups(fresh.password("wrong-password-123"));

    expect(result).toEqual({ ok: false, reason: "decryptionFailed" });
    expect(fresh.repository.snapshot()).toEqual([]);
    expect(fresh.vault.keyTier(HARDHAT_ACCOUNT_0)).toBeUndefined();
    expect((await fresh.commands.cloudBackupSettings()).enabled).toBe(false);
  });

  it("云端没有密钥文件 ⇒ backupNotFound", async () => {
    const fresh = device();
    expect(await fresh.commands.restoreCloudBackups(fresh.password())).toEqual({
      ok: false,
      reason: "backupNotFound",
    });
  });

  it("设备没设锁屏 ⇒ 设备安全门拒绝，金库零调用，句柄照样释放", async () => {
    const { context: old } = await oldDevice();
    const fresh = device(old.cloud, { mnemonics: [] });
    fresh.vault.deviceSecurity.setPasscodeSet(false);

    expect(await fresh.commands.restoreCloudBackups(fresh.password())).toEqual({
      ok: false,
      reason: "deviceNotSecure",
    });
    expect(fresh.vault.callsOf("restoreCloudBackups")).toHaveLength(0);
    expect(fresh.vault.callsOf("discardSecretInput")).toHaveLength(1);
  });

  it("重置钱包保留云端：重置后同一台设备凭密码全部恢复", async () => {
    const { context } = await oldDevice();
    await context.commands.deleteAllWallets();
    expect(context.cloud.keyFile()).toBeDefined();

    const result = await context.commands.restoreCloudBackups(context.password());

    expect(result.ok && result.wallets).toHaveLength(2);
    expect((await context.commands.cloudBackupSettings()).enabled).toBe(true);
  });
});
