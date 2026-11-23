// 策略脚本的资源上限（spec §2，SIGLA-1865 FINDINGS §7 实测后维持）：脚本与 `state` 各 64 KB（UTF-8 字节）。
// CPU 上限是沙箱外壳的配置（apps/strategy `sandbox/limits.ts`），不在引擎核心里。

export const MAX_SCRIPT_BYTES = 64 * 1024;
export const MAX_STATE_BYTES = 64 * 1024;

/** 字符串的 UTF-8 字节数（不依赖 TextEncoder：沙箱里没有它）。 */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      // 代理对：一个码点 4 字节，跳过低位。
      bytes += 4;
      index += 1;
    } else bytes += 3;
  }
  return bytes;
}
