import { createHash } from "node:crypto";

import {
  formatVerificationCode,
  grantCommitmentMessage,
  verificationCodeMessage,
  type DeviceProof,
} from "../contract.ts";

/** 环境一侧的核对码：环境自己的公钥、设备公钥、环境签发的 grant 挑战与设备揭示的承诺随机数。 */
export function verificationCode(
  environmentKey: string,
  deviceKey: DeviceProof["key"],
  challenge: string,
  nonce: string,
): string {
  return formatVerificationCode(
    createHash("sha256")
      .update(verificationCodeMessage(environmentKey, deviceKey, challenge, nonce))
      .digest(),
  );
}

/** 揭示的随机数与设备钥是否对得上取挑战时交的承诺。 */
export function opensCommitment(
  commitment: string,
  deviceKey: DeviceProof["key"],
  nonce: string,
): boolean {
  return (
    createHash("sha256").update(grantCommitmentMessage(deviceKey, nonce)).digest("base64url") ===
    commitment
  );
}
