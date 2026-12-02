/** 逐条读取隧道桥接记录。限制以 UTF-8 字节计，拒绝截断和超长记录。 */
export async function* readRelayJsonLines(
  chunks: AsyncIterable<Uint8Array>,
  maxBytes: number,
): AsyncGenerator {
  const record = new Uint8Array(maxBytes);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0;
  for await (const chunk of chunks) {
    let start = 0;
    while (start < chunk.length) {
      const newline = chunk.indexOf(10, start);
      const end = newline === -1 ? chunk.length : newline;
      if (length + end - start > maxBytes) throw new Error("Relay record exceeds limit.");
      record.set(chunk.subarray(start, end), length);
      length += end - start;
      if (newline === -1) break;
      const value: unknown = JSON.parse(decoder.decode(record.subarray(0, length)));
      yield value;
      length = 0;
      start = newline + 1;
    }
  }
  if (length) throw new Error("Incomplete relay record.");
}
