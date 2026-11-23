// 备份密码三条命令整机测试（ADR-0183 决策 5）：验证 / 修改 / 忘记密码重置。真 domain 规则 + `/testing` 门的 fake 金库 /
// fake 云端 / 内存仓储；「换机」= 同一个 fake cloud 交给一只全新的金库与空仓储。只断言对外可观察行为。
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { backupPasswordCheckDue } from "../domain/backupPassword";
import { hasCloudBackup } from "../domain/localWallet";
import {
  createFakeCloud,
  createFakeKeyVault,
  createMemoryLocalWalletRepository,
  type FakeCloud,
} from "../testing";
import { KeyVaultError } from "./keyVaultError";
import {
  cloudOnlyBackupCount,
  createLocalWalletCommands,
  type BackupAccountsSnapshot,
} from "./localWalletCommands";

// 公开测试向量（BIP-39 / Hardhat），不是任何真实资产的密钥。
const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";
const HARDHAT_ACCOUNT_0 = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address;
const ANOTHER_MNEMONIC =
  "legal winner thank year wave sausage worth useful legal winner thank yellow";
const ANOTHER_ACCOUNT_0 = "0x58a57ed9d8d624cbd12e2c467d34787555bb1b25" as Address;
const PASSWORD = "violet-harbor-71-quietly";
const NEW_PASSWORD = "copper-lantern-58-softly";
const DAY = 24 * 60 * 60 * 1000;

/** 一台设备：金库 + 仓储 + 命令，共享传入的云端。时钟可拨。 */
function device(cloud: FakeCloud = createFakeCloud(), mnemonics = [HARDHAT_MNEMONIC]) {
  const clock = { now: 1_000 };
  const vault = createFakeKeyVault({ mnemonics, cloud });
  const repository = createMemoryLocalWalletRepository();
  const commands = createLocalWalletCommands({
    keyVault: vault,
    repository,
    deviceSecurity: vault.deviceSecurity,
    now: () => clock.now,
  });
  const password = (text = PASSWORD) => vault.stageSecretInput("backupPassword", text);
  return { cloud, vault, repository, commands, password, clock };
}

function accounts(): BackupAccountsSnapshot {
  return { accountOf: () => undefined };
}

/** 新建一个钱包并打开开关（设定密码）。 */
async function backedUpDevice(
  cloud: FakeCloud = createFakeCloud(),
  mnemonics = [HARDHAT_MNEMONIC],
) {
  const context = device(cloud, mnemonics);
  const created = await context.commands.create();
  if (!created.ok) throw new Error(created.reason);
  const enabled = await context.commands.enableCloudBackup(context.password(), accounts());
  if (!enabled.ok) throw new Error(enabled.reason);
  return context;
}

function cloudEntries(cloud: FakeCloud): string[] {
  return cloud
    .files()
    .map((file) => `${file.entry.kind}:${file.entry.vaultId}`)
    .sort();
}

async function restoreOnNewDevice(cloud: FakeCloud, text: string) {
  const fresh = device(cloud, []);
  return fresh.commands.restoreCloudBackups(fresh.password(text));
}

