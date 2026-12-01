/** 只折叠 Latin 大写；具名键和其他字符不伪装成快捷键字母。 */
export function desktopLayoutCharacter(key: string): string | undefined {
  if (/^[A-Z]$/.test(key)) return key.toLowerCase();
  return Array.from(key).length === 1 ? key : undefined;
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
