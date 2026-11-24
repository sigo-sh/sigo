import { describe, expect, test } from "vitest";

import { sessionBearer } from "./session-bearer.ts";

// expoClient.getCookie() 的输出形如 `name=value; name=value`；会话 token（签名过的 cookie 值）就是 Bearer。
describe("sessionBearer", () => {
  test("取会话 cookie 的值，忽略 OAuth state 等其他 cookie", () => {
    expect(
      sessionBearer("better-auth.state=abc; better-auth.session_token=tok123.sig%2Bx%3D"),
    ).toBe("tok123.sig%2Bx%3D");
  });

  test("HTTPS 服务的 __Secure- 前缀同样识别", () => {
    expect(sessionBearer("__Secure-better-auth.session_token=tok.sig")).toBe("tok.sig");
  });

  test("没有会话 cookie 时视为未登录", () => {
    expect(sessionBearer("")).toBeUndefined();
    expect(sessionBearer("better-auth.state=abc")).toBeUndefined();
    expect(sessionBearer("better-auth.session_token=")).toBeUndefined();
  });
});