describe("verifyBackupPassword —— 验证密码", () => {
  it("密码对 ⇒ ok、刷新上次验证时间；不读秘密、不弹认证、不写云端；句柄释放", async () => {
    const context = await backedUpDevice();
    const before = cloudEntries(context.cloud);
    const prompts = context.vault.userPresencePrompts();
    context.clock.now += 100 * DAY;
    const handle = context.password();

    expect(await context.commands.verifyBackupPassword(handle)).toEqual({ ok: true });

    expect((await context.commands.cloudBackupSettings()).passwordVerifiedAt).toBe(
      context.clock.now,
    );
    expect(context.vault.userPresencePrompts()).toBe(prompts);
    expect(cloudEntries(context.cloud)).toEqual(before);
    expect(context.vault.callsOf("discardSecretInput").map((call) => call.handle)).toContain(
      handle,
    );
  });

  it("错误密码与被换掉的密钥文件（别人的一套，哪怕密码相同）给同一个错 wrongPassword；验证时间不动", async () => {
    const context = await backedUpDevice();
    const verifiedAt = (await context.commands.cloudBackupSettings()).passwordVerifiedAt;
    context.clock.now += DAY;

    const wrong = await context.commands.verifyBackupPassword(
      context.password("not-the-password-1"),
    );
    context.cloud.setKeyFile({ keysId: "attacker-keys", password: PASSWORD });
    const swapped = await context.commands.verifyBackupPassword(context.password());

    expect(wrong).toEqual({ ok: false, reason: "wrongPassword" });
    expect(swapped).toEqual(wrong);
    expect((await context.commands.cloudBackupSettings()).passwordVerifiedAt).toBe(verifiedAt);
  });

  it("开关关着 ⇒ cloudBackupOff，金库不碰密码；句柄照样释放", async () => {
    const context = device();
    const handle = context.password();

    expect(await context.commands.verifyBackupPassword(handle)).toEqual({
      ok: false,
      reason: "cloudBackupOff",
    });
    expect(context.vault.callsOf("verifyBackupPassword")).toHaveLength(0);
    expect(context.vault.callsOf("discardSecretInput").map((call) => call.handle)).toContain(
      handle,
    );
  });

  it("密钥文件被删 ⇒ backupNotFound；读不到云端 ⇒ cloudUnavailable 带原因", async () => {
    const context = await backedUpDevice();
    context.cloud.deleteKeyFile();
    expect(await context.commands.verifyBackupPassword(context.password())).toEqual({
      ok: false,
      reason: "backupNotFound",
    });

    context.cloud.setAvailability({ available: false, reason: "noAccount" });
    expect(await context.commands.verifyBackupPassword(context.password())).toEqual({
      ok: false,
      reason: "cloudUnavailable",
      unavailable: "noAccount",
    });
  });
});

