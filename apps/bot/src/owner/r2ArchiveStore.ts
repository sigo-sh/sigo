// 冷归档正文的 R2 实现（SIG-138，ADR-0328 §1 §3）：每代一个 gzip 对象 `owners/<ownerId>/bots/<botId>/archive/<generation>.json.gz`，
// 内容是本代根 → 叶的消息（附件已水合）。键由 `(botId, generation)` 决定，重放覆盖同一对象（幂等）。
//
// DO 内存里按 `(botId, generation)` 缓存最近 {@link CACHE_GENERATIONS} 代的解码结果：对象只在留存清除时被改写，改写走同一个实例并
// 失效缓存；驱逐即丢，无一致性问题。

import { gunzipSync, gzipSync, strFromU8, strToU8 } from "fflate";
import { z } from "zod";

import type { ArchivedMessage, ArchiveLocation, ArchiveStore } from "@sigla/bot/server";

/** 内存缓存的代数上限。 */
const CACHE_GENERATIONS = 8;
/** R2 `list` 一页至多 1000 个键；`delete` 一次至多 1000 个。 */
const LIST_PAGE = 1000;

const ArchivedMessageSchema = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  role: z.string(),
  recordedAt: z.string(),
  contentHash: z.string().nullable(),
  message: z.unknown(),
});
const GenerationBodySchema = z.object({
  v: z.literal(1),
  messages: z.array(ArchivedMessageSchema),
});

export class R2ArchiveStore implements ArchiveStore {
  private readonly bucket: R2Bucket;
  private readonly ownerId: () => string;
  /** 插入序即近用序（读命中时挪到末尾）。 */
  private readonly cache = new Map<string, readonly ArchivedMessage[]>();

  constructor(bucket: R2Bucket, ownerId: () => string) {
    this.bucket = bucket;
    this.ownerId = ownerId;
  }

  async writeGeneration(
    botId: string,
    generation: number,
    messages: readonly ArchivedMessage[],
  ): Promise<void> {
    await this.put(botId, generation, messages);
  }

  async readGeneration(
    botId: string,
    generation: number,
  ): Promise<readonly ArchivedMessage[] | null> {
    const key = this.key(botId, generation);
    const cached = this.cache.get(key);
    if (cached !== undefined) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      return cached;
    }
    const object = await this.bucket.get(key);
    if (object === null) return null;
    const body = GenerationBodySchema.parse(
      JSON.parse(strFromU8(gunzipSync(new Uint8Array(await object.arrayBuffer())))),
    );
    this.remember(key, body.messages);
    return body.messages;
  }

  async messagesAt(
    botId: string,
    locations: readonly ArchiveLocation[],
  ): Promise<Map<string, ArchivedMessage>> {
    const out = new Map<string, ArchivedMessage>();
    const generations = [...new Set(locations.map((location) => location.generation))];
    for (const generation of generations) {
      let messages: readonly ArchivedMessage[] | null;
      try {
        messages = await this.readGeneration(botId, generation);
      } catch (error) {
        // 一代对象坏了（解压 / 形状不对）只丢这一代的消息，不拖垮整个 bot 的翻页与回读；留痕不含内容
        console.error(
          JSON.stringify({
            event: "archive_generation_unreadable",
            error: error instanceof Error ? error.name : "unknown",
          }),
        );
        continue;
      }
      if (messages === null) continue;
      for (const location of locations) {
        if (location.generation !== generation) continue;
        const message = messages[location.ordinal];
        // 序号与 id 双重核对：对象与索引不一致时宁可漏一条，也不错配正文
        if (message?.id === location.messageId) out.set(location.messageId, message);
      }
    }
    return out;
  }

  async rewriteGeneration(
    botId: string,
    generation: number,
    messages: readonly ArchivedMessage[],
  ): Promise<void> {
    this.cache.delete(this.key(botId, generation));
    await this.put(botId, generation, messages);
  }

  async deleteBot(botId: string): Promise<void> {
    await this.deletePrefix(this.botPrefix(botId));
    // 删完再清缓存：删的途中有读把旧内容填回缓存也一并清掉
    for (const key of this.cache.keys()) {
      if (key.startsWith(this.botPrefix(botId))) this.cache.delete(key);
    }
  }

  async deleteOwner(): Promise<void> {
    await this.deletePrefix(`owners/${this.ownerId()}/`);
    this.cache.clear();
  }

  private async put(
    botId: string,
    generation: number,
    messages: readonly ArchivedMessage[],
  ): Promise<void> {
    const key = this.key(botId, generation);
    const body = gzipSync(strToU8(JSON.stringify({ v: 1, messages })));
    await this.bucket.put(key, body, {
      // 不标 contentEncoding：对象就是 gzip 字节本身，读方自己解压（免得哪条 HTTP 路径替我们解了）
      httpMetadata: { contentType: "application/gzip" },
    });
    this.remember(key, messages);
  }

  private remember(key: string, messages: readonly ArchivedMessage[]): void {
    this.cache.delete(key);
    this.cache.set(key, messages);
    while (this.cache.size > CACHE_GENERATIONS) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  private async deletePrefix(prefix: string): Promise<void> {
    let cursor: string | undefined;
    do {
      const page = await this.bucket.list({
        prefix,
        limit: LIST_PAGE,
        ...(cursor === undefined ? {} : { cursor }),
      });
      if (page.objects.length > 0) await this.bucket.delete(page.objects.map((o) => o.key));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor !== undefined);
  }

  private botPrefix(botId: string): string {
    return `owners/${this.ownerId()}/bots/${botId}/archive/`;
  }

  private key(botId: string, generation: number): string {
    return `${this.botPrefix(botId)}${String(generation)}.json.gz`;
  }
}
