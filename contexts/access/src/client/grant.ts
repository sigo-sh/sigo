import {
  formatVerificationCode,
  grantCommitmentMessage,
  verificationCodeMessage,
  type DeviceProof,
} from "../contract.ts";

// 设备一侧 grant 握手的承诺与核对码（React-free）。

function base64url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

/** 平台的 SHA-256：Web 用 `crypto.subtle`，手机用 noble。 */
export type Sha256 = (bytes: Uint8Array) => Uint8Array | Promise<Uint8Array>;

/** 设备一侧的 grant 握手：随机数在兑换时揭示，承诺随 `grant` 挑战请求交给环境。 */
export interface GrantHandshake {
  nonce: string;
  commitment: string;
}

/**
 * 设备锁定环境公钥（pin）之后、取 grant 挑战之前调用：生成 32 字节随机数并算出承诺。
 * 每次 grant 都要新生成，不要复用。
 */
export async function commitGrant(
  key: DeviceProof["key"],
  sha256: Sha256,
): Promise<GrantHandshake> {
  const nonce = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await sha256(new TextEncoder().encode(grantCommitmentMessage(key, nonce)));
  return { nonce, commitment: base64url(digest) };
}

/**
 * 设备一侧的核对码：账号给出的环境公钥（隧道 pin）、本设备公钥、它签过的 grant 挑战和自己揭示的随机数。
 * 绝不采用环境回的码：中间人换了 pin，两侧的码就对不上。
 */
export async function deviceVerificationCode(
  pin: string,
  proof: Pick<DeviceProof, "key" | "challenge">,
  nonce: string,
  sha256: Sha256,
): Promise<string> {
  const message = verificationCodeMessage(pin, proof.key, proof.challenge, nonce);
  return formatVerificationCode(await sha256(new TextEncoder().encode(message)));
}