describe("changeBackupPassword —— 修改密码只重封密钥文件", () => {
  it("改后旧密码失效、新密码可验证可恢复；条目一个不动；刷新验证时间、不弹认证", async () => {
    const context = await backedUpDevice();
    const files = context.cloud.files();
    const prompts = context.vault.userPresencePrompts();
    context.clock.now += 120 * DAY;

    const changed = await context.commands.changeBackupPassword(
      context.password(),
      context.password(NEW_PASSWORD),
    );

    expect(changed).toEqual({ ok: true });
    expect(context.cloud.files()).toEqual(files);
    expect(context.vault.userPresencePrompts()).toBe(prompts);
    const settings = await context.commands.cloudBackupSettings();
    expect(settings.passwordVerifiedAt).toBe(context.clock.now);
    expect(backupPasswordCheckDue(settings, context.clock.now)).toBe(false);
    expect(await context.commands.verifyBackupPassword(context.password())).toEqual({
      ok: false,
      reason: "wrongPassword",
    });
    expect(await context.commands.verifyBackupPassword(context.password(NEW_PASSWORD))).toEqual({
      ok: true,
    });
    expect(await restoreOnNewDevice(context.cloud, PASSWORD)).toEqual({
      ok: false,
      reason: "decryptionFailed",
    });
    const restored = await restoreOnNewDevice(context.cloud, NEW_PASSWORD);
    expect(restored.ok && restored.wallets.map(({ wallet }) => wallet.vaultId)).toEqual([
      HARDHAT_ACCOUNT_0,
    ]);
  });

  it("另一台设备的钉住公钥不变：改密码后它静默加进去的新钱包，新密码照样恢复得出", async () => {
    const first = await backedUpDevice();
    const second = device(first.cloud, [ANOTHER_MNEMONIC]);
    await second.commands.enableCloudBackup(second.password(), accounts());

    await first.commands.changeBackupPassword(first.password(), first.password(NEW_PASSWORD));
    await second.commands.create();
    await second.commands.syncCloudBackup(accounts());

    const restored = await restoreOnNewDevice(first.cloud, NEW_PASSWORD);
    expect(restored.ok && restored.rejectedEntries).toBe(0);
    expect(restored.ok && restored.wallets.map(({ wallet }) => wallet.vaultId).sort()).toEqual(
      [ANOTHER_ACCOUNT_0, HARDHAT_ACCOUNT_0].sort(),
    );
  });

  it("当前密码不对（或密钥文件被换）⇒ wrongPassword，密钥文件不动；两个句柄都释放", async () => {
    const context = await backedUpDevice();
    const keyFile = context.cloud.keyFile();
    const current = context.password("not-the-password-1");
    const next = context.password(NEW_PASSWORD);

    expect(await context.commands.changeBackupPassword(current, next)).toEqual({
      ok: false,
      reason: "wrongPassword",
    });
    expect(context.cloud.keyFile()).toEqual(keyFile);
    const discarded = context.vault.callsOf("discardSecretInput").map((call) => call.handle);
    expect(discarded).toEqual(expect.arrayContaining([current, next]));
  });

  it("新密码太弱 ⇒ weakPassword，密钥文件不动", async () => {
    const context = await backedUpDevice();
    const keyFile = context.cloud.keyFile();

    expect(
      await context.commands.changeBackupPassword(
        context.password(),
        context.password("aaaaaaaaaaaaaaaa"),
      ),
    ).toEqual({ ok: false, reason: "weakPassword" });
    expect(context.cloud.keyFile()).toEqual(keyFile);
  });

  it("写密钥文件失败（离线）⇒ cloudUnreachable，旧密码仍有效；开关关着 ⇒ cloudBackupOff", async () => {
    const context = await backedUpDevice();
    context.cloud.failNextWrite();

    expect(
      await context.commands.changeBackupPassword(
        context.password(),
        context.password(NEW_PASSWORD),
      ),
    ).toEqual({ ok: false, reason: "cloudUnreachable" });
    expect(await context.commands.verifyBackupPassword(context.password())).toEqual({ ok: true });

    const off = device();
    expect(
      await off.commands.changeBackupPassword(off.password(), off.password(NEW_PASSWORD)),
    ).toEqual({
      ok: false,
      reason: "cloudBackupOff",
    });
  });
});

