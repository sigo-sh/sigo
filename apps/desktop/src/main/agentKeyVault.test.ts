import { describe, expect, it } from "vitest";

import {
  AgentKeyEncryptionUnavailableError,
  AgentKeyVaultLockedError,
  createAgentKeyVault,
} from "./agentKeyVault";

const SLOT = "sigla.deviceAgent.testnet.3b58a1d9-0000-4000-8000-000000000000";
const OTHER_SLOT = "sigla.deviceAgent.mainnet.3b58a1d9-0000-4000-8000-000000000000";
const PRIVATE_KEY = `0x${"5".repeat(64)}`;

/** 替身加密：可逆但不是明文，足以断言落盘内容里找不到私钥。 */
function setup({ available = true }: { available?: boolean } = {}) {
  let contents: string | null = null;
  const cipher = {
    available,
    isAvailable: () => cipher.available,
    encrypt: (plaintext: string) => Buffer.from(`enc:${[...plaintext].reverse().join("")}`),
    decrypt: (ciphertext: Buffer) => [...ciphertext.toString().slice(4)].reverse().join(""),
  };
  const guard = {
    isLocked: false,
    failures: [] as string[],
    keysStored: 0,
    locked: () => guard.isLocked,
    reportCipherFailure: (reason: string) => {
      guard.failures.push(reason);
      guard.isLocked = true;
    },
    keyStored: () => void guard.keysStored++,
  };
  const vault = createAgentKeyVault({
    cipher,
    file: { read: () => contents, write: (next) => (contents = next) },
    guard,
  });
  return { vault, cipher, guard, contents: () => contents };
}

const NO_GUARD = {
  locked: () => false,
  reportCipherFailure: () => undefined,
  keyStored: () => undefined,
};

describe("createAgentKeyVault", () => {
  it("set 落盘的是密文，get 按槽位读回私钥", async () => {
    const { vault, contents } = setup();
    await vault.set(SLOT, PRIVATE_KEY);
    expect(contents()).not.toContain(PRIVATE_KEY.slice(2));
    expect(await vault.get(SLOT)).toBe(PRIVATE_KEY);
    expect(await vault.get(OTHER_SLOT)).toBeNull();
  });

  it("delete 只删指定槽位", async () => {
    const { vault } = setup();
    await vault.set(SLOT, PRIVATE_KEY);
    await vault.set(OTHER_SLOT, `0x${"6".repeat(64)}`);
    await vault.delete(SLOT);
    expect(await vault.get(SLOT)).toBeNull();
    expect(await vault.get(OTHER_SLOT)).toBe(`0x${"6".repeat(64)}`);
    await expect(vault.delete(SLOT)).resolves.toBeUndefined();
  });

  it("safeStorage 不可用 ⇒ 拒存、不写文件，也拒读已有密文", async () => {
    const unavailable = setup({ available: false });
    await expect(unavailable.vault.set(SLOT, PRIVATE_KEY)).rejects.toBeInstanceOf(
      AgentKeyEncryptionUnavailableError,
    );
    expect(unavailable.contents()).toBeNull();

    const later = setup();
    await later.vault.set(SLOT, PRIVATE_KEY);
    later.cipher.available = false;
    // 手上有密文时不可用按防换钥事故锁住（见下组用例）。
    await expect(later.vault.get(SLOT)).rejects.toBeInstanceOf(AgentKeyVaultLockedError);
    // 删除不需要解密：加密不可用时登出照样能清掉记录。
    await later.vault.delete(SLOT);
    expect(JSON.parse(later.contents() ?? "")).toEqual({ version: 1, slots: {} });
  });

  it("槽位只认 account 的两种持久键形状", async () => {
    const { vault } = setup();
    for (const slot of ["anything", "sigla.deviceAgent.devnet.x", "sigla.agentKey.testnet.", 3]) {
      await expect(vault.set(slot as string, PRIVATE_KEY)).rejects.toThrow(/invalid slot/);
      await expect(vault.get(slot as string)).rejects.toThrow(/invalid slot/);
    }
    await expect(
      vault.set("sigla.agentKey.testnet.0x1111111111111111111111111111111111111111", PRIVATE_KEY),
    ).resolves.toBeUndefined();
  });

  it("只收 32 字节 hex 私钥", async () => {
    const { vault } = setup();
    for (const key of ["0x1234", "5".repeat(64), `0x${"g".repeat(64)}`, null]) {
      await expect(vault.set(SLOT, key as string)).rejects.toThrow(/invalid private key/);
    }
  });

  it("文件格式认不出就响亮失败，不静默清空", async () => {
    const vault = createAgentKeyVault({
      cipher: { isAvailable: () => true, encrypt: Buffer.from, decrypt: String },
      file: { read: () => '{"version":2}', write: () => undefined },
      guard: NO_GUARD,
    });
    await expect(vault.get(SLOT)).rejects.toThrow(/unrecognized file format/);
    await expect(vault.set(SLOT, PRIVATE_KEY)).rejects.toThrow(/unrecognized file format/);
  });

  it("存 key 成功后通知防换钥 guard 立基线", async () => {
    const { vault, guard } = setup();
    await vault.set(SLOT, PRIVATE_KEY);
    expect(guard.keysStored).toBe(1);
  });
});

