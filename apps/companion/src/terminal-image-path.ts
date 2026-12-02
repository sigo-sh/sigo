// 图片落盘后的路径按目标平台引用成 shell 参数（ADR-0027），数据通道的图片粘贴在写进终端前调用。

/** Windows 路径只在前台 shell 已识别时使用该 shell 独有的引用规则。 */
export function terminalImagePathArgument(path: string, foreground?: string): string | undefined {
  if (path.length > 4096 || /\p{Cc}/u.test(path)) return;
  if (path.startsWith("/")) return `'${path.replaceAll("'", "'\\''")}'`;
  if (!(/^[a-z]:\\/i.test(path) || path.startsWith("\\\\")) || path.includes('"')) return;
  const shell = foreground?.toLowerCase().replace(/\.exe$/u, "");
  if (shell === "powershell" || shell === "pwsh") return `'${path.replace(/['‘’‚‛]/gu, "$&$&")}'`;
  // cmd 的环境变量和延迟展开依赖会话设置，无法确认时拒绝插入。
  if (/[%!]/u.test(path)) return;
  if (shell === "cmd" || !/[$`“”„‟]/u.test(path)) return `"${path}"`;
}
