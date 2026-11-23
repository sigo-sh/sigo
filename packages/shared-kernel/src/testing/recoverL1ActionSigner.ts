import { createL1ActionHash } from "@nktkas/hyperliquid/signing";
import { recoverTypedDataAddress } from "viem";

/**
 * 从 `/exchange` 的 L1 action 请求体恢复签名地址（测试替身用：fake HL 据此核「签名者是已批准的 agent」）。phantom agent 的
 * EIP-712 与 SDK `signL1Action` 同一份（domain `Exchange` / chainId 1337，source mainnet `a` / testnet `b`）。
 * 判官：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/signing
 */
export async function recoverL1ActionSigner(input: {
  readonly action: Record<string, unknown>;
  readonly nonce: number;
  readonly signature: { readonly r: `0x${string}`; readonly s: `0x${string}`; readonly v: number };
  readonly isTestnet: boolean;
  readonly vaultAddress?: `0x${string}`;
  readonly expiresAfter?: number;
}): Promise<`0x${string}`> {
  const connectionId = createL1ActionHash({
    action: input.action,
    nonce: input.nonce,
    ...(input.vaultAddress === undefined ? {} : { vaultAddress: input.vaultAddress }),
    ...(input.expiresAfter === undefined ? {} : { expiresAfter: input.expiresAfter }),
  });
  return recoverTypedDataAddress({
    domain: {
      name: "Exchange",
      version: "1",
      chainId: 1337,
      verifyingContract: "0x0000000000000000000000000000000000000000",
    },
    types: {
      Agent: [
        { name: "source", type: "string" },
        { name: "connectionId", type: "bytes32" },
      ],
    },
    primaryType: "Agent",
    message: { source: input.isTestnet ? "b" : "a", connectionId },
    signature: { r: input.signature.r, s: input.signature.s, v: BigInt(input.signature.v) },
  });
}
