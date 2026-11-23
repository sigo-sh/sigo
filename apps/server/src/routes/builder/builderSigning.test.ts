// @vitest-environment node
/**
 * builderSigning —— 盯签名算法与 SDK relayer 校验**逐字节一致**（差一字节整条鉴权失败）。
 *
 * 交叉验证：用 Node 的 `crypto.createHmac` 独立算一遍，比对 `buildHmacSignature`（crypto.subtle 实现）。
 * 两条独立路径同值 ⇒ 坐实我们没在拼接/编码上偏离标准 HMAC-SHA256 + base64url。
 */
import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import { buildHmacSignature, signBuilderRequest } from "./builderSigning";

// 一把测试用密钥（base64）；仅测试常量，非真密钥。
const SECRET = Buffer.from("sigla-test-builder-secret-0123456789").toString("base64");

/** Node 侧独立参考实现（与 SDK toUrlSafeBase64 同：+→- / →_，padding 保留）。 */
function referenceSignature(
  secret: string,
  timestamp: number,
  method: string,
  path: string,
  body?: string,
): string {
  const message = `${timestamp}${method}${path}${body ?? ""}`;
  const key = Buffer.from(secret.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  return createHmac("sha256", key)
    .update(message)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

describe("buildHmacSignature", () => {
  it("与 Node crypto 独立实现逐字节一致（POST 带 body）", async () => {
    const args = [SECRET, 1_752_800_000, "POST", "/submit", '{"a":1}'] as const;
    expect(await buildHmacSignature(...args)).toBe(referenceSignature(...args));
  });

  it("GET 无 body：body 不参与拼接（与有 body='' 结果一致）", async () => {
    const noBody = await buildHmacSignature(SECRET, 1_752_800_000, "GET", "/deployed");
    const emptyBody = await buildHmacSignature(SECRET, 1_752_800_000, "GET", "/deployed", "");
    expect(noBody).toBe(emptyBody);
    expect(noBody).toBe(referenceSignature(SECRET, 1_752_800_000, "GET", "/deployed"));
  });

  it("timestamp / path 变了签名就变（拼接确实纳入这些字段）", async () => {
    const base = await buildHmacSignature(SECRET, 1_752_800_000, "POST", "/submit", "{}");
    const otherTs = await buildHmacSignature(SECRET, 1_752_800_001, "POST", "/submit", "{}");
    const otherPath = await buildHmacSignature(SECRET, 1_752_800_000, "POST", "/execute", "{}");
    expect(otherTs).not.toBe(base);
    expect(otherPath).not.toBe(base);
  });
});

describe("signBuilderRequest", () => {
  it("返回四个 POLY_BUILDER_* 字段，apiKey/passphrase 透传、timestamp 字符串化", async () => {
    const headers = await signBuilderRequest(
      { apiKey: "k-123", secret: SECRET, passphrase: "pp-456" },
      { method: "POST", path: "/submit", body: "{}" },
      1_752_800_000,
    );
    expect(headers.POLY_BUILDER_API_KEY).toBe("k-123");
    expect(headers.POLY_BUILDER_PASSPHRASE).toBe("pp-456");
    expect(headers.POLY_BUILDER_TIMESTAMP).toBe("1752800000");
    expect(headers.POLY_BUILDER_SIGNATURE).toBe(
      referenceSignature(SECRET, 1_752_800_000, "POST", "/submit", "{}"),
    );
  });
});
