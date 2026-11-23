import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";
import type { LocalWallet } from "@sigla/wallet";

import {
  createLocalWalletStorage,
  decodeLocalWallets,
  LOCAL_WALLETS_KEY,
  type LocalWalletBackend,
} from "./localWalletStorage";

const VAULT = "0xAbCdEf0000000000000000000000000000000001" as Address;

function memoryBackend(seed?: string): LocalWalletBackend & { data: Map<string, string> } {
  const data = new Map<string, string>();
  if (seed !== undefined) data.set(LOCAL_WALLETS_KEY, seed);
  return {
    data,
    getItem: (key) => Promise.resolve(data.get(key) ?? null),
    setItem: (key, value) => {
      data.set(key, value);
      return Promise.resolve();
    },
  };
}

const SEED: LocalWallet = {
  kind: "seed",
  name: "Recovery phrase 1",
  vaultId: VAULT.toLowerCase() as Address,
  accounts: [{ index: 0, address: VAULT.toLowerCase() as Address }],
  backup: "unbacked",
  backupUpdatedAt: undefined,
  createdAt: 1,
};

describe("localWalletStorage", () => {
  it("save → list 往返；同 vaultId 覆盖而不是追加；每次写盘都通知", async () => {
    let changes = 0;
    const repository = createLocalWalletStorage(memoryBackend(), () => (changes += 1));
    await repository.save(SEED);
    await repository.save({ ...SEED, backup: "manualVerified", backupUpdatedAt: 5 });
    expect(await repository.list()).toEqual([
      { ...SEED, backup: "manualVerified", backupUpdatedAt: 5 },
    ]);
    expect(changes).toBe(2);
  });

  it("remove 按 vaultId（大小写无关）", async () => {
    const repository = createLocalWalletStorage(memoryBackend());
    await repository.save(SEED);
    await repository.remove(VAULT);
    expect(await repository.list()).toEqual([]);
  });

  it("并发写不丢更新", async () => {
    const repository = createLocalWalletStorage(memoryBackend());
    const other = { ...SEED, vaultId: "0x0000000000000000000000000000000000000002" as Address };
    await Promise.all([repository.save(SEED), repository.save(other)]);
    expect((await repository.list()).map((wallet) => wallet.vaultId)).toEqual([
      SEED.vaultId,
      other.vaultId,
    ]);
  });

  it("脏条目只丢那一条；版本不对 / 非 JSON ⇒ 空", () => {
    const raw = JSON.stringify({
      v: 2,
      nextWalletNumber: 2,
      wallets: [SEED, { ...SEED, vaultId: "nope" }, { ...SEED, backup: "maybe" }],
    });
    expect(decodeLocalWallets(raw)).toEqual([SEED]);
    expect(decodeLocalWallets(JSON.stringify({ v: 9, wallets: [SEED] }))).toEqual([]);
    expect(decodeLocalWallets("{")).toEqual([]);
  });

  it("落盘不含助记词 / 私钥字段（只有元数据）", async () => {
    const backend = memoryBackend();
    await createLocalWalletStorage(backend).save(SEED);
    expect(
      Object.keys(JSON.parse(backend.data.get(LOCAL_WALLETS_KEY) ?? "{}").wallets[0]).sort(),
    ).toEqual(["accounts", "backup", "createdAt", "kind", "name", "vaultId"]);
  });
});

