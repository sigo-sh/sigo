/// TOTP / OTP / 恢复码 / AES-GCM 原语（ADR-0369 §2 / §5 / §6）：RFC 6238 官方向量 + 本地往返。
import { describe, expect, it } from "vitest";

import {
  decodeOpsCredentialKey,
  decryptOpsSecret,
  encryptOpsSecret,
  generateOpsRecoveryCode,
  normalizeOpsRecoveryCode,
  opsTotpCodeAt,
  randomOpsOtpCode,
  verifyOpsTotpCode,
} from "./opsCredentials";

/** RFC 6238 附录 B 的 SHA-1 密钥（ASCII `12345678901234567890`）。 */
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

describe("TOTP（RFC 6238，SHA-1 / 30s / 6 位）", () => {
  it("RFC 官方向量（取 6 位）", async () => {
    expect(await opsTotpCodeAt(RFC_SECRET, 59_000)).toBe("287082");
    expect(await opsTotpCodeAt(RFC_SECRET, 1_111_111_109_000)).toBe("081804");
    expect(await opsTotpCodeAt(RFC_SECRET, 1_111_111_111_000)).toBe("050471");
    expect(await opsTotpCodeAt(RFC_SECRET, 1_234_567_890_000)).toBe("005924");
    expect(await opsTotpCodeAt(RFC_SECRET, 2_000_000_000_000)).toBe("279037");
    expect(await opsTotpCodeAt(RFC_SECRET, 20_000_000_000_000)).toBe("353130");
  });

  it("只接受 ±1 步窗口，超出即拒绝", async () => {
    const now = 1_234_567_890_000;
    const current = (await opsTotpCodeAt(RFC_SECRET, now))!;
    const previous = (await opsTotpCodeAt(RFC_SECRET, now - 30_000))!;
    const ahead = (await opsTotpCodeAt(RFC_SECRET, now + 30_000))!;
    const outside = (await opsTotpCodeAt(RFC_SECRET, now + 90_000))!;
    expect(await verifyOpsTotpCode(RFC_SECRET, current, now)).toBe(true);
    expect(await verifyOpsTotpCode(RFC_SECRET, previous, now)).toBe(true);
    expect(await verifyOpsTotpCode(RFC_SECRET, ahead, now)).toBe(true);
    expect(await verifyOpsTotpCode(RFC_SECRET, outside, now)).toBe(false);
    expect(await verifyOpsTotpCode(RFC_SECRET, "12345", now)).toBe(false);
    expect(await verifyOpsTotpCode("not-base32!!", current, now)).toBe(false);
  });
});

describe("OTP / 恢复码格式", () => {
  it("OTP 恒为 6 位数字", () => {
    for (let index = 0; index < 50; index += 1) expect(randomOpsOtpCode()).toMatch(/^\d{6}$/);
  });

  it("恢复码 10 位、带连字符，规范化后可直接比对", () => {
    const code = generateOpsRecoveryCode();
    expect(code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    expect(normalizeOpsRecoveryCode(code.toLowerCase())).toBe(normalizeOpsRecoveryCode(code));
    expect(normalizeOpsRecoveryCode(" abcd-efgh ")).toBe("ABCDEFGH");
  });
});

describe("AES-GCM 包裹 TOTP secret", () => {
  const key = decodeOpsCredentialKey("c2lnbGEtbG9jYWwtb3BzLWNyZWRlbnRpYWwta2V5ISE=")!;

  it("密钥必须是 base64 的 32 字节", () => {
    expect(key).toHaveLength(32);
    expect(decodeOpsCredentialKey("short")).toBeNull();
    expect(decodeOpsCredentialKey("")).toBeNull();
    expect(decodeOpsCredentialKey(btoa("x".repeat(16)))).toBeNull();
  });

  it("往返 + 每次 IV 不同 + 换密钥解不开", async () => {
    const a = await encryptOpsSecret("GEZDGNBVGY3TQOJQ", key);
    const b = await encryptOpsSecret("GEZDGNBVGY3TQOJQ", key);
    expect(a).not.toBe(b);
    expect(await decryptOpsSecret(a, key)).toBe("GEZDGNBVGY3TQOJQ");
    const other = decodeOpsCredentialKey(btoa("y".repeat(32)))!;
    await expect(decryptOpsSecret(a, other)).rejects.toThrow();
  });
});
