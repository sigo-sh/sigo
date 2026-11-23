import { webcrypto } from "node:crypto";

import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import type { ConversationReplica } from "@sigla/conversation-store";

import { createEncryptedBotStoreWith, type ReplicaKeyvalPort } from "./threadReplica";

const OWNER = "user-1@https://bot.testnet.sigla.pro";

function memoryPort(): ReplicaKeyvalPort & { records: Map<string, unknown> } {
  const records = new Map<string, unknown>();
  // 结构化克隆语义：取出来的不是同一个对象（与 IndexedDB 一致）
  return {
    records,
    get: (key) => Promise.resolve(records.has(key) ? structuredClone(records.get(key)) : undefined),
    set: (key, value) => {
      records.set(key, structuredClone(value));
      return Promise.resolve();
    },
    del: (key) => {
      records.delete(key);
      return Promise.resolve();
    },
    clear: () => {
      records.clear();
      return Promise.resolve();
    },
  };
}

function message(id: string, text: string): UIMessage {
  return { id, role: "assistant", parts: [{ type: "text", text }] };
}

function replica(text = "BTC long 0.5 @ 64,210"): ConversationReplica<UIMessage> {
  return {
    version: 7,
    messages: [message("m1", text)],
    hasOlder: true,
    readingAnchor: { messageId: "m1", offset: -12 },
  };
}

function setup() {
  const replicas = memoryPort();
  const keys = memoryPort();
  const port = createEncryptedBotStoreWith({
    replicas,
    keys,
    subtle: webcrypto.subtle as SubtleCrypto,
    randomBytes: (length) => webcrypto.getRandomValues(new Uint8Array(length)),
  }).threadReplica;
  return { port, replicas, keys };
}

describe("加密本地副本（ADR-0230）", () => {
  it("写入后能读回原样；没写过 → null", async () => {
    const { port } = setup();
    expect(await port.read(OWNER, "bot-1")).toBeNull();
    await port.write(OWNER, "bot-1", replica());
    expect(await port.read(OWNER, "bot-1")).toEqual(replica());
  });

  it("落盘的是密文：明文字段不出现在存储里；密钥不可导出", async () => {
    const { port, replicas, keys } = setup();
    await port.write(OWNER, "bot-1", replica());
    const stored = JSON.stringify([...replicas.records.values()], (_key, value: unknown) =>
      value instanceof ArrayBuffer || ArrayBuffer.isView(value)
        ? new TextDecoder().decode(value as ArrayBuffer)
        : value,
    );
    expect(stored).not.toContain("64,210");
    expect(stored).not.toContain("m1");
    const [key] = [...keys.records.values()] as CryptoKey[];
    expect(key?.extractable).toBe(false);
  });

  it("密文绑定所有者 × bot：挪到别的键下读不出（按没有副本处理）", async () => {
    const { port, replicas } = setup();
    await port.write(OWNER, "bot-1", replica());
    const record = replicas.records.get(`${OWNER}\nbot-1`);
    replicas.records.set(`${OWNER}\nbot-2`, record);
    await expect(port.read(OWNER, "bot-2")).rejects.toThrow();
  });

  it("remove 只清一个 bot；clear 清全部并换密钥（旧密文再也解不开）", async () => {
    const { port, replicas, keys } = setup();
    await port.write(OWNER, "bot-1", replica());
    await port.write(OWNER, "bot-2", replica());
    await port.remove(OWNER, "bot-1");
    expect(await port.read(OWNER, "bot-1")).toBeNull();
    expect(await port.read(OWNER, "bot-2")).toEqual(replica());

    const before = [...keys.records.values()][0];
    await port.clear();
    expect(replicas.records.size).toBe(0);
    expect(keys.records.size).toBe(0);
    await port.write(OWNER, "bot-3", replica());
    expect([...keys.records.values()][0]).not.toBe(before);
  });

  it("按调用顺序落盘：clear 之前发起的写不会在 clear 之后回填", async () => {
    const { port, replicas } = setup();
    const write = port.write(OWNER, "bot-1", replica());
    const clear = port.clear();
    await Promise.all([write, clear]);
    expect(replicas.records.size).toBe(0);
    expect(await port.read(OWNER, "bot-1")).toBeNull();
  });

  it("clear 之后发起的写照常落盘", async () => {
    const { port } = setup();
    void port.write(OWNER, "bot-1", replica("old"));
    void port.clear();
    await port.write(OWNER, "bot-1", replica("new"));
    expect((await port.read(OWNER, "bot-1"))?.messages[0]?.parts).toEqual([
      { type: "text", text: "new" },
    ]);
  });

  it("记录形状不对（旧格式 / 被篡改）→ 按没有副本处理", async () => {
    const { port, replicas } = setup();
    replicas.records.set(`${OWNER}\nbot-1`, { hello: "world" });
    expect(await port.read(OWNER, "bot-1")).toBeNull();
  });
});
