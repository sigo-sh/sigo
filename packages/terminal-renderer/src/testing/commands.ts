// 浏览器测试的服务端命令（在 Node 里跑，vitest.config.ts 登记）：用终端 Host 的原生差分器把一段 VT 字节流
// 录成差分帧序列交给浏览器。帧来自真实的 libghostty-vt + 差分编码（与桌面 Host 同一个 .node），不手搓。
import { loadTerminalHost } from "@sigo/terminal-host/node";
import type { BrowserCommand } from "vitest/node";

/** 一批写入后取出的差分帧（base64），或拿不到原生模块的原因。 */
export type RecordedFrames =
  | { readonly kind: "recorded"; readonly batches: readonly (readonly string[])[] }
  | { readonly kind: "unavailable"; readonly reason: string };

/**
 * 按顺序把每段 VT 文本写进 cols×rows 的原生差分器，每段写完取一次帧。返回每段对应的一批帧。
 * 第一批以尺寸帧 + 整屏快照开头（Host 订阅的首帧形状）。
 */
export const recordScreenFrames: BrowserCommand<
  [chunks: readonly string[], cols: number, rows: number],
  RecordedFrames
> = (_context, chunks, cols, rows) => {
  const host = loadTerminalHost();
  if (host.kind !== "loaded") return { kind: "unavailable", reason: host.reason };
  const differ = host.native.createScreenDiffer(cols, rows);
  const encoder = new TextEncoder();
  const batches = chunks.map((chunk) => {
    differ.write(encoder.encode(chunk));
    return differ.frames().map((frame) => Buffer.from(frame).toString("base64"));
  });
  return { kind: "recorded", batches };
};
