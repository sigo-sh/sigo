import { describe, expect, it } from "vitest";

import {
  base64UrlToBytes,
  bytesToBase64Url,
  decodeDesktopApproverPairingCode,
  desktopApprovalMessage,
  desktopApproverName,
  desktopApproverPairingMessage,
  ecdsaDerToRaw,
  encodeDesktopApproverPairingCode,
} from "../../domain/value-objects/desktop/desktopApproval";
import { hexToBytes, DESKTOP_APPROVAL_VECTOR as V } from "../../testing/desktopApprovalVectors";
import {
  desktopApproverIdOf,
  desktopApproverPairingMac,
  isDesktopApproverPublicKey,
  verifyDesktopApprovalSignature,
  verifyDesktopApproverPairingMac,
} from "./desktopApprovalCrypto";

// 接缝 F（SIGLA-2242）：执行器 / DO 一侧跑固定向量；手机签名器在 apps/mobile 跑同一组。

describe("desktop approval — cross-platform vector (seam F)", () => {
  it("canonical bytes match the frozen vector", () => {
    expect(
      desktopApproverPairingMessage({ nodeId: V.nodeId, approverPubKey: V.approverPubKey }),
    ).toEqual(hexToBytes(V.pairingMessageHex));
    expect(desktopApprovalMessage(V.approval)).toEqual(hexToBytes(V.approvalMessageHex));
  });

  it("DER from the native signer converts to the raw wire signature", () => {
    const der = base64UrlToBytes(V.signatureDer);
    expect(der).not.toBeNull();
    expect(bytesToBase64Url(ecdsaDerToRaw(der!)!)).toBe(V.signature);
  });

  it("verifies the vector signature and derives the same approverId", async () => {
    expect(await isDesktopApproverPublicKey(V.approverPubKey)).toBe(true);
    expect(await desktopApproverIdOf(V.approverPubKey)).toBe(V.approverId);
    expect(
      await verifyDesktopApprovalSignature({
        approverPubKey: V.approverPubKey,
        ...V.approval,
        signature: V.signature,
      }),
    ).toBe(true);
  });

  it("rejects the signature for any other field value", async () => {
    const base = { approverPubKey: V.approverPubKey, ...V.approval, signature: V.signature };
    for (const changed of [
      { decision: "deny" as const },
      { ts: V.approval.ts + 1 },
      { requestId: "act_other" },
      { actionHash: "x".repeat(43) },
      { nodeId: "another-node" },
    ])
      expect(await verifyDesktopApprovalSignature({ ...base, ...changed })).toBe(false);
    expect(await verifyDesktopApprovalSignature({ ...base, signature: V.signatureDer })).toBe(
      false,
    );
  });

  it("verifies the pairing mac, and only for this node and this key", async () => {
    const input = { k: V.k, nodeId: V.nodeId, approverPubKey: V.approverPubKey };
    expect(await desktopApproverPairingMac(input)).toBe(V.mac);
    expect(await verifyDesktopApproverPairingMac({ ...input, mac: V.mac })).toBe(true);
    expect(
      await verifyDesktopApproverPairingMac({ ...input, nodeId: "another-node", mac: V.mac }),
    ).toBe(false);
    expect(await verifyDesktopApproverPairingMac({ ...input, k: V.nodePubKey, mac: V.mac })).toBe(
      false,
    );
    expect(await verifyDesktopApproverPairingMac({ ...input, mac: "not*base64" })).toBe(false);
  });

  it("rejects malformed approver public keys", async () => {
    expect(await isDesktopApproverPublicKey(V.nodePubKey)).toBe(false);
    expect(await isDesktopApproverPublicKey(`A${V.approverPubKey.slice(1)}`)).toBe(false);
    expect(await isDesktopApproverPublicKey("")).toBe(false);
  });
});

describe("ecdsaDerToRaw", () => {
  it("left-pads short integers to 32 bytes", () => {
    const der = Uint8Array.from([0x30, 0x06, 0x02, 0x01, 0x05, 0x02, 0x01, 0x07]);
    const raw = ecdsaDerToRaw(der)!;
    expect(raw.length).toBe(64);
    expect(raw[31]).toBe(5);
    expect(raw[63]).toBe(7);
    expect(raw.slice(0, 31).every((byte) => byte === 0)).toBe(true);
  });

  it("rejects malformed DER", () => {
    expect(ecdsaDerToRaw(Uint8Array.from([0x31, 0x00]))).toBeNull();
    expect(
      ecdsaDerToRaw(Uint8Array.from([0x30, 0x06, 0x02, 0x01, 0x05, 0x02, 0x02, 0x07])),
    ).toBeNull();
    expect(
      ecdsaDerToRaw(
        new Uint8Array([0x30, 0x24, 0x02, 0x21, ...new Array(33).fill(1), 0x02, 0x01, 0x01]),
      ),
    ).toBeNull();
  });
});

describe("approver pairing code (QR)", () => {
  const code = { nodeId: V.nodeId, nodePubKey: V.nodePubKey, k: V.k, expiresAt: 1794300120000 };

  it("round-trips", () => {
    expect(decodeDesktopApproverPairingCode(encodeDesktopApproverPairingCode(code))).toEqual(code);
  });

  it("rejects other codes", () => {
    expect(decodeDesktopApproverPairingCode("https://sigla.pro/pair/abc")).toBeNull();
    expect(decodeDesktopApproverPairingCode("{}")).toBeNull();
    expect(
      decodeDesktopApproverPairingCode(encodeDesktopApproverPairingCode({ ...code, k: "short" })),
    ).toBeNull();
  });
});

describe("desktopApproverName", () => {
  it("trims, collapses and clips", () => {
    expect(desktopApproverName("  iPhone   16 ")).toBe("iPhone 16");
    expect(desktopApproverName("")).toBe("Phone");
    expect(Array.from(desktopApproverName("x".repeat(100))).length).toBe(64);
  });
});
