/** 只折叠 Latin 大写；具名键和其他字符不伪装成快捷键字母。 */
export function desktopLayoutCharacter(key: string): string | undefined {
  if (/^[A-Z]$/.test(key)) return key.toLowerCase();
  return Array.from(key).length === 1 ? key : undefined;
}
