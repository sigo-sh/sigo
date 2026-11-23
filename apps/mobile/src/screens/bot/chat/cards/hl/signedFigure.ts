import { safeBN } from "@sigla/shared-kernel";

import { signTone } from "../../../../../platform/format/signedTone";

export interface SignedFigure {
  readonly text: string;
  readonly tone: ReturnType<typeof signTone>;
}

/** 照抄的十进制串只补一个正号、按符号着色（展示用解析，不做任何算术）。 */
export function signedFigure(value: string, suffix: string): SignedFigure {
  const n = safeBN(value);
  return { text: `${n.isGreaterThan(0) ? "+" : ""}${value}${suffix}`, tone: signTone(n) };
}
