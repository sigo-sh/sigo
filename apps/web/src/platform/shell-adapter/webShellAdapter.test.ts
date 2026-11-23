import { describe, expect, it } from "vitest";

import { formatAppVersion, parseAppVersion } from "@sigla/client-version";

import { webShellAdapter } from "./webShellAdapter";

// 回归（SIG-81 实测）：非发布构建注入空串 release，曾报出 `web/`，被最低版本闸当成形状不对恒 426。
describe("webShellAdapter.clientAppVersion", () => {
  it("报出的版本能被闸解析（非发布构建 = web/dev）", () => {
    const version = webShellAdapter.clientAppVersion();
    expect(version.platform).toBe("web");
    expect(parseAppVersion(formatAppVersion(version))).not.toBeNull();
  });
});
