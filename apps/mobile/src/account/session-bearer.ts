const SESSION_COOKIE = /^(?:__Secure-)?better-auth\.session_token$/;

/**
 * 从 expoClient 保存的 cookie（`name=value; …`）里取会话 token。它就是服务端 Set-Cookie 的值（带签名），
 * bearer 插件直接接受，App 调「我的电脑」、代签 grant、换账号 JWT 时统一当 Bearer 用。
 */
export function sessionBearer(cookie: string): string | undefined {
  for (const pair of cookie.split(";")) {
    const at = pair.indexOf("=");
    if (at > 0 && SESSION_COOKIE.test(pair.slice(0, at).trim())) {
      const value = pair.slice(at + 1).trim();
      return value || undefined;
    }
  }
}
