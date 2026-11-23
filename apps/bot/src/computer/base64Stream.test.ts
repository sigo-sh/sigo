import { describe, expect, it } from "vitest";

import { decodeBase64Stream } from "./base64Stream";

function streamOf(chunks: readonly string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function decode(chunks: readonly string[]): Promise<string> {
  const bytes = await new Response(decodeBase64Stream(streamOf(chunks))).arrayBuffer();
  return new TextDecoder().decode(new Uint8Array(bytes));
}

describe("decodeBase64Stream（产物导出的字节流）", () => {
  it("整块 base64 → 原字节", async () => {
    const text = "PNGDATA\u0000binary";
    expect(await decode([btoa(text)])).toBe(text);
  });

  it("按 4 字符组跨块切开也解得对（容器 stdout 分块不保证对齐）", async () => {
    const text = "a".repeat(3 * 1024) + "tail";
    const base64 = btoa(String.fromCharCode(...new TextEncoder().encode(text)));
    const chunks: string[] = [];
    for (let index = 0; index < base64.length; index += 7) {
      chunks.push(base64.slice(index, index + 7));
    }
    expect(await decode(chunks)).toBe(text);
  });

  it("空流 → 空字节", async () => {
    expect(await decode([])).toBe("");
  });
});
