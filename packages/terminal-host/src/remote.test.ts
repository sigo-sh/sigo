import { describe, expect, it } from "vitest";

import { TERMINAL_HISTORY_PAGE_MAX } from "./contract.ts";
import {
  encodeRemoteRecord,
  MAX_REMOTE_RECORD,
  RemoteRecordError,
  RemoteRecordReader,
  remoteHostRequestSchema,
} from "./remote.ts";

const id = "6f1d4a8e-6c3b-4f5e-9a0b-2d7c1e9f4a33";

describe("远程记录（SIGO-189）", () => {
  it("帧与 JSON 消息编码后任意切分都能按序还原，帧字节原样", () => {
    const frame = Uint8Array.from([1, 2, 0, 255, 7, 9]).buffer;
    const bytes = [
      encodeRemoteRecord({
        kind: "hello",
        protocol: 2,
        host: {
          version: "0.1.0",
          ghostty: { version: "1", commit: "c", libVersion: "1", optimize: "ReleaseFast" },
        },
      }),
      encodeRemoteRecord({ kind: "frame", id, frame }),
      encodeRemoteRecord({ kind: "end", id, reason: "closed" }),
    ];
    const joined = new Uint8Array(bytes.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of bytes) {
      joined.set(part, offset);
      offset += part.length;
    }
    for (let cut = 1; cut < joined.length; cut++) {
      const reader = new RemoteRecordReader();
      const messages = [...reader.push(joined.slice(0, cut)), ...reader.push(joined.slice(cut))];
      expect(messages.map((message) => (message as { kind: string }).kind)).toEqual([
        "hello",
        "frame",
        "end",
      ]);
      const decoded = messages[1] as { id: string; frame: ArrayBuffer };
      expect(decoded.id).toBe(id);
      expect([...new Uint8Array(decoded.frame)]).toEqual([1, 2, 0, 255, 7, 9]);
      expect(messages[2]).toEqual({ kind: "end", id, reason: "closed" });
    }
  });

  it("超过上限的记录长度直接报错，不继续解析", () => {
    const reader = new RemoteRecordReader();
    const header = new Uint8Array(5);
    new DataView(header.buffer).setUint32(0, MAX_REMOTE_RECORD + 1, true);
    expect(() => reader.push(header)).toThrow(RemoteRecordError);
  });

  it("远端请求经 JSON 搬运：输入是 base64 文本，ArrayBuffer 不收；历史页有上限", () => {
    expect(remoteHostRequestSchema.safeParse({ kind: "ready", id, received: 10 }).success).toBe(
      true,
    );
    expect(
      remoteHostRequestSchema.safeParse({ kind: "subscribe", id, coreId: "c", address: "t1" })
        .success,
    ).toBe(true);
    expect(
      remoteHostRequestSchema.safeParse({ kind: "input", id, seq: 1, data: "aGk=" }).success,
    ).toBe(true);
    expect(
      remoteHostRequestSchema.safeParse({ kind: "input", id, seq: 1, data: new ArrayBuffer(2) })
        .success,
    ).toBe(false);
    const page = { kind: "history", id, first: 0 };
    expect(
      remoteHostRequestSchema.safeParse({ ...page, count: TERMINAL_HISTORY_PAGE_MAX }).success,
    ).toBe(true);
    expect(
      remoteHostRequestSchema.safeParse({ ...page, count: TERMINAL_HISTORY_PAGE_MAX + 1 }).success,
    ).toBe(false);
  });
});
