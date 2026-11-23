// 冷归档正文的 R2 实现（SIG-138，ADR-0328 §1 §3）：miniflare R2 上验对象键、按位置跨代取、改写失效缓存、按前缀删。
import { env } from "cloudflare:workers";
import { gunzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";

import type { ArchivedMessage } from "@sigla/bot/server";

import { R2ArchiveStore } from "./r2ArchiveStore";

function row(id: string, text: string): ArchivedMessage {
  return {
    id,
    parentId: null,
    role: "user",
    recordedAt: "2026-11-19T00:00:00.000Z",
    contentHash: `h-${id}`,
    message: { id, role: "user", parts: [{ type: "text", text }] },
  };
}

async function keys(prefix: string): Promise<string[]> {
  return (await env.BOT_ARCHIVE.list({ prefix })).objects.map((object) => object.key).sort();
}

async function rawGeneration(key: string): Promise<{ id: string }[]> {
  const object = await env.BOT_ARCHIVE.get(key);
  if (object === null) throw new Error(`missing ${key}`);
  return (
    JSON.parse(strFromU8(gunzipSync(new Uint8Array(await object.arrayBuffer())))) as {
      messages: { id: string }[];
    }
  ).messages;
}

describe("R2ArchiveStore", () => {
  it("每代一个 gzip 对象，键由 (owner, bot, generation) 决定；重写同代覆盖（幂等）", async () => {
    const store = new R2ArchiveStore(env.BOT_ARCHIVE, () => "owner-keys");
    await store.writeGeneration("b1", 1, [row("m1", "one"), row("m2", "two")]);
    await store.writeGeneration("b1", 1, [row("m1", "one"), row("m2", "two")]);
    await store.writeGeneration("b1", 2, [row("m3", "three")]);
    expect(await keys("owners/owner-keys/")).toEqual([
      "owners/owner-keys/bots/b1/archive/1.json.gz",
      "owners/owner-keys/bots/b1/archive/2.json.gz",
    ]);
    expect(
      (await rawGeneration("owners/owner-keys/bots/b1/archive/1.json.gz")).map((m) => m.id),
    ).toEqual(["m1", "m2"]);
  });

  it("按位置跨代取：同代只读一次；序号与 id 对不上的不回；冷实例从 R2 读", async () => {
    const writer = new R2ArchiveStore(env.BOT_ARCHIVE, () => "owner-cross");
    await writer.writeGeneration("b1", 1, [row("m1", "one"), row("m2", "two")]);
    await writer.writeGeneration("b1", 2, [row("m3", "three"), row("m4", "four")]);

    const cold = new R2ArchiveStore(env.BOT_ARCHIVE, () => "owner-cross");
    const found = await cold.messagesAt("b1", [
      { messageId: "m4", generation: 2, ordinal: 1 },
      { messageId: "m1", generation: 1, ordinal: 0 },
      // 位置与 id 不一致（对象与索引不同步）：宁可漏，不错配
      { messageId: "m9", generation: 1, ordinal: 1 },
      // 不存在的代
      { messageId: "m5", generation: 3, ordinal: 0 },
    ]);
    expect([...found.keys()].sort()).toEqual(["m1", "m4"]);
    expect(found.get("m4")?.message).toEqual({
      id: "m4",
      role: "user",
      parts: [{ type: "text", text: "four" }],
    });
    expect(await cold.readGeneration("b1", 3)).toBeNull();
  });

  it("改写一代：覆盖对象、失效缓存——同实例与冷实例读到的都是新内容", async () => {
    const store = new R2ArchiveStore(env.BOT_ARCHIVE, () => "owner-rewrite");
    await store.writeGeneration("b1", 1, [row("m1", "secret"), row("m2", "keep")]);
    // 先读一次进缓存，再在实例背后改 R2：同实例仍读缓存（证明缓存生效）
    expect((await store.readGeneration("b1", 1))?.[0]?.message).toMatchObject({
      parts: [{ text: "secret" }],
    });
    await new R2ArchiveStore(env.BOT_ARCHIVE, () => "owner-rewrite").writeGeneration("b1", 1, [
      row("m1", "behind-the-back"),
      row("m2", "keep"),
    ]);
    expect((await store.readGeneration("b1", 1))?.[0]?.message).toMatchObject({
      parts: [{ text: "secret" }],
    });

    await store.rewriteGeneration("b1", 1, [row("m1", "[removed]"), row("m2", "keep")]);
    expect((await store.readGeneration("b1", 1))?.[0]?.message).toMatchObject({
      parts: [{ text: "[removed]" }],
    });
    const cold = new R2ArchiveStore(env.BOT_ARCHIVE, () => "owner-rewrite");
    expect(
      (await cold.messagesAt("b1", [{ messageId: "m1", generation: 1, ordinal: 0 }])).get("m1"),
    ).toMatchObject({ message: { parts: [{ text: "[removed]" }] } });
  });

  it("缓存至多 8 代：最久没读的先出，出了缓存的从 R2 重读", async () => {
    const store = new R2ArchiveStore(env.BOT_ARCHIVE, () => "owner-lru");
    for (let generation = 1; generation <= 9; generation += 1) {
      await store.writeGeneration("b1", generation, [row(`m${String(generation)}`, "v1")]);
    }
    // 第 1 代已被挤出缓存：背后改 R2 后读到新值；第 9 代仍在缓存：读到旧值
    const behind = new R2ArchiveStore(env.BOT_ARCHIVE, () => "owner-lru");
    await behind.writeGeneration("b1", 1, [row("m1", "v2")]);
    await behind.writeGeneration("b1", 9, [row("m9", "v2")]);
    expect((await store.readGeneration("b1", 1))?.[0]?.message).toMatchObject({
      parts: [{ text: "v2" }],
    });
    expect((await store.readGeneration("b1", 9))?.[0]?.message).toMatchObject({
      parts: [{ text: "v1" }],
    });
  });

  it("删 bot 只删它的前缀；删所有者删全部；都幂等", async () => {
    const store = new R2ArchiveStore(env.BOT_ARCHIVE, () => "owner-delete");
    await store.writeGeneration("b1", 1, [row("m1", "one")]);
    await store.writeGeneration("b1", 2, [row("m2", "two")]);
    await store.writeGeneration("b2", 1, [row("m3", "three")]);
    await store.deleteBot("b1");
    await store.deleteBot("b1");
    expect(await keys("owners/owner-delete/")).toEqual([
      "owners/owner-delete/bots/b2/archive/1.json.gz",
    ]);
    expect(await store.readGeneration("b1", 1)).toBeNull();
    await store.deleteOwner();
    await store.deleteOwner();
    expect(await keys("owners/owner-delete/")).toEqual([]);
  });
});
