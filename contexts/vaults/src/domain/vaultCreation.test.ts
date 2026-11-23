import { describe, expect, it } from "vitest";

import { assessVaultCreationText } from "./vaultCreation";

describe("Vault 创建文本", () => {
  it.each([
    ["name", 2, "too-short"],
    ["name", 3, null],
    ["name", 50, null],
    ["name", 51, "too-long"],
    ["description", 9, "too-short"],
    ["description", 10, null],
    ["description", 250, null],
    ["description", 251, "too-long"],
  ] as const)("%s 的 %s 字符边界", (field, length, issue) => {
    expect(assessVaultCreationText("x".repeat(length), field)).toMatchObject({ length, issue });
  });

  it("trim 后校验并提供相同的待提交值", () => {
    expect(assessVaultCreationText("  abc  ", "name")).toEqual({
      value: "abc",
      length: 3,
      minimum: 3,
      maximum: 50,
      issue: null,
    });
    expect(assessVaultCreationText("  ab  ", "name").issue).toBe("too-short");
  });

  it("字符数沿 SDK 的 UTF-16 length，不改成 code point 数", () => {
    expect(assessVaultCreationText("😀".repeat(25), "name")).toMatchObject({
      length: 50,
      issue: null,
    });
    expect(assessVaultCreationText("😀".repeat(26), "name")).toMatchObject({
      length: 52,
      issue: "too-long",
    });
  });
});