describe("createAgentKeyVault · 防换钥（ADR-0277 §10）", () => {
  it("解密失败 ⇒ 报 decrypt_failed、锁住；之后不读也不用当前 key 加密任何东西", async () => {
    const { vault, cipher, guard, contents } = setup();
    await vault.set(SLOT, PRIVATE_KEY);
    const before = contents();
    // 条目被换：当前 key 解不开旧密文。
    cipher.decrypt = () => {
      throw new Error(
        "Error while decrypting the ciphertext provided to safeStorage.decryptString.",
      );
    };
    let encrypts = 0;
    cipher.encrypt = (plaintext) => {
      encrypts++;
      return Buffer.from(plaintext);
    };

    await expect(vault.get(SLOT)).rejects.toBeInstanceOf(AgentKeyVaultLockedError);
    expect(guard.failures).toEqual(["decrypt_failed"]);
    await expect(vault.set(OTHER_SLOT, PRIVATE_KEY)).rejects.toBeInstanceOf(
      AgentKeyVaultLockedError,
    );
    expect(encrypts).toBe(0);
    expect(contents()).toBe(before);
  });

  it("解出来不是私钥形状（错 key 解出乱码）同样按解密失败处理", async () => {
    const { vault, cipher, guard } = setup();
    await vault.set(SLOT, PRIVATE_KEY);
    cipher.decrypt = () => "garbage";
    await expect(vault.get(SLOT)).rejects.toBeInstanceOf(AgentKeyVaultLockedError);
    expect(guard.failures).toEqual(["decrypt_failed"]);
  });

  it("有 agent key 时加密不可用 ⇒ 报 encryption_unavailable 并锁住；没 key 时只是拒存", async () => {
    const withKeys = setup();
    await withKeys.vault.set(SLOT, PRIVATE_KEY);
    withKeys.cipher.available = false;
    await expect(withKeys.vault.get(SLOT)).rejects.toBeInstanceOf(AgentKeyVaultLockedError);
    expect(withKeys.guard.failures).toEqual(["encryption_unavailable"]);

    const empty = setup({ available: false });
    await expect(empty.vault.set(SLOT, PRIVATE_KEY)).rejects.toBeInstanceOf(
      AgentKeyEncryptionUnavailableError,
    );
    expect(empty.guard.failures).toEqual([]);
  });

  it("已有密文解不开时存新 key ⇒ 先验旧密文、锁住，不用当前 key 加密新 key", async () => {
    const { vault, cipher, guard, contents } = setup();
    await vault.set(SLOT, PRIVATE_KEY);
    const before = contents();
    cipher.decrypt = () => {
      throw new Error("decrypt failed");
    };
    await expect(vault.set(OTHER_SLOT, `0x${"6".repeat(64)}`)).rejects.toBeInstanceOf(
      AgentKeyVaultLockedError,
    );
    expect(guard.failures).toEqual(["decrypt_failed"]);
    expect(contents()).toBe(before);
  });

  it("guard 已锁（本次运行早先发现）⇒ get / set 直接拒，delete 照常（登出能清记录）", async () => {
    const { vault, guard, contents } = setup();
    await vault.set(SLOT, PRIVATE_KEY);
    guard.isLocked = true;
    await expect(vault.get(SLOT)).rejects.toBeInstanceOf(AgentKeyVaultLockedError);
    await expect(vault.set(SLOT, PRIVATE_KEY)).rejects.toBeInstanceOf(AgentKeyVaultLockedError);
    await vault.delete(SLOT);
    expect(JSON.parse(contents() ?? "")).toEqual({ version: 1, slots: {} });
  });
});
