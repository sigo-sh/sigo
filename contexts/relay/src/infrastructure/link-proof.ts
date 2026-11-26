import {
  companionChallengeMessage,
  ENVIRONMENT_REQUEST_MAX_SKEW_MS,
  ENVIRONMENT_REQUEST_SCHEME,
  environmentLinkMessage,
  environmentRequestMessage,
} from "../contract.ts";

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

/**
 * 校验环境签名的 HTTP 请求（`ENVIRONMENT_REQUEST_SCHEME`）：用登记的环境公钥验方法、路径、时间戳和请求体摘要。
 * 头缺失、格式不对、时间戳超出窗口或验签失败都返回 false（fail closed）。`body` 是已读出的请求体原文。
 */
export async function verifyEnvironmentRequest(input: {
  publicKey: string;
  method: string;
  path: string;
  authorization: string | null;
  body: string;
  now?: number;
}): Promise<boolean> {
  const [scheme, credential] = (input.authorization ?? "").split(" ");
  const match = /^(\d{13})\.([A-Za-z0-9_-]{40,200})$/.exec(credential ?? "");
  if (scheme !== ENVIRONMENT_REQUEST_SCHEME || !match) return false;
  const timestamp = Number(match[1]);
  if (Math.abs((input.now ?? Date.now()) - timestamp) > ENVIRONMENT_REQUEST_MAX_SKEW_MS)
    return false;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input.body));
  return verifyEnvironmentSignature(
    input.publicKey,
    match[2]!,
    environmentRequestMessage({
      method: input.method,
      path: input.path,
      timestamp,
      bodyDigest: encodeBase64Url(new Uint8Array(digest)),
    }),
  );
}

function encodeBase64Url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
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
