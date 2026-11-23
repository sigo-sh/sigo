import { describe, expect, it } from "vitest";

import {
  WORKERS_AI_SPEECH_MODEL,
  WorkersAiSpeechTranscriber,
  type WorkersAiSpeechRunner,
} from "./workersAiSpeechTranscriber";

function runner(reply: () => Promise<unknown>) {
  const calls: { model: string; inputs: Record<string, unknown> }[] = [];
  const run: WorkersAiSpeechRunner = {
    run: async (model, inputs) => {
      calls.push({ model, inputs: { ...inputs } });
      return reply();
    },
  };
  return { run, calls };
}

const AUDIO = new TextEncoder().encode("OggS fake opus bytes");

describe("WorkersAiSpeechTranscriber", () => {
  it("音频按 base64 交给 whisper-large-v3-turbo，带交易术语提示；回包 text 去首尾空白即转写稿", async () => {
    const { run, calls } = runner(async () => ({
      text: "  Open a long on Bitcoin with 10x leverage.  ",
      transcription_info: { language: "en" },
    }));

    const result = await new WorkersAiSpeechTranscriber(run).transcribe(AUDIO);

    expect(result).toEqual({
      kind: "transcribed",
      text: "Open a long on Bitcoin with 10x leverage.",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.model).toBe(WORKERS_AI_SPEECH_MODEL);
    expect(calls[0]?.model).toBe("@cf/openai/whisper-large-v3-turbo");
    expect(atob(String(calls[0]?.inputs["audio"]))).toBe("OggS fake opus bytes");
    expect(String(calls[0]?.inputs["initial_prompt"])).toContain("止损");
  });

  it("听不出字（空 / 只有空白）→ empty", async () => {
    const { run } = runner(async () => ({ text: "   " }));
    expect(await new WorkersAiSpeechTranscriber(run).transcribe(AUDIO)).toEqual({ kind: "empty" });
  });

  it("推理抛错 / 回包读不懂 → failed（不抛）", async () => {
    const thrown = runner(async () => {
      throw new Error("3010: Invalid or incomplete input for the model");
    });
    expect(await new WorkersAiSpeechTranscriber(thrown.run).transcribe(AUDIO)).toEqual({
      kind: "failed",
    });
    const odd = runner(async () => ({ result: { transcript: "hi" } }));
    expect(await new WorkersAiSpeechTranscriber(odd.run).transcribe(AUDIO)).toEqual({
      kind: "failed",
    });
  });

  it("大段音频分块编码不爆栈：几百 KB 字节原样往返", async () => {
    // 超过单次 String.fromCharCode(...) 实参上限（约 6.5 万）几倍
    const big = new Uint8Array(300_000);
    for (let index = 0; index < big.length; index += 1) big[index] = index % 251;
    const { run, calls } = runner(async () => ({ text: "ok" }));
    await new WorkersAiSpeechTranscriber(run).transcribe(big);
    const binary = atob(String(calls[0]?.inputs["audio"]));
    expect(binary.length).toBe(big.length);
    expect([binary.charCodeAt(0), binary.charCodeAt(250), binary.charCodeAt(299_999)]).toEqual([
      0,
      250,
      299_999 % 251,
    ]);
  });
});
