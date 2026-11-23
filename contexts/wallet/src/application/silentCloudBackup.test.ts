// 静默入备份整机测试（ADR-0183 决策 3 / 4，SIGLA-1551）：真 domain 规则 + `/testing` 门的 fake 金库 / fake 云端 / 内存仓储。
// 只断言对外可观察行为：命令结果、备份状态、云端条目集合与内容、待上传队列、弹过几次认证。
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import type { BackupAccountState } from "../domain/backupMetadata";
import { isBackedUp } from "../domain/localWallet";
import {
  createFakeCloud,
  createFakeKeyVault,
  createMemoryLocalWalletRepository,
  type FakeCloud,
} from "../testing";
import {
  CLOUD_SYNC_STALLED_AFTER_MS,
  createLocalWalletCommands,
  type BackupAccountsSnapshot,
} from "./localWalletCommands";
import { CLOUD_BACKUP_SYNC_IDLE } from "./ports";

// 公开测试向量（BIP-39 / Hardhat / Anvil），不是任何真实资产的密钥。
const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";
const HARDHAT_ACCOUNT_0 = "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266" as Address;
const HARDHAT_ACCOUNT_1 = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as Address;
const ANOTHER_MNEMONIC =
  "legal winner thank year wave sausage worth useful legal winner thank yellow";
const ANOTHER_ACCOUNT_0 = "0x58a57ed9d8d624cbd12e2c467d34787555bb1b25" as Address;
const ANVIL_KEY_9 = "0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6";
const ANVIL_ADDRESS_9 = "0xa0ee7a142d267c1f36714e4a8f75612f20a79720" as Address;
const PASSWORD = "violet-harbor-71-quietly";

function device(
  cloud: FakeCloud = createFakeCloud(),
  mnemonics: readonly string[] = [HARDHAT_MNEMONIC, ANOTHER_MNEMONIC],
) {
  let t = 1_000;
  const vault = createFakeKeyVault({ mnemonics, cloud });
  const repository = createMemoryLocalWalletRepository();
  const commands = createLocalWalletCommands({
    keyVault: vault,
    repository,
    deviceSecurity: vault.deviceSecurity,
    now: () => (t += 1),
  });
  const password = () => vault.stageSecretInput("backupPassword", PASSWORD);
  /** 把时钟往前拨（持续失败按时长判）。 */
  const advance = (ms: number) => {
    t += ms;
  };
  return { cloud, vault, repository, commands, password, advance };
}

function accounts(
  states: Readonly<Record<string, BackupAccountState>> = {},
): BackupAccountsSnapshot {
  return { accountOf: (address) => states[address] };
}

/** 开关已开（本机没有任何钱包时打开：setup 一套新备份密钥）。 */
async function withBackupOn(context: ReturnType<typeof device>) {
  const enabled = await context.commands.enableCloudBackup(context.password(), accounts());
  if (!enabled.ok) throw new Error(enabled.reason);
}

function cloudEntries(cloud: FakeCloud): string[] {
  return cloud
    .files()
    .map((file) => `${file.entry.kind}:${file.entry.vaultId}`)
    .sort();
}

function cloudPayload(cloud: FakeCloud, kind: string, vaultId: Address) {
  return cloud.files().find((file) => file.entry.kind === kind && file.entry.vaultId === vaultId)
    ?.payload;
}

