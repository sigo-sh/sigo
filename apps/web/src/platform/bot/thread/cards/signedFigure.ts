import { safeBN } from "@sigla/shared-kernel";

export interface SignedFigure {
  readonly text: string;
  readonly className: string;
}

/** 照抄的十进制串只补一个正号、按符号着色（展示用解析，不做任何算术）。 */
export function signedFigure(value: string, suffix: string): SignedFigure {
  const n = safeBN(value);
  return {
    text: `${n.isGreaterThan(0) ? "+" : ""}${value}${suffix}`,
    className: n.isGreaterThan(0)
      ? "text-long"
      : n.isLessThan(0)
        ? "text-short"
        : "text-muted-foreground",
  };
}
