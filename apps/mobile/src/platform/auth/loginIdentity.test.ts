import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { deriveWalletDisplayName, loginMethodLabel } from "./loginIdentity";

const i18n = setupI18n({ locale: "en-US", messages: { "en-US": {} } });
const ADDRESS = "0x1234567890abcdef1234567890abcdef12345678" as Address;

describe("deriveWalletDisplayName", () => {
  it("昵称压过一切默认", () => {
    expect(deriveWalletDisplayName(i18n, { nickname: "Main" }, ADDRESS)).toBe("Main");
  });

  it("无昵称 ⇒ 截断地址", () => {
    expect(deriveWalletDisplayName(i18n, {}, ADDRESS)).toBe("0x1234…5678");
  });

  it("地址也没有 ⇒ 通用「Account」", () => {
    expect(deriveWalletDisplayName(i18n, {})).toBe("Account");
  });
});

describe("loginMethodLabel", () => {
  it("本地钱包有展示名", () => {
    expect(loginMethodLabel(i18n, "localWallet")).toBe("Keys on this device");
  });
});
