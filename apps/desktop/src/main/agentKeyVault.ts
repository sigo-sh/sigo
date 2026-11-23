import type { DesktopAgentKeyVault } from "@sigla/desktop-bridge";

/**
 * agent 私钥金库的纯逻辑（ADR-0210 §4）：校验入参、按槽位存取、整份文件原子写。加密与落盘由 main 装配注入
 * （`safeStorage` + userData 文件，见 `agentKeyVaultIpc.ts`），单测换成替身。
 *
 * 文件形状：`{ version: 1, slots: { <slot>: <base64 密文> } }`。槽位名是非机密元数据（网络 + 会话 id / master 地址），
 * 私钥只以 `safeStorage` 密文出现。
 */

/** OS 级加密。`isAvailable()` 为 false ⇒ 拒存拒取，🔒 不回落明文。 */
export interface AgentKeyCipher {
  isAvailable(): boolean;
  encrypt(plaintext: string): Buffer;
  decrypt(ciphertext: Buffer): string;
}

export interface AgentKeyVaultFile {
  /** 文件不存在 ⇒ `null`。 */
  read(): string | null;
  /** 🔴 必须原子替换（写临时文件再 rename），写到一半崩溃不能毁掉其他槽位。 */
  write(contents: string): void;
}

/** userData 下的金库文件（`0o600`、原子写；内容已是密文，再收一层）。防换钥 guard 也读它判断手上有没有 key。 */
export const AGENT_KEYS_FILE = "agent-keys.json";

// 与 account context 的 `deviceAgentStorageKey` / `agentKeyStorageKey` 同形；其余一律拒，免得渲染层拿金库当通用 KV。
const SLOT_PATTERN = /^sigla\.(?:deviceAgent|agentKey)\.(?:mainnet|testnet)\.[A-Za-z0-9_-]{1,128}$/;
const PRIVATE_KEY_PATTERN = /^0x[0-9a-fA-F]{64}$/;

/**
 * 防换钥（ADR-0277 §10）：Safe Storage 条目被删 / 被换或解密失败后，本次会话锁住金库——不读、也不用当前 key
 * 加密任何东西；重启后由 `safeStorageGuard` 在 ready 前复位，渲染层走重新授权。
 */
export class AgentKeyVaultLockedError extends Error {
  constructor() {
    super("agent key vault locked: Safe Storage key changed, restart Sigla and re-authorize");
    this.name = "AgentKeyVaultLockedError";
  }
}

/** 金库对防换钥 guard 的依赖面（`safeStorageGuard.ts`）。 */
export interface AgentKeyVaultGuard {
  locked(): boolean;
  reportCipherFailure(reason: "decrypt_failed" | "encryption_unavailable"): void;
  keyStored(): void;
}

export class AgentKeyEncryptionUnavailableError extends Error {
  constructor() {
    super("safeStorage encryption unavailable: refusing to read or persist agent keys");
    this.name = "AgentKeyEncryptionUnavailableError";
  }
}

function assertSlot(slot: unknown): asserts slot is string {
  if (typeof slot !== "string" || !SLOT_PATTERN.test(slot))
    throw new Error("agent key vault: invalid slot");
}

type VaultContents = { version: 1; slots: Record<string, string> };

function parseContents(raw: string | null): VaultContents {
  if (raw === null) return { version: 1, slots: {} };
  // 文件坏了不静默清空：响亮失败，留给人工判断（静默重置 = 丢掉还在链上的 agent）。
  const parsed: unknown = JSON.parse(raw);
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    (parsed as { version?: unknown }).version !== 1 ||
    typeof (parsed as { slots?: unknown }).slots !== "object" ||
    (parsed as { slots?: unknown }).slots === null
  )
    throw new Error("agent key vault: unrecognized file format");
  const slots: Record<string, string> = {};
  for (const [slot, value] of Object.entries((parsed as { slots: object }).slots)) {
    if (typeof value === "string") slots[slot] = value;
  }
  return { version: 1, slots };
}

export function createAgentKeyVault({
  cipher,
  file,
  guard,
}: {
  cipher: AgentKeyCipher;
  file: AgentKeyVaultFile;
  guard: AgentKeyVaultGuard;
}): DesktopAgentKeyVault {
  const requireUnlocked = () => {
    if (guard.locked()) throw new AgentKeyVaultLockedError();
  };
  /** 手上已有密文时加密不可用 = 防换钥事故；没有密文只是拒存。 */
  const requireCipher = (hasKeys: boolean) => {
    if (cipher.isAvailable()) return;
    if (!hasKeys) throw new AgentKeyEncryptionUnavailableError();
    guard.reportCipherFailure("encryption_unavailable");
    throw new AgentKeyVaultLockedError();
  };
  const decrypt = (ciphertext: string): string => {
    let privateKey: string;
    try {
      privateKey = cipher.decrypt(Buffer.from(ciphertext, "base64"));
    } catch {
      privateKey = "";
    }
    // 错 key 多半直接抛，少数解出乱码：两种都是「当前 key 不是存它的那把」。
    if (PRIVATE_KEY_PATTERN.test(privateKey)) return privateKey;
    guard.reportCipherFailure("decrypt_failed");
    throw new AgentKeyVaultLockedError();
  };
  const read = () => parseContents(file.read());
  const write = (contents: VaultContents) => file.write(JSON.stringify(contents));

  return {
    get(slot) {
      return Promise.resolve().then(() => {
        assertSlot(slot);
        requireUnlocked();
        const ciphertext = read().slots[slot];
        if (ciphertext === undefined) return null;
        requireCipher(true);
        return decrypt(ciphertext);
      });
    },
    set(slot, privateKey) {
      return Promise.resolve().then(() => {
        assertSlot(slot);
        if (typeof privateKey !== "string" || !PRIVATE_KEY_PATTERN.test(privateKey))
          throw new Error("agent key vault: invalid private key");
        requireUnlocked();
        const contents = read();
        const existing = Object.values(contents.slots)[0];
        requireCipher(existing !== undefined);
        // 先证当前 key 就是存旧密文的那把，才用它加密新 key：启动检查被跳过（`security` 出错 / 升级首启）时的兜底。
        if (existing !== undefined) decrypt(existing);
        contents.slots[slot] = cipher.encrypt(privateKey).toString("base64");
        write(contents);
        guard.keyStored();
      });
    },
    delete(slot) {
      return Promise.resolve().then(() => {
        assertSlot(slot);
        const contents = read();
        if (!(slot in contents.slots)) return;
        delete contents.slots[slot];
        write(contents);
      });
    },
  };
}
