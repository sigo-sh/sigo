import type { TerminalFocusKey } from "./terminal-focus.ts";

/** 只折叠 Latin 大写；具名键和其他字符不伪装成快捷键字母。 */
export function desktopLayoutCharacter(key: string): string | undefined {
  if (/^[A-Z]$/.test(key)) return key.toLowerCase();
  return Array.from(key).length === 1 ? key : undefined;
}

/** macOS 默认标签键的 Shift 字符需由底键和实际交付字符共同确认。 */
export function macosShiftBracket(
  mapped: string | undefined,
  { shiftKey, metaKey, altKey, ctrlKey, key }: TerminalFocusKey,
): "[" | "]" | undefined {
  if (!shiftKey || !metaKey || altKey || ctrlKey) return;
  if (mapped === "[" && key === "{") return "[";
  if (mapped === "]" && key === "}") return "]";
}

// getLayoutMap 只报告底键。此处只接受 US、UK 数字键的已知 Shift 字符。
const windowsShiftSymbols: Readonly<Record<string, readonly string[]>> = {
  "1": ["!"],
  "2": ["@", '"'],
  "3": ["#", "£"],
  "4": ["$"],
  "5": ["%"],
  "6": ["^"],
  "7": ["&"],
  "8": ["*"],
  "9": ["("],
};

export function windowsTabCharacter(
  delivered: string,
  mapped: string | undefined,
): string | undefined {
  // AZERTY 等布局可能只在 Shift 后交付数字；底键已有另一个数字时保守放行。
  if (/^[1-9]$/.test(delivered))
    return mapped && /^\d$/.test(mapped) && mapped !== delivered ? undefined : delivered;
  if (
    mapped &&
    Object.hasOwn(windowsShiftSymbols, mapped) &&
    windowsShiftSymbols[mapped]?.includes(delivered)
  )
    return mapped;
}

/** 字号默认键只适配经当前事件确认的符号与已知 Shift 底键。 */
export function desktopFontCharacter(
  delivered: string,
  mapped: string | undefined,
  shift: boolean,
): string | undefined {
  const symbol = ["+", "=", "-", "0"].includes(delivered);
  if (symbol && (mapped === undefined || mapped === delivered)) return delivered;
  if (!shift || mapped === undefined) return;

  if (delivered === "+" && !/^\p{Letter}$/u.test(mapped)) return delivered;
  // 美式 Shift+0 与法式 AZERTY Shift+à 都对应字号复原。
  if ((mapped === "0" && delivered === ")") || (mapped === "à" && delivered === "0")) return "0";
  // 美式减号键产下划线。AZERTY 实际交付的数字 6 继续用于标签导航。
  if (mapped === "-" && delivered === "_") return "-";
}
