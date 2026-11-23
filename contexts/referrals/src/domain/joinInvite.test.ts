import { describe, expect, it } from "vitest";

import { normalizeJoinCode, resolveJoinInviteView } from "./joinInvite";

const base = {
  code: "ABC",
  signedIn: true,
  availability: { kind: "enterable" } as const,
  needsEnableTrading: false,
};

describe("resolveJoinInviteView", () => {
  it("未登录", () => {
    expect(resolveJoinInviteView({ ...base, signedIn: false, availability: undefined })).toEqual({
      kind: "signedOut",
    });
  });
  it("已登录读模型未到 = loading", () => {
    expect(resolveJoinInviteView({ ...base, availability: undefined })).toEqual({
      kind: "loading",
    });
  });
  it("需 Enable Trading", () => {
    expect(resolveJoinInviteView({ ...base, needsEnableTrading: true })).toEqual({
      kind: "needsEnableTrading",
    });
  });
  it("已绑定：压过 Enable Trading", () => {
    expect(
      resolveJoinInviteView({
        ...base,
        availability: { kind: "bound", code: "OLD" },
        needsEnableTrading: true,
      }),
    ).toEqual({ kind: "bound", code: "OLD" });
  });
  it("受限：压过 Enable Trading", () => {
    expect(
      resolveJoinInviteView({
        ...base,
        availability: { kind: "volumeLocked" },
        needsEnableTrading: true,
      }),
    ).toEqual({ kind: "volumeLocked" });
  });
  it("可接受", () => {
    expect(resolveJoinInviteView(base)).toEqual({ kind: "acceptable" });
  });
  it("code 非法压过一切", () => {
    expect(resolveJoinInviteView({ ...base, code: undefined })).toEqual({ kind: "invalidCode" });
  });
});

describe("normalizeJoinCode", () => {
  it("大写化合法 code", () => {
    expect(normalizeJoinCode("abc123")).toBe("ABC123");
  });
  it.each(["", "a-b", "a b", "A".repeat(21)])("拒绝非法 %j", (raw) => {
    expect(normalizeJoinCode(raw)).toBeUndefined();
  });
});
