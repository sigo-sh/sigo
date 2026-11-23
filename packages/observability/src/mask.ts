/**
 * 自由文本遮蔽（ADR-0317 §3）：异常消息、路由名、span 描述这类白名单内但内容不受控的字符串，
 * 出境前按正则遮蔽并截断。遮蔽是第二道——第一道是白名单本身：不在白名单的字段整块丢弃，不靠正则。
 */

/** 遮蔽后的最大长度。 */
export const MAX_TEXT_LENGTH = 200;

const MASKS: readonly (readonly [RegExp, (match: string) => string])[] = [
  // JWT（三段 base64url，头段恒以 `eyJ` 起）。放在 Bearer 之前：`Bearer eyJ…` 整体按 Bearer 收也行，先收 JWT 不影响结果。
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, () => "[jwt]"],
  [/\bBearer\s+[^\s"',;]+/gi, () => "Bearer [redacted]"],
  // 地址 / 签名 / 哈希 / 私钥：≥40 hex（带不带 0x 都收）。32 hex 的 trace id 与 event id 不在此列。
  [/\b(?:0x)?[0-9a-fA-F]{40,}\b/g, (match) => (match.startsWith("0x") ? "0x[redacted]" : "[hex]")],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, () => "[email]"],
  // URL query：只收带 `=` 的 query 段，普通问句里的 `?` 不动。
  [/\?[^\s#"']*=[^\s#"']*/g, () => "?[redacted]"],
];

/** 按正则遮蔽并截断到 {@link MAX_TEXT_LENGTH}。 */
export function maskText(text: string): string {
  let masked = text;
  for (const [pattern, replacement] of MASKS) {
    masked = masked.replace(pattern, replacement);
  }
  return masked.slice(0, MAX_TEXT_LENGTH);
}

/** URL / 路径：整段去掉 query 与 fragment，再遮蔽路径里的地址类片段。 */
export function scrubUrl(url: string): string {
  const cut = url.search(/[?#]/);
  return maskText(cut === -1 ? url : url.slice(0, cut));
}
