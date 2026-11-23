// 接缝 F（SIGLA-2242 Testing Decisions，SIGLA-2252）：手机签名器跑跨端固定向量——交给原生层的规范字节逐字节等于向量，
// 原生回的 DER 转成线格式后等于向量签名，HMAC 等于向量 mac；执行器 / DO 在 contexts/bot 跑同一组验签。
import { createHmac } from "node:crypto";

import { describe, expect, it } from "vitest";

import { verifyDesktopApprovalSignature } from "@sigla/execution-target/server";
import { hexToBytes, DESKTOP_APPROVAL_VECTOR as V } from "@sigla/execution-target/testing";

import {
  approverKeyTag,
  approverPairingResponse,
  signDesktopApproval,
  type ApprovalKeyNative,
} from "./approvalKey";

const b64 = (hex: string) => Buffer.from(hexToBytes(hex)).toString("base64");

/** 原生层替身：公钥 / 签名回向量里的那一份；记下交给它的字节。 */
function vectorNative() {
  const seen: { sign: string[]; hmac: { key: string; message: string }[] } = { sign: [], hmac: [] };
  const native: ApprovalKeyNative = {
    publicKey: () =>
      Promise.resolve({
        publicKey: Buffer.from(V.approverPubKey, "base64url").toString("base64"),
        hardware: "secure_enclave",
      }),
    sign: (_tag, message) => {
      seen.sign.push(message);
      return Promise.resolve(Buffer.from(V.signatureDer, "base64url").toString("base64"));
    },
    hmacSha256: (key, message) => {
      seen.hmac.push({ key, message });
      return Promise.resolve(
        createHmac("sha256", Buffer.from(key, "base64"))
          .update(Buffer.from(message, "base64"))
          .digest("base64"),
      );
    },
    deleteKey: () => Promise.resolve(),
  };
  return { native, seen };
}

describe("审批密钥签名器（接缝 F）", () => {
  it("扫码回传：HMAC 输入 = 向量规范字节，mac 与公钥 = 向量", async () => {
    const { native, seen } = vectorNative();
    const response = await approverPairingResponse(native, "tag", {
      nodeId: V.nodeId,
      nodePubKey: V.nodePubKey,
      k: V.k,
      expiresAt: 1,
    });
    expect(seen.hmac).toEqual([
      { key: Buffer.from(V.k, "base64url").toString("base64"), message: b64(V.pairingMessageHex) },
    ]);
    expect(response).toEqual({
      approverPubKey: V.approverPubKey,
      mac: V.mac,
      hardware: "secure_enclave",
    });
  });

  it("批准签名：交给原生的字节 = 向量规范字节；DER → 线格式 = 向量签名，执行器验签通过", async () => {
    const { native, seen } = vectorNative();
    const signature = await signDesktopApproval(native, "tag", V.approval);
    expect(seen.sign).toEqual([b64(V.approvalMessageHex)]);
    expect(signature).toBe(V.signature);
    expect(
      await verifyDesktopApprovalSignature({
        approverPubKey: V.approverPubKey,
        ...V.approval,
        signature,
      }),
    ).toBe(true);
  });

  it("原生回的签名不是 DER → 抛错，不发出去", async () => {
    const { native } = vectorNative();
    await expect(
      signDesktopApproval({ ...native, sign: () => Promise.resolve("AAAA") }, "tag", V.approval),
    ).rejects.toThrow();
  });

  it("钥按网络 × 用户分", () => {
    expect(approverKeyTag({ apiOrigin: "https://api.sigla.pro", userId: "u1" })).not.toBe(
      approverKeyTag({ apiOrigin: "https://api.testnet.sigla.pro", userId: "u1" }),
    );
  });
});
