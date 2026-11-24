// GitHub OAuth 替身：作为 Miniflare outboundService 接住 Worker 发往 GitHub 的请求。
// 只实现 better-auth GitHub provider 用到的三个接口：换 token、读用户、读邮箱。

export interface FakeGitHubUser {
  id: number;
  login: string;
  name: string;
  email: string;
  /** GitHub 是否把主邮箱标为已验证；better-auth 只按已验证邮箱自动关联已有账号。 */
  emailVerified?: boolean;
}

export const DEFAULT_GITHUB_USER: FakeGitHubUser = {
  id: 4242,
  login: "ada",
  name: "Ada Lovelace",
  email: "ada@example.test",
};

export const GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize";

export function fakeGitHub(user: FakeGitHubUser = DEFAULT_GITHUB_USER) {
  const codes = new Set<string>();
  return {
    /** 模拟用户在 GitHub 授权页点了同意：签一个授权码。 */
    authorize(code = crypto.randomUUID()) {
      codes.add(code);
      return code;
    },
    async outbound(request: Request): Promise<Response> {
      const url = new URL(request.url);
      if (url.href === "https://github.com/login/oauth/access_token") {
        const body = new URLSearchParams(await request.text());
        const code = body.get("code");
        if (!code || !codes.delete(code))
          return Response.json({ error: "bad_verification_code" }, { status: 200 });
        return Response.json({ access_token: "gho_" + code, token_type: "bearer", scope: "" });
      }
      if (!request.headers.get("authorization")?.startsWith("Bearer gho_"))
        return new Response(null, { status: 401 });
      if (url.href === "https://api.github.com/user")
        return Response.json({ id: user.id, login: user.login, name: user.name, email: null });
      if (url.href === "https://api.github.com/user/emails")
        return Response.json([
          { email: user.email, primary: true, verified: user.emailVerified ?? true },
        ]);
      return new Response(null, { status: 404 });
    },
  };
}
