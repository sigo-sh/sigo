import { webcrypto } from "node:crypto";

import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import type { ConversationReplica } from "@sigla/conversation-store";

import {
  createEncryptedBotStoreWith,
  type ReplicaCipher,
  type ReplicaKeyStore,
  type ReplicaKv,
} from "./threadReplica";

// 带 `_`：不在标准 base64 字母表里，才能断言密文不含它（短 id 会与随机密文碰撞）。
const MESSAGE_ID = "msg_plaintext_id";

const replica = (text: string): ConversationReplica<UIMessage> => ({
  version: 7,
  messages: [{ id: MESSAGE_ID, role: "assistant", parts: [{ type: "text", text }] }],
  hasOlder: true,
  readingAnchor: { messageId: MESSAGE_ID, offset: -12 },
});

/** 内存 KV（`expo-sqlite/kv-store` 的子集）：顺带存一份别人的键，断言清除只动本模块的前缀。 */
function memoryKv(): ReplicaKv & { readonly data: Map<string, string> } {
  const data = new Map<string, string>([["sigla:theme", "dark"]]);
  return {
    data,
    getItem: (key) => Promise.resolve(data.get(key) ?? null),
    setItem: (key, value) => {
      data.set(key, value);
      return Promise.resolve();
    },
    removeItem: (key) => {
      data.delete(key);
      return Promise.resolve();
    },
    getAllKeys: () => Promise.resolve([...data.keys()]),
  };
}

function memoryKeyStore(): ReplicaKeyStore & { value: string | null } {
  const store = {
    value: null as string | null,
    read: () => Promise.resolve(store.value),
    write: (value: string) => {
      store.value = value;
      return Promise.resolve();
    },
    remove: () => {
      store.value = null;
      return Promise.resolve();
    },
  };
  return store;
}

/** 真 AES-GCM（node WebCrypto）：AAD 不符 / 换钥都会真的解不开，与 expo-crypto 的原生实现同语义。 */
const nodeCipher: ReplicaCipher = {
  generateKey: () =>
    Promise.resolve(Buffer.from(webcrypto.getRandomValues(new Uint8Array(32))).toString("base64")),
  seal: async (keyBase64, plain, aad) => {
    const key = await webcrypto.subtle.importKey(
      "raw",
      Buffer.from(keyBase64, "base64"),
      "AES-GCM",
      false,
      ["encrypt"],
    );
    const iv = webcrypto.getRandomValues(new Uint8Array(12));
    const data = await webcrypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      key,
      plain,
    );
    return Buffer.concat([iv, Buffer.from(data)]).toString("base64");
  },
  open: async (keyBase64, sealed, aad) => {
    const key = await webcrypto.subtle.importKey(
      "raw",
      Buffer.from(keyBase64, "base64"),
      "AES-GCM",
      false,
      ["decrypt"],
    );
    const bytes = Buffer.from(sealed, "base64");
    const plain = await webcrypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: aad },
      key,
      bytes.subarray(12),
    );
    return new Uint8Array(plain);
  },
};

function setup() {
  const kv = memoryKv();
  const keys = memoryKeyStore();
  const port = createEncryptedBotStoreWith({ kv, keys, cipher: nodeCipher }).threadReplica;
  return { kv, keys, port };
}

