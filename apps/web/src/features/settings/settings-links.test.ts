import { describe, expect, test } from "vitest";

import {
  defaultSection,
  resolveSection,
  settingsParamSchema,
  settingsSections,
} from "./settings-links.ts";

// Which settings sections each shell exposes and which opens by default: desktop (Host + local), local browser (local), and hosted Web (neither).

const desktop = { host: true, local: true };
const localBrowser = { host: false, local: true };
const hosted = { host: false, local: false };

describe("设置分区", () => {
  test("有本机环境连接才有「通用」", () => {
    expect(settingsSections(true)).toEqual(["general", "appearance", "keyboard", "account"]);
    expect(settingsSections(false)).toEqual(["appearance", "keyboard", "account"]);
  });

  test("三种工作台都能打开快捷键设置深链", () => {
    const section = settingsParamSchema.parse("keyboard");
    expect(
      [desktop, localBrowser, hosted].map((shell) => section && resolveSection(section, shell)),
    ).toEqual(["keyboard", "keyboard", "keyboard"]);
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
