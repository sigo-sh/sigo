import { readAddDeviceLink } from "@herdbeat/access/contract";
import { describe, expect, test } from "vitest";

// 扫到的二维码 / 系统相机带进来的深链：只认 `herdbeat://add?…`，字段不合法就不打开确认页。

const TOKEN = "A".repeat(43);
const ENVIRONMENT = "3f1c9a2e-6b7d-4e5f-8a9b-0c1d2e3f4a5b";

function link(overrides: Record<string, string> = {}) {
  const params = new URLSearchParams({
    s: "https://herdbeat.example",
    e: ENVIRONMENT,
    k: TOKEN,
    t: TOKEN,
    l: TOKEN,
    a: "alex-chen",
    p: "github",
    c: "MacBook Pro",
    n: "3",
    ...overrides,
  });
  return `herdbeat://add?${params.toString()}`;
}

describe("添加设备二维码", () => {
  test("读出服务、电脑、ticket、登录凭据和确认页要显示的账号信息", () => {
    expect(readAddDeviceLink(link())).toEqual({
      service: "https://herdbeat.example",
      environmentId: ENVIRONMENT,
      fingerprint: TOKEN,
      ticket: TOKEN,
      login: TOKEN,
      account: "alex-chen",
      provider: "github",
      computer: "MacBook Pro",
      computers: 3,
    });
  });

  test("别的深链、明文 http 服务、缺 ticket 或电脑名带控制字符都不认", () => {
    expect(
      readAddDeviceLink(link().replace("herdbeat://add", "herdbeat://remote")),
    ).toBeUndefined();
    expect(readAddDeviceLink(link({ s: "http://herdbeat.example" }))).toBeUndefined();
    expect(readAddDeviceLink(link({ t: "short" }))).toBeUndefined();
    expect(readAddDeviceLink(link({ c: "Mac‮book" }))).toBeUndefined();
    expect(readAddDeviceLink("https://herdbeat.example/add")).toBeUndefined();
  });
});
