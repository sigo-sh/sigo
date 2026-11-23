/**
 * base64 文本流 → 字节流（SIGLA-2203）：容器里读文件只走 `exec`，25 MB 文件不能整块搬进 Worker 内存，容器侧用 python 按 3 的倍数
 * 分块 base64 到 stdout（每块独立、无 padding），这里按 4 字符组解码边收边发。
 */
export function decodeBase64Stream(stream: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          if (pending !== "") controller.enqueue(decodeChunk(pending));
          controller.close();
          return;
        }
        pending += decoder.decode(value, { stream: true });
        const usable = pending.length - (pending.length % 4);
        if (usable === 0) continue;
        const text = pending.slice(0, usable);
        pending = pending.slice(usable);
        controller.enqueue(decodeChunk(text));
        return;
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

function decodeChunk(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
