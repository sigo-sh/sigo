import { describe, expect, it } from "vitest";

import { COMPUTER_LIVE_TAIL_MAX_CHARS } from "../../domain/value-objects/computer/computerOutputProtocol";
import { EXECUTION_TARGET_SIDE_FRAMES, sideStateFor } from "./threadSideState";

// 执行端旁路帧（SIG-234 从核心线程 store 迁来）：按线程键挂的短期状态。

const output = EXECUTION_TARGET_SIDE_FRAMES.find((frame) => frame.type === "sigla_computer_output");

function push(thread: object, toolCallId: string, seq: number, chunk: string) {
  output?.handle({ type: "sigla_computer_output", toolCallId, seq, chunk }, thread);
}

describe("云电脑实时尾部输出（SIGLA-2197）", () => {
  it("按 toolCallId 累积；重复 / 迟到的 seq 丢掉", () => {
    const thread = {};
    push(thread, "c1", 0, "a");
    push(thread, "c1", 1, "b");
    const tails = () => sideStateFor(thread).getState().computerTails;
    expect(tails()["c1"]).toEqual({ text: "ab", seq: 1 });
    push(thread, "c1", 1, "dup");
    push(thread, "c1", 0, "late");
    expect(tails()["c1"]?.text).toBe("ab");
    push(thread, "c2", 0, "other");
    expect(tails()["c2"]?.text).toBe("other");
  });

  it("只留尾部上限（长命令不会把内存撑大）", () => {
    const thread = {};
    push(thread, "c1", 0, "x".repeat(20_000));
    const tail = sideStateFor(thread).getState().computerTails["c1"];
    expect(tail?.text).toHaveLength(COMPUTER_LIVE_TAIL_MAX_CHARS);
    expect(tail?.text.endsWith("x")).toBe(true);
  });

  it("不同线程键各自独立", () => {
    const a = {};
    const b = {};
    push(a, "c1", 0, "a");
    expect(sideStateFor(b).getState().computerTails).toEqual({});
  });
});
