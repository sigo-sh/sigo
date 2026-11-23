// 归档段的编解码（ADR-0279 §6，SIGLA-2296）：gzip 的 NDJSON，一行一条 `GroupArchivedMessage`，按 seq 升序。
// 只用 Web 标准的 `CompressionStream` / `DecompressionStream`（Workers 与 Node 都有），不依赖运行时专有 API。
import type { GroupArchivedMessage } from "../../domain/group/groupArchive";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function pipe(bytes: Uint8Array, transform: CompressionStream | DecompressionStream) {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** 记录 → gzip NDJSON 字节。 */
export async function encodeGroupArchiveSegment(
  records: readonly GroupArchivedMessage[],
): Promise<Uint8Array> {
  const text = records.map((record) => JSON.stringify(record)).join("\n") + "\n";
  return pipe(encoder.encode(text), new CompressionStream("gzip"));
}

/** gzip NDJSON 字节 → 记录（空行跳过）。 */
export async function decodeGroupArchiveSegment(
  bytes: Uint8Array,
): Promise<GroupArchivedMessage[]> {
  const text = decoder.decode(await pipe(bytes, new DecompressionStream("gzip")));
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as GroupArchivedMessage);
}
