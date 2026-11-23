import { describe, expect, it } from "vitest";

import { resolveProfileDisplayName, type ProfileIdentityFields } from "./profileDisplayName";

function fieldsWith(overrides: Partial<ProfileIdentityFields> = {}): ProfileIdentityFields {
  return {
    proxyWallet: "0xa555bf6898878e48515dd85955e98e8606759bd7",
    name: null,
    pseudonym: null,
    displayUsernamePublic: false,
    ...overrides,
  };
}

describe("resolveProfileDisplayName 四档兜底链", () => {
  it("`displayUsernamePublic` 为真且剥完非空 ⇒ handle 档", () => {
    expect(
      resolveProfileDisplayName(fieldsWith({ name: "qwertybiz", displayUsernamePublic: true })),
    ).toEqual({ kind: "handle", value: "qwertybiz" });
  });

  it("`displayUsernamePublic` 为假时 `name` 是系统占位串 ⇒ 不进 handle 档，落 pseudonym", () => {
    expect(
      resolveProfileDisplayName(
        fieldsWith({
          name: "Saucewalker22 - 10714",
          pseudonym: "Beneficial-Act",
          displayUsernamePublic: false,
        }),
      ),
    ).toEqual({ kind: "pseudonym", value: "Beneficial-Act" });
  });

  it("`displayUsernamePublic` 为假且 name / pseudonym 皆空 ⇒ address 档（holders 实测 61/61 零例外）", () => {
    expect(
      resolveProfileDisplayName(
        fieldsWith({ name: "", pseudonym: "", displayUsernamePublic: false }),
      ),
    ).toEqual({ kind: "address", value: "0xa555bf6898878e48515dd85955e98e8606759bd7" });
  });

  it("连地址都没有 ⇒ anon 档（holders 侧不可达，comments 侧可达）", () => {
    expect(resolveProfileDisplayName(fieldsWith({ proxyWallet: null }))).toEqual({ kind: "anon" });
  });

  it("剥完只剩不可见字符的 name 不算数（零宽伪装成非空）", () => {
    expect(
      resolveProfileDisplayName(
        fieldsWith({
          // 用转义写，别贴字面量——贴进来的字符在编辑器里看不见，改动时无从核对。
          name: "\u200B\uFEFF",
          pseudonym: "Secondary-Lilac",
          displayUsernamePublic: true,
        }),
      ),
    ).toEqual({ kind: "pseudonym", value: "Secondary-Lilac" });
  });
});

describe("resolveProfileDisplayName 的 `0x<40hex>-<ts>` 占位识别", () => {
  const placeholder = "0xfED5D6ea3bEB9af6D48fC65D475aC1373c993f49-1784572303898";

  it("🔴 `dUP === true` 里的机器占位串 ⇒ **不落 handle 档**（holders 实测 67/659，`dUP` 门挡不住）", () => {
    const displayName = resolveProfileDisplayName(
      fieldsWith({ name: placeholder, pseudonym: "Fearless-Razor", displayUsernamePublic: true }),
    );

    expect(displayName).toEqual({ kind: "pseudonym", value: "Fearless-Razor" });
  });

  it("占位串 + 无 pseudonym ⇒ 一路落到 address 档", () => {
    expect(
      resolveProfileDisplayName(
        fieldsWith({ name: placeholder, pseudonym: "", displayUsernamePublic: true }),
      ),
    ).toEqual({ kind: "address", value: "0xa555bf6898878e48515dd85955e98e8606759bd7" });
  });

  it("🔴 41 字符畸形 `name`（伪地址）⇒ **仍落 handle 档**：`name` 是自由文本，不做地址合法性判断", () => {
    const malformed = "0x75a5662eee300DB49787402D78aA94a76BB20b3";

    expect(
      resolveProfileDisplayName(fieldsWith({ name: malformed, displayUsernamePublic: true })),
    ).toEqual({ kind: "handle", value: malformed });
  });

  it("形似但不完整的串照常进 handle 档（缺时间戳段 / hex 位数不足）", () => {
    for (const name of [
      "0xfED5D6ea3bEB9af6D48fC65D475aC1373c993f49",
      "0xfED5D6ea3bEB9af6D48fC65D475aC1373c993f49-",
      "0xfED5D6ea3bEB9af6D48fC65D475aC1373c993f4-1784572303898",
    ]) {
      expect(resolveProfileDisplayName(fieldsWith({ name, displayUsernamePublic: true }))).toEqual({
        kind: "handle",
        value: name,
      });
    }
  });
});
