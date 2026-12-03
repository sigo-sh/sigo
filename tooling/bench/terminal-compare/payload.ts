// 吞吐基准的固定载荷生成（SIGO-318）：确定性写出含 SGR 颜色与中日韩字符的文本文件，
// 并提供末尾高对比度结束色块序列，供 ScreenCaptureKit 精确判定最后一屏已上屏。
import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";

/** 默认彩色 + 中日韩吞吐载荷体积（50 MiB）。 */
export const DEFAULT_CJK_SGR_BYTES = 50 * 1024 * 1024;

/** 结束标记的高对比度签名色（纯亮绿青，避免与常规代码/日志配色冲突）。 */
export const END_MARKER_RGB = { r: 0, g: 255, b: 128 } as const;

export interface PayloadMeta {
  readonly path: string;
  readonly bytes: number;
  readonly lines: number;
}

const SGR_PREFIXES = [
  "\x1b[1;38;2;240;140;80m",
  "\x1b[38;2;120;180;255m",
  "\x1b[38;2;220;160;240m",
  "\x1b[38;2;245;210;100m",
  "\x1b[4;38;2;190;190;205m",
  "\x1b[38;5;208m",
  "\x1b[38;5;141m",
  "\x1b[38;5;75m",
] as const;

const CJK_SNIPPETS = [
  "终端渲染吞吐基准测试：解析与字形光栅管线压测",
  "日本語のレンダリング速度とフレーム遅延を計測する",
  "한국어 터미널 출력 처리량과 색상 렌더링 성능 측정",
  "混合ASCII_2026-12-03/path/to/terminal-renderer.rs:142",
] as const;

/** 末尾结束标记：多行满宽签名背景色块，供屏幕采集端稳定识别最后一屏上屏。 */
export function endMarkerSequence(rows = 6, cols = 80): string {
  const { r, g, b } = END_MARKER_RGB;
  const bar = `\x1b[48;2;${r};${g};${b}m${" ".repeat(cols)}\x1b[0m\n`;
  return `\x1b[0m${bar.repeat(rows)}`;
}

/** 构造单行载荷文本（不含结束标记签名色）。 */
function buildLine(index: number): string {
  const p1 = SGR_PREFIXES[index % SGR_PREFIXES.length] ?? SGR_PREFIXES[0];
  const p2 = SGR_PREFIXES[(index + 3) % SGR_PREFIXES.length] ?? SGR_PREFIXES[1];
  const snippet = CJK_SNIPPETS[index % CJK_SNIPPETS.length] ?? CJK_SNIPPETS[0];
  const tag = String(index).padStart(7, "0");
  return `${p1}[${tag}]\x1b[0m ${p2}${snippet}\x1b[0m status=ok latency=${(index % 97) + 1}ms\n`;
}

/** 确定性写出至少 targetBytes 字节的 SGR + 中日韩载荷文件。 */
export async function writeSgrCjkPayload(
  filePath: string,
  targetBytes: number = DEFAULT_CJK_SGR_BYTES,
): Promise<PayloadMeta> {
  await mkdir(dirname(filePath), { recursive: true });
  const stream = createWriteStream(filePath);
  const chunkLines = 512;
  let bytes = 0;
  let lines = 0;

  try {
    while (bytes < targetBytes) {
      let chunk = "";
      for (let i = 0; i < chunkLines && bytes + Buffer.byteLength(chunk) < targetBytes; i += 1) {
        chunk += buildLine(lines);
        lines += 1;
      }
      const buf = Buffer.from(chunk, "utf8");
      bytes += buf.byteLength;
      if (!stream.write(buf)) {
        await new Promise<void>((resolve, reject) => {
          const onDrain = () => {
            stream.off("error", onError);
            resolve();
          };
          const onError = (err: Error) => {
            stream.off("drain", onDrain);
            reject(err);
          };
          stream.once("drain", onDrain);
          stream.once("error", onError);
        });
      }
    }
    await new Promise<void>((resolve, reject) => {
      stream.once("error", reject);
      stream.end(resolve);
    });
  } catch (error) {
    stream.destroy();
    throw error;
  }

  return { path: filePath, bytes, lines };
}