describe("mobile 加密本地副本（ADR-0230 §2）", () => {
  it("写入再读回原样；落盘的是密文，明文正文不出现在 KV 里", async () => {
    const { kv, port } = setup();
    await port.write("owner-a", "bot-1", replica("持仓解读：BTC 多单"));
    expect(await port.read("owner-a", "bot-1")).toEqual(replica("持仓解读：BTC 多单"));
    const stored = [...kv.data.values()].join("\n");
    expect(stored).not.toContain("持仓解读");
    expect(stored).not.toContain(MESSAGE_ID);
  });

  it("没写过 → null；密文挪到别的所有者 × bot 键下解不开（AAD 绑键）", async () => {
    const { kv, port } = setup();
    expect(await port.read("owner-a", "bot-1")).toBeNull();
    await port.write("owner-a", "bot-1", replica("x"));
    const [key] = [...kv.data.keys()].filter((k) => k.startsWith("sigla:bot-thread:"));
    const otherKey = key!.replace("bot-1", "bot-2");
    kv.data.set(otherKey, kv.data.get(key!)!);
    await expect(port.read("owner-a", "bot-2")).rejects.toThrow();
  });

  it("密钥没了（卸载重装后 InstallGuard 清 Keychain）→ 旧密文读作 null，下次写生成新钥", async () => {
    const { keys, port, kv } = setup();
    await port.write("owner-a", "bot-1", replica("x"));
    const firstKey = keys.value;
    keys.value = null;
    // 新进程（模拟重装后首启）：不能沿用上一个进程缓存的钥
    const fresh = createEncryptedBotStoreWith({ kv, keys, cipher: nodeCipher }).threadReplica;
    expect(await fresh.read("owner-a", "bot-1")).toBeNull();
    await fresh.write("owner-a", "bot-1", replica("y"));
    expect(keys.value).not.toBeNull();
    expect(keys.value).not.toBe(firstKey);
    expect(await fresh.read("owner-a", "bot-1")).toEqual(replica("y"));
  });

  it("remove 只清这一个 bot", async () => {
    const { port } = setup();
    await port.write("owner-a", "bot-1", replica("1"));
    await port.write("owner-a", "bot-2", replica("2"));
    await port.remove("owner-a", "bot-1");
    expect(await port.read("owner-a", "bot-1")).toBeNull();
    expect(await port.read("owner-a", "bot-2")).toEqual(replica("2"));
  });

  it("clear 删光本模块的副本与密钥，不动 KV 里别人的键", async () => {
    const { kv, keys, port } = setup();
    await port.write("owner-a", "bot-1", replica("1"));
    await port.write("owner-b", "bot-2", replica("2"));
    await port.clear();
    expect(keys.value).toBeNull();
    expect([...kv.data.keys()]).toEqual(["sigla:theme"]);
    expect(await port.read("owner-a", "bot-1")).toBeNull();
  });

  it("按调用顺序落盘：clear 之后不会被更早发起的写回填", async () => {
    const { port } = setup();
    const write = port.write("owner-a", "bot-1", replica("late"));
    const clear = port.clear();
    await Promise.all([write, clear]);
    expect(await port.read("owner-a", "bot-1")).toBeNull();
  });

  it("前一个操作失败不拖垮后面的", async () => {
    const kv = memoryKv();
    const keys = memoryKeyStore();
    let failOnce = true;
    const port = createEncryptedBotStoreWith({
      kv: {
        ...kv,
        setItem: (key, value) => {
          if (failOnce) {
            failOnce = false;
            return Promise.reject(new Error("disk full"));
          }
          return kv.setItem(key, value);
        },
      },
      keys,
      cipher: nodeCipher,
    }).threadReplica;
    await expect(port.write("owner-a", "bot-1", replica("1"))).rejects.toThrow("disk full");
    await port.write("owner-a", "bot-1", replica("2"));
    expect(await port.read("owner-a", "bot-1")).toEqual(replica("2"));
  });

  it("解出来的明文形状不对 → null（只作展示，不信任脏数据）", async () => {
    const { kv, keys, port } = setup();
    await port.write("owner-a", "bot-1", replica("x"));
    const key = [...kv.data.keys()].find((k) => k.startsWith("sigla:bot-thread:"))!;
    const aad = new TextEncoder().encode("owner-a\nbot-1");
    kv.data.set(
      key,
      await nodeCipher.seal(keys.value!, new TextEncoder().encode('{"version":"x"}'), aad),
    );
    expect(await port.read("owner-a", "bot-1")).toBeNull();
  });
});
