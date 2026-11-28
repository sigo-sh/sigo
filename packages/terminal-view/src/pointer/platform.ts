/** macOS（含 iPad 外接键盘）上 ⌘ 是打开链接的修饰键，Ctrl + 左键等同右键。 */
export function isMacPlatform(): boolean {
  return /^(Mac|iPhone|iPad)/.test(navigator.platform);
}
