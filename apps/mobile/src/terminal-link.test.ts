import { describe, expect, test } from "vitest";

import { openTerminalLink, relayTerminalHref } from "./terminal-link.ts";

const SERVICE = new URL("https://herdbeat.example");
const ENVIRONMENT = "3f1c9a2e-6b7d-4e5f-8a9b-0c1d2e3f4a5b";
const reference = { environmentId: ENVIRONMENT, coreId: "core-1", address: "t7" };

describe("经中继的终端链接", () => {
  test("记住的终端能原样读回：服务、电脑与终端引用", () => {
    const href = relayTerminalHref(SERVICE, ENVIRONMENT, reference);
    expect(href.startsWith("herdbeat://remote?")).toBe(true);
    expect(openTerminalLink(href, SERVICE)).toEqual({
      service: SERVICE,
      environmentId: ENVIRONMENT,
      reference,
      href,
    });
  });

  test("指向别的服务的链接不打开（服务切换另行确认）", () => {
    const href = relayTerminalHref(new URL("https://evil.example"), ENVIRONMENT, reference);
    expect(openTerminalLink(href, SERVICE)).toBeUndefined();
    expect(openTerminalLink(href, undefined)).toBeUndefined();
  });

  test("缺电脑或终端引用的链接无效", () => {
    expect(
      openTerminalLink(
        `herdbeat://remote?service=${SERVICE.origin}&remote=${ENVIRONMENT}`,
        SERVICE,
      ),
    ).toBeUndefined();
  });
});

describe("直连地址", () => {
  test("HTTPS 环境地址和旧的 observe 深链都不再打开：电脑只经账号与中继打开", () => {
    const direct = `https://env.example/?environment=${ENVIRONMENT}&core=core-1&terminal=t7`;
    expect(openTerminalLink(direct, SERVICE)).toBeUndefined();
    expect(
      openTerminalLink(`herdbeat://observe?link=${encodeURIComponent(direct)}`, SERVICE),
    ).toBeUndefined();
  });
});
