/**
 * 确认窗与手机批准卡上的「你的请求」（SIGLA-2266，规格 §4.3）：发起这次桌面调用的那条用户消息，压成一行、截到协议上限。
 * 只是给人看的上下文，不进 `actionHash`——它不决定执行什么。
 */

/** 与协议 `ShortText` 同一上限（UTF-16 码元）。 */
export const DESKTOP_USER_INTENT_MAX = 200;

/** 空白折叠成单个空格；空 → null；超长截断并以「…」收尾（不劈开代理对）。 */
export function desktopUserIntent(text: string): string | null {
  const line = text.replace(/\s+/g, " ").trim();
  if (line === "") return null;
  if (line.length <= DESKTOP_USER_INTENT_MAX) return line;
  let cut = DESKTOP_USER_INTENT_MAX - 1;
  // 截点落在代理对中间就再退一位
  const code = line.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) cut -= 1;
  return `${line.slice(0, cut).trimEnd()}…`;
}
