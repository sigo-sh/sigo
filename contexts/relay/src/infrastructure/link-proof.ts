import { environmentLinkMessage } from "../contract.ts";

function decodeBase64Url(value: string) {
  return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (char) =>
    char.charCodeAt(0),
  );
}

/**
 * 校验登记 EnvironmentLink 的持钥证明：环境私钥对 environmentLinkMessage 的 ECDSA P-256 签名。
 * 公钥不是合法曲线点、签名格式不对或验签失败都返回 false（fail closed）。
 */
export async function verifyEnvironmentLinkProof(input: {
  serviceOrigin: string;
  accountId: string;
  environmentId: string;
  publicKey: string;
  proof: string;
}): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      decodeBase64Url(input.publicKey),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      decodeBase64Url(input.proof),
      new TextEncoder().encode(
        environmentLinkMessage(input.serviceOrigin, input.accountId, input.environmentId),
      ),
    );
  } catch {
    // 公钥或签名无法解析：按证明无效处理。
    return false;
  }
}
