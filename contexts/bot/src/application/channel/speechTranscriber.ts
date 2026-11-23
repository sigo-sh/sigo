/**
 * 语音转写端口（ADR-0306 §10，SIGLA-2474）：所有者的 Telegram 语音（OGG/Opus 字节，只在内存里过、不落盘）→ 文字。生产实现是 Workers AI
 * （`WorkersAiSpeechTranscriber`），集成测换假实现。结局三种，调用方据此回提示、不起 Run：
 * - `transcribed`：非空转写稿；
 * - `empty`：听不出字（静音 / 噪声）；
 * - `failed`：推理出错 / 回包读不懂 / 本环境没配。
 */
export type SpeechTranscription =
  | { readonly kind: "transcribed"; readonly text: string }
  | { readonly kind: "empty" }
  | { readonly kind: "failed" };

export interface SpeechTranscriber {
  transcribe(audio: Uint8Array): Promise<SpeechTranscription>;
}
