import type { HlUserSignedTypedData } from "./phoneSignPayload";
import type { SignatureRsv } from "./signRequest";

/**
 * 手机签完的 HL user-signed action → `/exchange` 请求体（Web / server 原样提交，不再改写）。
 * HL 的 user-signed action = typed data `message` + `type` + `signatureChainId`，外层 `nonce` 与 action 的一致
 * （https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-an-api-wallet）。
 * 只覆盖手机自己构造、需要别人代提交的两种：配对批次的 approveAgent / approveBuilderFee（含撤销设备的同名 approveAgent）。
 */

const ACTION_TYPES: Readonly<Record<string, string>> = {
  "HyperliquidTransaction:ApproveAgent": "approveAgent",
  "HyperliquidTransaction:ApproveBuilderFee": "approveBuilderFee",
};

export interface SignedExchangeBody {
  readonly action: Readonly<Record<string, unknown>>;
  readonly nonce: number;
  readonly signature: SignatureRsv;
}

const SIGNATURE_HEX = /^0x([0-9a-fA-F]{64})([0-9a-fA-F]{64})([0-9a-fA-F]{2})$/;

/** 65 B `r ‖ s ‖ v` 十六进制 → `{ r, s, v }`（v 归一到 27 / 28）。 */
export function splitSignature(signature: string): SignatureRsv {
  const match = SIGNATURE_HEX.exec(signature);
  if (!match?.[1] || !match[2] || !match[3])
    throw new Error("splitSignature: not a 65-byte signature");
  const raw = Number.parseInt(match[3], 16);
  const v = raw < 27 ? raw + 27 : raw;
  if (v !== 27 && v !== 28) throw new Error("splitSignature: invalid recovery id");
  return { r: `0x${match[1].toLowerCase()}`, s: `0x${match[2].toLowerCase()}`, v };
}

export function signedExchangeBody(
  typedData: HlUserSignedTypedData,
  signature: string,
): SignedExchangeBody {
  const type = ACTION_TYPES[typedData.primaryType];
  const nonce = typedData.message["nonce"];
  if (type === undefined)
    throw new Error(`signedExchangeBody: unsupported ${typedData.primaryType}`);
  if (typeof nonce !== "number" || !Number.isSafeInteger(nonce))
    throw new Error("signedExchangeBody: nonce must be a safe integer");
  return {
    action: {
      type,
      signatureChainId: `0x${typedData.domain.chainId.toString(16)}`,
      ...typedData.message,
    },
    nonce,
    signature: splitSignature(signature),
  };
}
