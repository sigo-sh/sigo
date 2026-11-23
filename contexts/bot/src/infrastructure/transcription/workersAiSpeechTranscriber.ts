import { z } from "zod";

import type {
  SpeechTranscriber,
  SpeechTranscription,
} from "../../application/channel/speechTranscriber";

// Workers AI 语音转写适配器（ADR-0306 §10，SIGLA-2474）。模型选型见 SIGLA-2474 spike（贴在 SIGLA-2466）：
// whisper-large-v3-turbo，中英自动识别语种，带一段交易术语提示（`initial_prompt`）把币名 / 杠杆 / 止损认得更准。
// 判官：https://developers.cloudflare.com/workers-ai/models/whisper-large-v3-turbo/
// - 输入 `audio` = 音频字节的 base64（Telegram 语音是 OGG/Opus，模型直接收）；
// - 回包顶层 `text` 是整段转写稿（实测：文档把它画在 `transcription_info` 下，实际在顶层）。

export const WORKERS_AI_SPEECH_MODEL = "@cf/openai/whisper-large-v3-turbo";

/**
 * 交易术语提示：只偏置识别（币名 / 下单术语的写法），不是指令。中英混排——所有者常在中文里夹英文币名。简体写法顺带把中文转写稿偏向简体。
 */
export const TRADING_SPEECH_PROMPT =
  // eslint-disable-next-line no-restricted-syntax -- 给 ASR 模型的识别提示（中文币名 / 术语的写法），不是用户可见文案
  "Crypto trading: Bitcoin BTC, Ethereum ETH, Solana SOL, HYPE, Dogecoin, 比特币, 以太坊, 杠杆, 止损, 止盈, 多单, 空单, 强平, 保证金, 资金费率, stop loss, take profit, leverage, PnL.";

/** `env.AI` 的结构子集（只用到 whisper-large-v3-turbo 这一种调用）：包里不依赖 workers-types。 */
export interface WorkersAiSpeechRunner {
  run(
    model: typeof WORKERS_AI_SPEECH_MODEL,
    inputs: { audio: string; initial_prompt?: string },
  ): Promise<unknown>;
}

const OutputSchema = z.looseObject({ text: z.string() });

export class WorkersAiSpeechTranscriber implements SpeechTranscriber {
  private readonly ai: WorkersAiSpeechRunner;

  constructor(ai: WorkersAiSpeechRunner) {
    this.ai = ai;
  }

  async transcribe(audio: Uint8Array): Promise<SpeechTranscription> {
    let output: unknown;
    try {
      output = await this.ai.run(WORKERS_AI_SPEECH_MODEL, {
        audio: toBase64(audio),
        initial_prompt: TRADING_SPEECH_PROMPT,
      });
    } catch {
      return { kind: "failed" };
    }
    const parsed = OutputSchema.safeParse(output);
    if (!parsed.success) return { kind: "failed" };
    const text = parsed.data.text.trim();
    return text === "" ? { kind: "empty" } : { kind: "transcribed", text };
  }
}

/** 标准 base64；分块拼二进制串，几 MB 的音频也不会把 `String.fromCharCode(...)` 的实参撑爆栈。 */
function toBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + CHUNK));
  }
  return btoa(binary);
}
