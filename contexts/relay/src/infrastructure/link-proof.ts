import { companionChallengeMessage, environmentLinkMessage } from "../contract.ts";

function decodeBase64Url(value: string) {
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (char) =>
    char.charCodeAt(0),
  );
}

/**
 * 校验登记 EnvironmentLink 的持钥证明：环境私钥对 environmentLinkMessage 的 ECDSA P-256 签名。
 * 公钥不是合法曲线点、签名格式不对或验签失败都返回 false（fail closed）。
 */
export function verifyEnvironmentLinkProof(input: {
  serviceOrigin: string;
  accountId: string;
  environmentId: string;
  publicKey: string;
  proof: string;
}): Promise<boolean> {
  return verifyEnvironmentSignature(
    input.publicKey,
    input.proof,
    environmentLinkMessage(input.serviceOrigin, input.accountId, input.environmentId),
  );
}

/**
 * 校验 Companion 对中继挑战的应答：登记的环境公钥对 companionChallengeMessage 的签名。
 * 同样 fail closed。
 */
export function verifyCompanionChallenge(input: {
  environmentId: string;
  publicKey: string;
  nonce: string;
  proof: string;
}): Promise<boolean> {
  return verifyEnvironmentSignature(
    input.publicKey,
    input.proof,
    companionChallengeMessage(input.environmentId, input.nonce),
  );
}

async function verifyEnvironmentSignature(publicKey: string, signature: string, message: string) {
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      decodeBase64Url(publicKey),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      decodeBase64Url(signature),
      new TextEncoder().encode(message),
    );
  } catch {
    // 公钥或签名无法解析：按证明无效处理。
    return false;
  }
}