describe("开关开着：新建 / 导入静默入备份", () => {
  it("新建 ⇒ 秘密当场封进队列（不进备份选择）；上传前仍未备份、收款仍锁；同步后秘密 + 元数据上云、记云备份腿", async () => {
    const context = device();
    await withBackupOn(context);
    const prompts = context.vault.userPresencePrompts();

    const created = await context.commands.create();

    expect(created).toMatchObject({ ok: true, backupQueued: true });
    expect(context.repository.snapshot()[0]?.backup).toBe("unbacked");
    expect(isBackedUp(context.repository.snapshot()[0]!)).toBe(false);
    expect(cloudEntries(context.cloud)).toEqual([]);

    const synced = await context.commands.syncCloudBackup(accounts());

    expect(synced).toMatchObject({ ok: true, pending: [], stalled: false });
    expect(synced.ok && synced.backedUp.map((wallet) => wallet.vaultId)).toEqual([
      HARDHAT_ACCOUNT_0,
    ]);
    expect(cloudEntries(context.cloud)).toEqual(
      [`seed:${HARDHAT_ACCOUNT_0}`, `walletMetadata:${HARDHAT_ACCOUNT_0}`].sort(),
    );
    expect(context.repository.snapshot()[0]?.backup).toBe("cloudBacked");
    expect(context.vault.userPresencePrompts()).toBe(prompts);
  });

  it("导入私钥 / 助记词同样静默入队；导入一个已在本机的 ⇒ 不入队", async () => {
    const context = device();
    await withBackupOn(context);

    const key = await context.commands.importPrivateKey(
      context.vault.stageSecretInput("privateKey", ANVIL_KEY_9),
    );
    const phrase = await context.commands.importMnemonic(
      context.vault.stageSecretInput("mnemonic", ANOTHER_MNEMONIC),
    );
    const again = await context.commands.importPrivateKey(
      context.vault.stageSecretInput("privateKey", ANVIL_KEY_9),
    );

    expect(key).toMatchObject({ ok: true, outcome: "imported", backupQueued: true });
    expect(phrase).toMatchObject({ ok: true, outcome: "imported", backupQueued: true });
    expect(again).toMatchObject({ ok: true, outcome: "existing", backupQueued: false });

    await context.commands.syncCloudBackup(accounts());

    expect(cloudEntries(context.cloud)).toEqual(
      [
        `importedKey:${ANVIL_ADDRESS_9}`,
        `walletMetadata:${ANVIL_ADDRESS_9}`,
        `seed:${ANOTHER_ACCOUNT_0}`,
        `walletMetadata:${ANOTHER_ACCOUNT_0}`,
      ].sort(),
    );
    // 导入助记词本就记手抄已验，再上云 ⇒ 两条腿齐
    expect(context.repository.snapshot().map((wallet) => wallet.backup)).toEqual([
      "cloudBacked",
      "fullyBacked",
    ]);
  });
});

describe("开关关着：照旧走备份选择", () => {
  it("新建不入队、钱包未备份；同步 ⇒ cloudBackupOff，金库不排队不上传", async () => {
    const context = device();

    const created = await context.commands.create();
    const synced = await context.commands.syncCloudBackup(accounts());

    expect(created).toMatchObject({ ok: true, backupQueued: false });
    expect(synced).toEqual({ ok: false, reason: "cloudBackupOff" });
    expect(context.vault.cloudBackupQueue()).toEqual([]);
    expect(context.vault.callsOf("queueCloudBackupEntries")).toHaveLength(0);
    expect(context.vault.callsOf("flushCloudBackupQueue")).toHaveLength(0);
  });

  it("开关记着开、本机备份密钥却不在（Keychain 被清）⇒ cloudBackupOff", async () => {
    const context = device();
    await context.commands.create();
    await context.repository.saveCloudBackupSettings({ enabled: true, passwordVerifiedAt: 1 });

    expect(await context.commands.syncCloudBackup(accounts())).toEqual({
      ok: false,
      reason: "cloudBackupOff",
    });
  });
});

