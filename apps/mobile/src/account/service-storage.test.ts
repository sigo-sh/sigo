import { describe, expect, test } from "vitest";

import { sessionStoragePrefix } from "./service-storage.ts";

// 每台服务的会话 cookie 分开存：切到自建服务再切回官方，官方的登录还在。
// SecureStore 的 key 只允许字母、数字、`.`、`-`、`_`。
describe("sessionStoragePrefix", () => {
  test("官方服务沿用原来的前缀", () => {
    const official = new URL("https://relay.sigo.test");
    expect(sessionStoragePrefix(official, official)).toBe("sigo");
  });

  test("其他服务按 origin 换前缀，只含 SecureStore 允许的字符", () => {
    const official = new URL("https://relay.sigo.test");
    expect(sessionStoragePrefix(new URL("https://relay.example.com"), official)).toBe(
      "sigo_https_relay.example.com",
    );
    expect(sessionStoragePrefix(new URL("http://127.0.0.1:8788"), undefined)).toBe(
      "sigo_http_127.0.0.1_8788",
    );
  });
});
