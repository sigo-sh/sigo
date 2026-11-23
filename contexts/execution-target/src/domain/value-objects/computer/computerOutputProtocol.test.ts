import { describe, expect, it } from "vitest";

import { computerOutputFrameOf, decodeComputerOutputFrame } from "./computerOutputProtocol";

describe("云电脑实时输出帧（sigla_computer_output）", () => {
  it("合法帧：type + toolCallId + seq + chunk", () => {
    const frame = computerOutputFrameOf({ toolCallId: "c1", seq: 3, chunk: "line\n" });
    expect(frame).toEqual({
      type: "sigla_computer_output",
      toolCallId: "c1",
      seq: 3,
      chunk: "line\n",
    });
    expect(decodeComputerOutputFrame(frame)).toEqual(frame);
  });

  it("坏形状一律 null（不认识的 type / 缺字段 / seq 非整数 / 空 chunk）", () => {
    for (const value of [
      null,
      "sigla_computer_output",
      { type: "sigla_thread_delta", toolCallId: "c1", seq: 0, chunk: "x" },
      { type: "sigla_computer_output", toolCallId: "", seq: 0, chunk: "x" },
      { type: "sigla_computer_output", toolCallId: "c1", seq: -1, chunk: "x" },
      { type: "sigla_computer_output", toolCallId: "c1", seq: 0.5, chunk: "x" },
      { type: "sigla_computer_output", toolCallId: "c1", seq: 0, chunk: "" },
      { type: "sigla_computer_output", toolCallId: "c1", seq: 0 },
    ]) {
      expect(decodeComputerOutputFrame(value)).toBeNull();
    }
  });
});