describe("钱包名与编号计数器", () => {
  const { name: _name, ...LEGACY_SEED } = SEED;
  const second = "0x0000000000000000000000000000000000000002" as Address;

  it("takeWalletNumber 单调递增并落盘；删除钱包不回收；重建仓储仍接着走", async () => {
    const backend = memoryBackend();
    const repository = createLocalWalletStorage(backend);
    expect(await repository.takeWalletNumber()).toBe(1);
    await repository.save(SEED);
    expect(await repository.takeWalletNumber()).toBe(2);
    await repository.remove(SEED.vaultId);

    expect(await createLocalWalletStorage(backend).takeWalletNumber()).toBe(3);
  });

  it("raiseWalletNumber 只抬不降", async () => {
    const repository = createLocalWalletStorage(memoryBackend());
    await repository.raiseWalletNumber(6);
    await repository.raiseWalletNumber(3);
    expect(await repository.takeWalletNumber()).toBe(6);
  });

  it("v1 存量：按创建时间补 Recovery phrase 1..n、计数器置 n+1，并写回 v2（只迁一次）", async () => {
    const v1 = JSON.stringify({
      v: 1,
      wallets: [
        { ...LEGACY_SEED, vaultId: second, createdAt: 50 },
        { ...LEGACY_SEED, createdAt: 10 },
        {
          kind: "importedKey",
          vaultId: "0x0000000000000000000000000000000000000003",
          backup: "unbacked",
          createdAt: 5,
        },
      ],
    });
    const backend = memoryBackend(v1);
    let changes = 0;
    const repository = createLocalWalletStorage(backend, () => (changes += 1));

    const listed = await repository.list();

    expect(listed.map((w) => (w.kind === "seed" ? [w.vaultId, w.name] : null))).toEqual([
      [second, "Recovery phrase 2"],
      [SEED.vaultId, "Recovery phrase 1"],
      null,
    ]);
    const persisted = JSON.parse(backend.data.get(LOCAL_WALLETS_KEY) ?? "{}");
    expect(persisted).toMatchObject({ v: 2, nextWalletNumber: 3 });
    expect(changes).toBe(1);

    // 第二次读不再迁移、不再写盘
    await repository.list();
    expect(changes).toBe(1);
    expect(await repository.takeWalletNumber()).toBe(3);
  });

  it("v2 里缺名 / 非字符串名的 seed 条目当缺名补；计数器被改小也不回收已占用编号", async () => {
    const raw = JSON.stringify({
      v: 2,
      nextWalletNumber: 1,
      wallets: [
        { ...SEED, name: "Recovery phrase 4" },
        { ...SEED, vaultId: second, name: 42, createdAt: 9 },
      ],
    });
    const repository = createLocalWalletStorage(memoryBackend(raw));

    const listed = await repository.list();

    expect(listed.map((w) => (w.kind === "seed" ? w.name : null))).toEqual([
      "Recovery phrase 4",
      "Recovery phrase 5",
    ]);
    expect(await repository.takeWalletNumber()).toBe(6);
  });

  it("超长的已存钱包名截断保留，不换成默认名；迁移写回失败不拖垮读", async () => {
    const raw = JSON.stringify({
      v: 1,
      wallets: [{ ...SEED, name: "n".repeat(30) }],
    });
    const repository = createLocalWalletStorage({
      ...memoryBackend(raw),
      setItem: () => Promise.reject(new Error("disk full")),
    });

    const listed = await repository.list();

    expect(listed.map((w) => (w.kind === "seed" ? w.name : null))).toEqual(["n".repeat(24)]);
  });

  it("没有任何存量：计数器从 1 起，空读不写盘", async () => {
    const backend = memoryBackend();
    const repository = createLocalWalletStorage(backend);
    expect(await repository.list()).toEqual([]);
    expect(backend.data.size).toBe(0);
  });
});