describe("元数据同步：只重封变了的，全程零 user presence", () => {
  it("派生 / 改助记词名 / 改账户名 / 隐藏 ⇒ 元数据文件随之更新，秘密文件不动、不弹认证", async () => {
    const context = device();
    await context.commands.create();
    await withBackupOn(context);
    const secretBefore = cloudPayload(context.cloud, "seed", HARDHAT_ACCOUNT_0);

    await context.commands.deriveAccount(HARDHAT_ACCOUNT_0);
    await context.commands.renameWallet(HARDHAT_ACCOUNT_0, "Savings");
    const prompts = context.vault.userPresencePrompts();
    await context.commands.syncCloudBackup(
      accounts({
        [HARDHAT_ACCOUNT_0]: { name: "Main", hidden: false },
        [HARDHAT_ACCOUNT_1]: { name: "Cold", hidden: true },
      }),
    );

    expect(cloudPayload(context.cloud, "walletMetadata", HARDHAT_ACCOUNT_0)).toEqual({
      kind: "walletMetadata",
      record: {
        vaultId: HARDHAT_ACCOUNT_0,
        kind: "seed",
        walletName: "Savings",
        accounts: [
          { index: 0, name: "Main", hidden: false },
          { index: 1, name: "Cold", hidden: true },
        ],
      },
    });
    expect(cloudPayload(context.cloud, "seed", HARDHAT_ACCOUNT_0)).toBe(secretBefore);
    expect(context.vault.userPresencePrompts()).toBe(prompts);
  });

  it("什么都没变 ⇒ 不排队、不碰云端条目", async () => {
    const context = device();
    await context.commands.create();
    await withBackupOn(context);

    await context.commands.syncCloudBackup(accounts());
    await context.commands.syncCloudBackup(accounts());

    expect(context.vault.callsOf("queueCloudBackupEntries")).toHaveLength(0);
  });
});

describe("上传失败：本机排队，之后自动补传", () => {
  it("离线 ⇒ 留在队列、仍未备份；失败一分钟以上才报 stalled（新建当场连着两轮不算）；恢复后补传、记云备份腿、失败归零", async () => {
    const context = device();
    await withBackupOn(context);
    await context.commands.create();
    context.cloud.setAvailability({ available: false, reason: "noAccount" });

    const first = await context.commands.syncCloudBackup(accounts());
    expect(first).toMatchObject({ ok: true, backedUp: [], stalled: false });
    expect(first.ok && first.pending.map((entry) => entry.kind).sort()).toEqual([
      "seed",
      "walletMetadata",
    ]);
    expect(context.repository.snapshot()[0]?.backup).toBe("unbacked");

    const quickRetry = await context.commands.syncCloudBackup(accounts());
    expect(quickRetry).toMatchObject({ ok: true, stalled: false });

    context.advance(CLOUD_SYNC_STALLED_AFTER_MS);
    const later = await context.commands.syncCloudBackup(accounts());
    expect(later).toMatchObject({ ok: true, stalled: true });

    context.cloud.setAvailability({ available: true, provider: "icloud" });
    const recovered = await context.commands.syncCloudBackup(accounts());

    expect(recovered).toMatchObject({ ok: true, pending: [], stalled: false });
    expect(recovered.ok && recovered.backedUp.map((wallet) => wallet.vaultId)).toEqual([
      HARDHAT_ACCOUNT_0,
    ]);
    expect(context.repository.snapshot()[0]?.backup).toBe("cloudBacked");
    expect(context.vault.cloudBackupQueue()).toEqual([]);
    expect((await context.repository.cloudBackupSync()).failingSince).toBeUndefined();
  });

  it("上传中断 ⇒ 没传成的留着，下一次接着传（已上云的钱包不重复提示）", async () => {
    const context = device();
    await withBackupOn(context);
    await context.commands.create();
    context.cloud.failNextWrite();

    const interrupted = await context.commands.syncCloudBackup(accounts());
    const retried = await context.commands.syncCloudBackup(accounts());
    const idle = await context.commands.syncCloudBackup(accounts());

    expect(interrupted).toMatchObject({ ok: true, backedUp: [] });
    expect(retried.ok && retried.backedUp).toHaveLength(1);
    expect(idle).toMatchObject({ ok: true, backedUp: [], pending: [] });
    expect(cloudEntries(context.cloud)).toEqual(
      [`seed:${HARDHAT_ACCOUNT_0}`, `walletMetadata:${HARDHAT_ACCOUNT_0}`].sort(),
    );
  });

  it("排着队的钱包被删除 ⇒ 撤出队列，恢复网络后不会被传上去", async () => {
    const context = device();
    await context.commands.create();
    await withBackupOn(context);
    await context.commands.create();
    context.cloud.setAvailability({ available: false, reason: "noAccount" });
    await context.commands.syncCloudBackup(accounts());

    await context.commands.recordManualBackupVerified(ANOTHER_ACCOUNT_0);
    await context.commands.deleteWallet(ANOTHER_ACCOUNT_0);
    context.cloud.setAvailability({ available: true, provider: "icloud" });
    await context.commands.syncCloudBackup(accounts());

    expect(cloudEntries(context.cloud)).toEqual(
      [`seed:${HARDHAT_ACCOUNT_0}`, `walletMetadata:${HARDHAT_ACCOUNT_0}`].sort(),
    );
  });

  it("关闭开关 / 重置钱包 ⇒ 队列清空、失败计数归零", async () => {
    const context = device();
    await withBackupOn(context);
    await context.commands.create();
    context.cloud.failNextWrite();
    await context.commands.syncCloudBackup(accounts());

    await context.commands.disableCloudBackup();

    expect(context.vault.cloudBackupQueue()).toEqual([]);
    expect(await context.repository.cloudBackupSync()).toEqual(CLOUD_BACKUP_SYNC_IDLE);
  });
});

