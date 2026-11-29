import { describe, expect, test } from "vitest";

import { defaultSection, resolveSection, settingsSections } from "./settings-links.ts";

// 各壳能看到哪些设置分区、默认打开哪个：桌面（Host + 本机）、本机浏览器（本机）、托管 Web（都没有）。

const desktop = { host: true, local: true };
const localBrowser = { host: false, local: true };
const hosted = { host: false, local: false };

describe("设置分区", () => {
  test("有本机环境连接才有「通用」", () => {
    expect(settingsSections(true)).toEqual(["general", "appearance", "account"]);
    expect(settingsSections(false)).toEqual(["appearance", "account"]);
  });

  test("默认分区：桌面「通用」，浏览器（含本机浏览器）「外观」", () => {
    expect(defaultSection(desktop)).toBe("general");
    expect(defaultSection(localBrowser)).toBe("appearance");
    expect(defaultSection(hosted)).toBe("appearance");
  });

  test("不属于这个壳的分区回落到默认分区，其余原样", () => {
    expect(resolveSection("general", hosted)).toBe("appearance");
    expect(resolveSection("general", localBrowser)).toBe("general");
    expect(resolveSection("account", hosted)).toBe("account");
  });
});
