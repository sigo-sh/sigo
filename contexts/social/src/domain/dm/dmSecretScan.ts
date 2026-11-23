// 私信密钥扫描（ADR-0252 §7，SIGLA-2146）：服务端只拦强证据，客户端对相似模式只提示。
// 强证据 = BIP39 校验和通过的 12 / 24 词助记词、`0x` + 64 hex 私钥；其余只是「看起来像」。
// 两壳共用同一份判定，公式住在 domain，不在 UI 里各写一遍。

import { validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english";

export type DmSecretKind = "mnemonic" | "private_key";

/**
 * `block` = 服务端会拒收、客户端发送前必须拦下；`hint` = 只提示，不拦。
 */
export type DmSecretSeverity = "block" | "hint";

export interface DmSecretFinding {
  readonly kind: DmSecretKind;
  readonly severity: DmSecretSeverity;
}

const ENGLISH_WORDS: ReadonlySet<string> = new Set(wordlist);
const MNEMONIC_LENGTHS = [12, 24] as const;

/** 私钥强证据：独立 token 的 0x + 恰好 64 个 hex。前后不能粘着别的字母数字。 */
const PRIVATE_KEY_STRONG = /(?<![0-9a-z])0x[0-9a-f]{64}(?![0-9a-z])/i;
/** 像私钥但长度不对（截断 / 多敲 / 漏了 0x）：只提示。 */
const PRIVATE_KEY_SHAPE =
  /(?<![0-9a-z])(?:0x[0-9a-f]{48,63}|0x[0-9a-f]{65,80}|[0-9a-f]{64})(?![0-9a-z])/i;

/** 每段连续的字母（小写化），BIP39 词表只含 a-z。 */
function wordRuns(text: string): string[][] {
  const runs: string[][] = [];
  let current: string[] = [];
  for (const match of text.toLowerCase().matchAll(/[a-z]+/g)) {
    const word = match[0];
    if (ENGLISH_WORDS.has(word)) {
      current.push(word);
      continue;
    }
    if (current.length > 0) runs.push(current);
    current = [];
  }
  if (current.length > 0) runs.push(current);
  return runs;
}

/**
 * 在词表连续段里找 12 / 24 词的窗口：
 * - 校验和通过 = 强证据（block）；
 * - 整段恰好 12 / 24 词但校验和不过 = 只是相似（hint）。
 */
function mnemonicFinding(text: string): DmSecretFinding | null {
  let hint = false;
  for (const run of wordRuns(text)) {
    for (const length of MNEMONIC_LENGTHS) {
      if (run.length < length) continue;
      for (let start = 0; start + length <= run.length; start += 1) {
        const words = run.slice(start, start + length);
        if (validateMnemonic(words.join(" "), wordlist))
          return { kind: "mnemonic", severity: "block" };
      }
      if (run.length === length) hint = true;
    }
  }
  return hint ? { kind: "mnemonic", severity: "hint" } : null;
}

/**
 * 扫描一条私信正文。强证据优先于提示；没有命中返回 null。
 * 只描述「像不像」，不替调用方决定拦不拦——服务端拦 block、客户端拦 block 且提示 hint。
 */
export function scanDmSecret(text: string): DmSecretFinding | null {
  if (PRIVATE_KEY_STRONG.test(text)) return { kind: "private_key", severity: "block" };
  const mnemonic = mnemonicFinding(text);
  if (mnemonic?.severity === "block") return mnemonic;
  if (PRIVATE_KEY_SHAPE.test(text)) return { kind: "private_key", severity: "hint" };
  return mnemonic;
}

/** 服务端发送 / 编辑前只拒强证据。 */
export function dmSecretBlockMessage(text: string): boolean {
  return scanDmSecret(text)?.severity === "block";
}