describe("多设备与恢复", () => {
  it("两台设备都开着、各自新增：按条目分文件互不覆盖，换第三台一次全部恢复", async () => {
    const first = device(createFakeCloud(), [HARDHAT_MNEMONIC]);
    await withBackupOn(first);
    const second = device(first.cloud, [ANOTHER_MNEMONIC]);
    await second.commands.enableCloudBackup(second.password(), accounts());

    await first.commands.create();
    await second.commands.create();
    await first.commands.syncCloudBackup(accounts());
    await second.commands.syncCloudBackup(accounts());

    expect(cloudEntries(first.cloud)).toEqual(
      [
        `seed:${HARDHAT_ACCOUNT_0}`,
        `walletMetadata:${HARDHAT_ACCOUNT_0}`,
        `seed:${ANOTHER_ACCOUNT_0}`,
        `walletMetadata:${ANOTHER_ACCOUNT_0}`,
      ].sort(),
    );
    const third = device(first.cloud, []);
    const restored = await third.commands.restoreCloudBackups(third.password());
    expect(restored.ok && restored.wallets.map((wallet) => wallet.wallet.vaultId).sort()).toEqual(
      [HARDHAT_ACCOUNT_0, ANOTHER_ACCOUNT_0].sort(),
    );
  });

  it("恢复之后只同步与恢复出的状态不同的：原样的不重传，恢复后、首次同步前的改名照样传上去", async () => {
    const first = device();
    await first.commands.create();
    await first.commands.deriveAccount(HARDHAT_ACCOUNT_0);
    const named = { [HARDHAT_ACCOUNT_0]: { name: "Main", hidden: false } };
    await first.commands.enableCloudBackup(first.password(), accounts(named));

    const second = device(first.cloud, []);
    await second.commands.restoreCloudBackups(second.password());
    await second.commands.syncCloudBackup(accounts(named));
    expect(second.vault.callsOf("queueCloudBackupEntries")).toHaveLength(0);

    await second.commands.syncCloudBackup(
      accounts({ ...named, [HARDHAT_ACCOUNT_1]: { name: "Renamed", hidden: false } }),
    );
    expect(cloudPayload(second.cloud, "walletMetadata", HARDHAT_ACCOUNT_0)).toMatchObject({
      record: {
        accounts: [
          { index: 0, name: "Main" },
          { index: 1, name: "Renamed" },
        ],
      },
    });
  });
});