describe("resetBackupPassword —— 忘记密码重置", () => {
  it("新密钥对 + 一次 user presence 重封本机全部条目；新密码可恢复，旧密码失效；解不开的旧条目（仅云端有）被删", async () => {
    // 两台设备共用一套备份；第二台的钱包只在云端（对第一台而言）
    const first = await backedUpDevice();
    const second = device(first.cloud, [ANOTHER_MNEMONIC]);
    await second.commands.create();
    await second.commands.enableCloudBackup(second.password(), accounts());
    expect(cloudEntries(first.cloud)).toContain(`seed:${ANOTHER_ACCOUNT_0}`);
    const prompts = first.vault.userPresencePrompts();
    first.clock.now += 200 * DAY;

    const reset = await first.commands.resetBackupPassword(
      first.password(NEW_PASSWORD),
      accounts(),
    );

    expect(reset.ok).toBe(true);
    expect(reset.ok && reset.wallets.map((wallet) => wallet.vaultId)).toEqual([HARDHAT_ACCOUNT_0]);
    // 仅云端有、新密码解不开的：第二台的秘密与元数据
    expect(reset.ok && reset.removedEntries).toBe(2);
    expect(first.vault.userPresencePrompts()).toBe(prompts + 1);
    expect(cloudEntries(first.cloud)).toEqual(
      [`seed:${HARDHAT_ACCOUNT_0}`, `walletMetadata:${HARDHAT_ACCOUNT_0}`].sort(),
    );
    expect(await restoreOnNewDevice(first.cloud, PASSWORD)).toEqual({
      ok: false,
      reason: "decryptionFailed",
    });
    const restored = await restoreOnNewDevice(first.cloud, NEW_PASSWORD);
    expect(restored.ok && restored.rejectedEntries).toBe(0);
    expect(restored.ok && restored.wallets.map(({ wallet }) => wallet.vaultId)).toEqual([
      HARDHAT_ACCOUNT_0,
    ]);
    const settings = await first.commands.cloudBackupSettings();
    expect(settings).toEqual({ enabled: true, passwordVerifiedAt: first.clock.now });
  });

  it("重置后本机新加的钱包静默封给新密钥：新密码恢复得出", async () => {
    const context = await backedUpDevice(createFakeCloud(), [HARDHAT_MNEMONIC, ANOTHER_MNEMONIC]);
    await context.commands.resetBackupPassword(context.password(NEW_PASSWORD), accounts());

    await context.commands.create();
    const synced = await context.commands.syncCloudBackup(accounts());

    expect(synced.ok && synced.backedUp.map((wallet) => wallet.vaultId)).toEqual([
      ANOTHER_ACCOUNT_0,
    ]);
    const restored = await restoreOnNewDevice(context.cloud, NEW_PASSWORD);
    expect(restored.ok && restored.wallets).toHaveLength(2);
  });

  it("开关关着（加入既有备份时忘了密码）也能重置：开关置开、全部记云腿，旧那套里解不开的全清掉", async () => {
    const old = await backedUpDevice(createFakeCloud(), [ANOTHER_MNEMONIC]);
    const context = device(old.cloud);
    await context.commands.create();

    const reset = await context.commands.resetBackupPassword(
      context.password(NEW_PASSWORD),
      accounts(),
    );

    expect(reset.ok && reset.removedEntries).toBe(2);
    expect((await context.commands.cloudBackupSettings()).enabled).toBe(true);
    expect((await context.commands.wallets()).every(hasCloudBackup)).toBe(true);
    expect(cloudEntries(context.cloud)).toEqual(
      [`seed:${HARDHAT_ACCOUNT_0}`, `walletMetadata:${HARDHAT_ACCOUNT_0}`].sort(),
    );
  });

  it("用户取消认证 ⇒ 金库错误原样抛出：云端一个文件都没少、密钥文件与本机密钥不动、旧密码仍有效", async () => {
    const context = await backedUpDevice();
    const files = context.cloud.files();
    const keyFile = context.cloud.keyFile();
    const pinned = context.vault.backupKeysId();
    context.vault.failNext("resetBackupPassword", "ERR_VAULT_USER_CANCELED");

    await expect(
      context.commands.resetBackupPassword(context.password(NEW_PASSWORD), accounts()),
    ).rejects.toBeInstanceOf(KeyVaultError);

    expect(context.cloud.files()).toEqual(files);
    expect(context.cloud.keyFile()).toEqual(keyFile);
    expect(context.vault.backupKeysId()).toBe(pinned);
    expect(await context.commands.verifyBackupPassword(context.password())).toEqual({ ok: true });
  });

  it("上传途中失败（离线）⇒ cloudUnreachable：云端没被先清空、旧密钥文件仍在、本机仍钉旧密钥", async () => {
    const context = await backedUpDevice();
    const entries = cloudEntries(context.cloud);
    const keyFile = context.cloud.keyFile();
    const pinned = context.vault.backupKeysId();
    context.cloud.failNextWrite();

    expect(
      await context.commands.resetBackupPassword(context.password(NEW_PASSWORD), accounts()),
    ).toEqual({ ok: false, reason: "cloudUnreachable" });

    expect(cloudEntries(context.cloud)).toEqual(entries);
    expect(context.cloud.keyFile()).toEqual(keyFile);
    expect(context.vault.backupKeysId()).toBe(pinned);
  });

  it("覆盖到一半断网 ⇒ cloudUnreachable：已覆盖的条目两个密码都打不开，云腿一律回退（收款门不假绿）；重试重置即恢复", async () => {
    const context = await backedUpDevice();
    const keyFile = context.cloud.keyFile();
    context.cloud.failWriteAfter(1);

    expect(
      await context.commands.resetBackupPassword(context.password(NEW_PASSWORD), accounts()),
    ).toEqual({ ok: false, reason: "cloudUnreachable" });

    expect(context.cloud.keyFile()).toEqual(keyFile);
    expect((await context.commands.wallets()).some(hasCloudBackup)).toBe(false);

    const retried = await context.commands.resetBackupPassword(
      context.password(NEW_PASSWORD),
      accounts(),
    );
    expect(retried.ok).toBe(true);
    expect((await context.commands.wallets()).every(hasCloudBackup)).toBe(true);
    const restored = await restoreOnNewDevice(context.cloud, NEW_PASSWORD);
    expect(restored.ok && restored.wallets).toHaveLength(1);
  });

  it("新密码太弱 ⇒ weakPassword：不弹认证、什么都不写", async () => {
    const context = await backedUpDevice();
    const files = context.cloud.files();
    const prompts = context.vault.userPresencePrompts();

    expect(
      await context.commands.resetBackupPassword(context.password("aaaaaaaaaaaaaaaa"), accounts()),
    ).toEqual({ ok: false, reason: "weakPassword" });
    expect(context.vault.userPresencePrompts()).toBe(prompts);
    expect(context.cloud.files()).toEqual(files);
  });
});

