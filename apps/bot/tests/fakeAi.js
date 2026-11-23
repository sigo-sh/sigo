// cloudflare:test 用的 Workers AI 替身（SIGLA-2474）：只实现语音转写那一种调用（`env.AI.run("@cf/openai/whisper-large-v3-turbo", { audio })`），
// 按 Workers AI 的回包形状回 `{ text }`。「音频」是 Telegram 替身造的语音（`@sigla/bot/testing` 的 `fakeTelegramVoice`）：base64 解开后
// = `SIGLA-FAKE-VOICE\n` + 一行 JSON——`{ transcript }` 回这段文字，`{ fail: true }` 抛错（模拟推理失败）。别的模型 / 别的音频一律抛错。
// 经 vitest 配置的 service binding `AI`（RPC 入口 `FakeAi`）接到 bot；部署走真 `ai` 绑定。
import { WorkerEntrypoint } from "cloudflare:workers";

const PREFIX = "SIGLA-FAKE-VOICE\n";

let calls = [];

export class FakeAi extends WorkerEntrypoint {
  async run(model, inputs) {
    calls.push({ model, initialPrompt: inputs?.initial_prompt ?? null });
    if (model !== "@cf/openai/whisper-large-v3-turbo")
      throw new Error(`5007: No such model ${model}`);
    const binary = atob(String(inputs?.audio ?? ""));
    const text = new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
    if (!text.startsWith(PREFIX))
      throw new Error("3010: Invalid or incomplete input for the model");
    const payload = JSON.parse(text.slice(PREFIX.length));
    if (payload.fail === true) throw new Error("3040: Capacity temporarily exceeded");
    return {
      text: payload.transcript,
      word_count: payload.transcript.split(/\s+/).filter(Boolean).length,
      transcription_info: { language: "en", duration: 4 },
      segments: [],
    };
  }

  /** 测试读回收到的调用（只记模型与提示，不记音频）。 */
  calls() {
    return calls;
  }

  reset() {
    calls = [];
  }
}
