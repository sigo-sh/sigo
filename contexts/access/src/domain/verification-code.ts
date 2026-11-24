import { createHash } from "node:crypto";

import { formatVerificationCode, verificationCodeMessage, type DeviceProof } from "../contract.ts";

/** 环境一侧的核对码：用环境自己的公钥、设备在 grant 证明里出示的公钥和它签过的挑战。 */
export function verificationCode(
  environmentKey: string,
  deviceKey: DeviceProof["key"],
  challenge: string,
): string {
  return formatVerificationCode(
    createHash("sha256")
      .update(verificationCodeMessage(environmentKey, deviceKey, challenge))
      .digest(),
  );
}