describe("90 天提醒点的刷新时机", () => {
  it("设定 / 验证 / 修改 / 重置 / 恢复成功都刷新；失败的验证不刷新", async () => {
    const context = await backedUpDevice();
    const due = async () =>
      backupPasswordCheckDue(await context.commands.cloudBackupSettings(), context.clock.now);
    expect(await due()).toBe(false);

    context.clock.now += 90 * DAY;
    expect(await due()).toBe(true);
    await context.commands.verifyBackupPassword(context.password("not-the-password-1"));
    expect(await due()).toBe(true);
    await context.commands.verifyBackupPassword(context.password());
    expect(await due()).toBe(false);

    context.clock.now += 90 * DAY;
    await context.commands.changeBackupPassword(context.password(), context.password(NEW_PASSWORD));
    expect(await due()).toBe(false);

    context.clock.now += 90 * DAY;
    await context.commands.resetBackupPassword(context.password(PASSWORD), accounts());
    expect(await due()).toBe(false);

    const fresh = device(context.cloud, []);
    fresh.clock.now = context.clock.now + 400 * DAY;
    await fresh.commands.restoreCloudBackups(fresh.password(PASSWORD));
    expect(
      backupPasswordCheckDue(await fresh.commands.cloudBackupSettings(), fresh.clock.now),
    ).toBe(false);
  });
});

describe("cloudOnlyBackupCount —— 重置页预告会删掉几项", () => {
  it("云端有、本机没有的本地钱包（按秘密计，元数据不重复计）；大小写不敏感", () => {
    const listing = {
      provider: "icloud" as const,
      keyFile: true,
      entries: [
        { vaultId: HARDHAT_ACCOUNT_0, kind: "seed" as const, sealedAt: 1 },
        { vaultId: HARDHAT_ACCOUNT_0, kind: "walletMetadata" as const, sealedAt: 1 },
        { vaultId: ANOTHER_ACCOUNT_0, kind: "seed" as const, sealedAt: 1 },
        { vaultId: ANOTHER_ACCOUNT_0, kind: "walletMetadata" as const, sealedAt: 1 },
      ],
    };

    expect(cloudOnlyBackupCount(listing, [HARDHAT_ACCOUNT_0])).toBe(1);
    expect(
      cloudOnlyBackupCount(listing, [
        HARDHAT_ACCOUNT_0.toUpperCase().replace("0X", "0x") as Address,
      ]),
    ).toBe(1);
  });
});
