import type { DeviceProof } from "./proof.ts";

// VerificationCode（SAS）：「新设备需批准」时新设备与批准方各自算出的核对码，以及设备取 grant 挑战前交的承诺。

/** 核对码 10 分钟内有效，过期后设备重新请求，换一个新码。 */
export const APPROVAL_LIFETIME_MS: number = 10 * 60 * 1000;

/**
 * 设备承诺的原文：设备公钥坐标与设备在锁定 pin 之后生成的 32 字节随机数（base64url）。
 * 承诺值是它的 SHA-256（base64url），取 grant 挑战时交给环境。
 */
export function grantCommitmentMessage(deviceKey: DeviceProof["key"], nonce: string): string {
  return `Herdbeat verification commitment v2\n${deviceKey.x}\n${deviceKey.y}\n${nonce}`;
}

/**
 * VerificationCode（SAS）的输入：环境公钥（raw P-256 base64url，即设备用来核对隧道问候的 pin）、
 * 设备公钥坐标、环境在收到承诺后才签发的 grant 挑战，以及设备揭示的承诺随机数。
 * 双方各自用自己看到的值计算；中间人替换了环境公钥或设备公钥，两侧的码就对不上。
 * 挑战发出前设备钥与随机数已被承诺钉住，设备揭示随机数前中间人也已给出自己的挑战，
 * 所以哪一侧都没法在看到对方输入后再换值碰码，只能 2^-40 碰运气。
 */
export function verificationCodeMessage(
  environmentKey: string,
  deviceKey: DeviceProof["key"],
  challenge: string,
  nonce: string,
): string {
  return `Herdbeat verification code v2\n${environmentKey}\n${deviceKey.x}\n${deviceKey.y}\n${challenge}\n${nonce}`;
}

const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** 把 `verificationCodeMessage` 的 SHA-256 摘要取前 40 位，编成 `XXXX-XXXX`（去掉易混的 0/1/I/O）。 */
export function formatVerificationCode(digest: Uint8Array): string {
  let code = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of digest.subarray(0, 5)) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      code += CODE_ALPHABET[(buffer >> bits) & 31];
      buffer &= (1 << bits) - 1;
    }
  }
  if (code.length !== 8) throw new Error("Verification code needs a 40-bit digest.");
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}
