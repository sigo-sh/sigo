import { getAddress } from "viem";
import { describe, expect, it } from "vitest";

import {
  createCoreTokenSendAsset,
  createCoreTokenSendPerpsAsset,
  type CoreTokenSendAsset,
} from "./CoreTokenSendAsset";
import { validateCoreTokenSendDestination } from "./coreTokenSendDestination";

const SENDER = "0x1234567890abcdef1234567890abcdef12345678" as const;
const PURR = createCoreTokenSendAsset({
  name: "PURR",
  tokenIndex: 1,
  tokenId: "0xc1fb",
  weiDecimals: 5,
  isHyperEvmNative: false,
}) as CoreTokenSendAsset;

const validate = (destination: string, asset: CoreTokenSendAsset = PURR) =>
  validateCoreTokenSendDestination({ destination, sender: SENDER, asset });

describe("validateCoreTokenSendDestination", () => {
  it("放行普通用户地址（全小写，或大小写混排且 EIP-55 校验和正确）", () => {
    expect(validate("0xabcdef0000000000000000000000000000000001")).toBeNull();
    expect(validate(getAddress("0xabcdef0000000000000000000000000000000001"))).toBeNull();
  });

  it("🔴 零地址拒绝；大小写混排但 checksum 错的地址拒绝（SIGLA-1398 包 K1）", () => {
    expect(validate("0x0000000000000000000000000000000000000000")).toBe("invalid-address");
    const checksummed = getAddress("0xabcdef0000000000000000000000000000000001");
    const broken = checksummed.replace(/[a-f]/i, (c) =>
      c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase(),
    );
    expect(broken).not.toBe(checksummed);
    expect(validate(broken)).toBe("invalid-address");
  });

  it("空与格式非法是两档", () => {
    expect(validate("   ")).toBe("empty");
    expect(validate("0x123")).toBe("invalid-address");
    expect(validate("not-an-address")).toBe("invalid-address");
  });

  it("自转被拦下且不区分大小写", () => {
    expect(validate(SENDER)).toBe("self-transfer");
    expect(validate(SENDER.toUpperCase().replace("0X", "0x"))).toBe("self-transfer");
  });

  it("打到别的 token 的 system address 被拦下", () => {
    expect(validate("0x2000000000000000000000000000000000000002")).toBe("system-address-mismatch");
    expect(validate("0x2222222222222222222222222222222222222222")).toBe("system-address-mismatch");
  });

  it("打到当前 token 自己的 system address 放行", () => {
    expect(validate("0x2000000000000000000000000000000000000001")).toBeNull();
  });

  it("以 0x20 开头但解不出真实 token index 的普通地址不误判为 system address", () => {
    expect(validate("0x20ffffffffffffffffffffffffffffffffffffff")).toBeNull();
  });

  it("Perps 腿没有 system address——任何 system 地址都不放行，普通地址照旧放行", () => {
    const perps = createCoreTokenSendPerpsAsset();
    expect(validate("0x2000000000000000000000000000000000000001", perps)).toBe(
      "system-address-mismatch",
    );
    expect(validate("0x2222222222222222222222222222222222222222", perps)).toBe(
      "system-address-mismatch",
    );
    expect(validate("0xabcdef0000000000000000000000000000000001", perps)).toBeNull();
  });
});
