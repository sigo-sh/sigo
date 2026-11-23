import { createHash, createPublicKey, verify } from "node:crypto";
import {
  proofMessage,
  type DeviceProof,
  type ProofPurpose,
} from "../contract.js";

export function identifyDevice(
  purpose: ProofPurpose,
  proof: DeviceProof,
): string | undefined {
  try {
    const key = createPublicKey({ key: proof.key, format: "jwk" });
    const verified = verify(
      "sha256",
      Buffer.from(proofMessage(purpose, proof.challenge)),
      { key, dsaEncoding: "ieee-p1363" },
      Buffer.from(proof.signature, "base64url"),
    );
    if (verified)
      return createHash("sha256")
        .update(key.export({ type: "spki", format: "der" }))
        .digest("hex");
  } catch {
    // 坐标通过线格式校验后仍可能不构成有效椭圆曲线公钥。
    return undefined;
  }
  return undefined;
}
