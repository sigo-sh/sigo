import { describe, expect, it } from "vitest";

import type { ComputerOutputChunk } from "@sigla/execution-target/server";

import { ComputerLiveRelay } from "./liveOutput";

function collect() {
  const frames: ComputerOutputChunk[] = [];
  const errors: unknown[] = [];
  return {
    frames,
    errors,
    send: (chunk: ComputerOutputChunk) => {
      frames.push(chunk);
      return Promise.resolve();
    },
    onError: (error: unknown) => {
      errors.push(error);
    },
  };
}

describe("ComputerLiveRelay", () => {
  it("按窗口合并；close 发掉剩余并等完，seq 从 0 递增", async () => {
    const sink = collect();
    const relay = new ComputerLiveRelay("c1", { intervalMs: 1_000, ...sink });
    relay.push("a");
    relay.push("b");
    expect(sink.frames).toEqual([]);
    await relay.close();
    expect(sink.frames).toEqual([{ toolCallId: "c1", seq: 0, chunk: "ab" }]);
  });

  it("窗口到点自动发；之后的输出起新帧", async () => {
    const sink = collect();
    const relay = new ComputerLiveRelay("c1", { intervalMs: 0, ...sink });
    relay.push("one");
    await new Promise((resolve) => setTimeout(resolve, 5));
    relay.push("two");
    await relay.close();
    expect(sink.frames.map((frame) => frame.chunk)).toEqual(["one", "two"]);
    expect(sink.frames.map((frame) => frame.seq)).toEqual([0, 1]);
  });

  it("只发尾部：单帧受 maxFrameChars 限制，待发缓冲受 maxPendingChars 限制", async () => {
    const sink = collect();
    const relay = new ComputerLiveRelay("c1", {
      intervalMs: 1_000,
      maxFrameChars: 4,
      maxPendingChars: 6,
      ...sink,
    });
    relay.push("abcdef");
    relay.push("ghij");
    await relay.close();
    expect(sink.frames).toEqual([{ toolCallId: "c1", seq: 0, chunk: "ghij" }]);
  });

  it("发送失败只回调 onError，不抛、不影响后续帧", async () => {
    const frames: ComputerOutputChunk[] = [];
    const errors: unknown[] = [];
    const relay = new ComputerLiveRelay("c1", {
      intervalMs: 1_000,
      send: (frame) => {
        if (frame.seq === 0) return Promise.reject(new Error("boom"));
        frames.push(frame);
        return Promise.resolve();
      },
      onError: (error) => errors.push(error),
    });
    relay.push("a");
    await relay.close();
    relay.push("b");
    await relay.close();
    expect(errors).toHaveLength(1);
    expect(frames.map((frame) => [frame.seq, frame.chunk])).toEqual([[1, "b"]]);
  });
});
