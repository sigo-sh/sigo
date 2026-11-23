/**
 * Turnstile 服务端校验（ADR-0369 §8）：`otp/start` 带浏览器拿到的 token，这里问 Cloudflare 是否有效。
 * 未配置 secret 时路由已 503（fail closed）；本文件只做一次同源出站调用，不落 token、不记日志。
 */
const TURNSTILE_SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export interface TurnstileVerifyInput {
  readonly secret: string;
  readonly token: string;
  readonly remoteIp: string | null;
}

export async function verifyTurnstile(input: TurnstileVerifyInput): Promise<boolean> {
  if (input.token.trim() === "") return false;
  const body = new URLSearchParams({ secret: input.secret, response: input.token });
  if (input.remoteIp !== null) body.set("remoteip", input.remoteIp);
  try {
    const response = await fetch(TURNSTILE_SITEVERIFY, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
    if (!response.ok) return false;
    const result = await response.json<{ success?: boolean }>();
    return result.success === true;
  } catch {
    // 校验服务不可达 = 不通过（fail closed），不用「暂时放行」换可用性。
    return false;
  }
}
