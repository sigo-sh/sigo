// CJK 感知的 token 估算（ADR-0242 §6，SIGLA-2006；ADR-0327 §1「定义 token 估算」）：核心的上下文预算、压缩与 routines 的 Routine 视图共用同一份。
// 系数是 SIGLA-1968 的三类拟合：CJK（含全角标点）0.58、ASCII 字母 0.15、其余（数字 / 符号 / 空白）0.6 每码点，线程级误差 −4.8% 到 0%，偏低估；
// token 数不是金融值，用整数「百分之一 token」累加，最后向上取整一次（宁高勿低）。

// CJK 部首到统一汉字（含全角空格与中文标点 U+3000–303F）、兼容汉字、全角符号。用 RegExp 构造器写转义，免得格式化器把转义还原成原字符。
const CJK = new RegExp("[\\u2E80-\\u9FFF\\uF900-\\uFAFF\\uFF00-\\uFFEF]");
const ALPHA = /[A-Za-z]/;

/** 一个码点的估算权重，单位 1/100 token。 */
function charWeight(char: string): number {
  if (CJK.test(char)) return 58;
  if (ALPHA.test(char)) return 15;
  return 60;
}

export function textWeight(text: string): number {
  let weight = 0;
  for (const char of text) weight += charWeight(char);
  return weight;
}

/** 1/100 token → token，向上取整。 */
export function toTokens(weight: number): number {
  return Math.trunc((weight + 99) / 100);
}

/** CJK 感知的 token 估算（按 Unicode 码点）。 */
export function estimateTokens(text: string): number {
  return toTokens(textWeight(text));
}

/** 线程消息的最小结构（Think / AI SDK 的 UIMessage 同形）。 */
export interface EstimableMessage {
  readonly parts: readonly EstimablePart[];
}

export interface EstimablePart {
  readonly type: string;
  readonly text?: string;
  readonly input?: unknown;
  readonly output?: unknown;
  readonly errorText?: string;
}

export function valueText(value: unknown): string {
  if (value === undefined) return "";
  return typeof value === "string" ? value : (JSON.stringify(value) ?? "");
}

function partText(part: EstimablePart): string {
  if (part.type === "text" || part.type === "reasoning") return part.text ?? "";
  if (part.type.startsWith("tool-") || part.type === "dynamic-tool") {
    return valueText(part.input) + valueText(part.output) + (part.errorText ?? "");
  }
  // step-start、data-*（附件元数据）、source 等不进模型输入
  return "";
}

/** 一段线程投影（实际要发给模型的消息）的估算：文字、reasoning、tool 入参 / 输出 / 错误。 */
export function estimateThreadTokens(messages: readonly EstimableMessage[]): number {
  let weight = 0;
  for (const message of messages) {
    for (const part of message.parts) weight += textWeight(partText(part));
  }
  return toTokens(weight);
}