describe("云备份开关状态（ADR-0183）", () => {
  it("默认关；打开后落盘、重建仓储仍在；保存 / 删除钱包不丢它", async () => {
    const backend = memoryBackend();
    const repository = createLocalWalletStorage(backend);
    expect(await repository.cloudBackupSettings()).toEqual({
      enabled: false,
      passwordVerifiedAt: undefined,
    });

    await repository.saveCloudBackupSettings({ enabled: true, passwordVerifiedAt: 42 });
    await repository.save(SEED);
    await repository.remove(VAULT);

    expect(await createLocalWalletStorage(backend).cloudBackupSettings()).toEqual({
      enabled: true,
      passwordVerifiedAt: 42,
    });
    expect(await repository.list()).toEqual([]);
  });

  it("存储里只有开关与时间戳，没有任何密码 / 密钥字段；坏数据读成关", async () => {
    const backend = memoryBackend(JSON.stringify({ v: 2, nextWalletNumber: 2, wallets: [SEED] }));
    const repository = createLocalWalletStorage(backend);

    await repository.saveCloudBackupSettings({ enabled: true, passwordVerifiedAt: 7 });
    const stored = JSON.parse(backend.data.get(LOCAL_WALLETS_KEY)!) as Record<string, unknown>;
    expect(stored.cloudBackup).toEqual({ enabled: true, passwordVerifiedAt: 7 });
    expect(Object.keys(stored).sort()).toEqual(["cloudBackup", "nextWalletNumber", "v", "wallets"]);

    const corrupt = memoryBackend(
      JSON.stringify({ v: 2, nextWalletNumber: 2, wallets: [], cloudBackup: { enabled: "yes" } }),
    );
    expect((await createLocalWalletStorage(corrupt).cloudBackupSettings()).enabled).toBe(false);
  });
  it("待补删云文件队列：落盘、重建仓储仍在、与开关状态互不覆盖；清空后不留字段；脏条目丢掉", async () => {
    const backend = memoryBackend();
    const repository = createLocalWalletStorage(backend);
    expect(await repository.pendingCloudDeletions()).toEqual([]);

    await repository.savePendingCloudDeletions([VAULT]);
    await repository.saveCloudBackupSettings({ enabled: true, passwordVerifiedAt: 3 });
    const reopened = createLocalWalletStorage(backend);
    expect(await reopened.pendingCloudDeletions()).toEqual([VAULT.toLowerCase()]);
    expect((await reopened.cloudBackupSettings()).enabled).toBe(true);

    await reopened.savePendingCloudDeletions([]);
    const stored = JSON.parse(backend.data.get(LOCAL_WALLETS_KEY)!) as Record<string, unknown>;
    expect(stored).not.toHaveProperty("pendingCloudDeletions");

    const dirty = memoryBackend(
      JSON.stringify({
        v: 2,
        nextWalletNumber: 1,
        wallets: [],
        pendingCloudDeletions: [VAULT, "nope", 7],
      }),
    );
    expect(await createLocalWalletStorage(dirty).pendingCloudDeletions()).toEqual([
      VAULT.toLowerCase(),
    ]);
  });

  it("静默同步状态：指纹与失败起点落盘、重建仓储仍在；归零后不留字段；脏数据当空指纹", async () => {
    const backend = memoryBackend();
    const repository = createLocalWalletStorage(backend);
    expect(await repository.cloudBackupSync()).toEqual({ mirror: {}, failingSince: undefined });

    await repository.saveCloudBackupSync({ mirror: { "watch:0x1": "{}" }, failingSince: 5 });
    await repository.saveCloudBackupSettings({ enabled: true, passwordVerifiedAt: 3 });
    expect(await createLocalWalletStorage(backend).cloudBackupSync()).toEqual({
      mirror: { "watch:0x1": "{}" },
      failingSince: 5,
    });

    await repository.saveCloudBackupSync({ mirror: {}, failingSince: undefined });
    const stored = JSON.parse(backend.data.get(LOCAL_WALLETS_KEY)!) as Record<string, unknown>;
    expect(stored).not.toHaveProperty("cloudBackupSync");

    const dirty = memoryBackend(
      JSON.stringify({
        v: 2,
        nextWalletNumber: 1,
        wallets: [],
        cloudBackupSync: { mirror: { a: 1 }, failingSince: -3 },
      }),
    );
    expect(await createLocalWalletStorage(dirty).cloudBackupSync()).toEqual({
      mirror: {},
      failingSince: undefined,
    });
  });
});
