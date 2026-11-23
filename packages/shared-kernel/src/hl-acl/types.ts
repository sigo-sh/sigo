/**
 * hl-acl 公共类型 —— 签名接缝的唯一定义点。
 *
 * `SigningWallet` 是签名能力的 seam：account 的 `createViemAgentWallet` / `createWalletSigner`
 * adapter 实现此形状，所有消费方
 * （`createExchangeClient`、account `TradingSigner` 契约）只依赖此形状。
 * 接口演进只改这里，adapter/消费方各自跟进——不再藏在 createClients.ts 工厂文件里。
 */

/**
 * Sigla 最小签名钱包接口（EIP-712 typed-data 签名者）。
 * 结构上为 SDK `AbstractWallet` 的 viem JSON-RPC account 形态子集——下游 context
 * 的发布契约（如 account `TradingSigner`）只依赖此形状，不依赖 nktkas SDK 类型；
 * SDK 形状转换收敛在 `createClients.ts` 的 `createExchangeClient` 单点。
 */
export interface SigningWallet {
  signTypedData(params: {
    domain: { name: string; version: string; chainId: number; verifyingContract: `0x${string}` };
    types: Record<string, { name: string; type: string }[]>;
    primaryType: string;
    message: Record<string, unknown>;
  }): Promise<`0x${string}`>;
  getAddresses(): Promise<`0x${string}`[]>;
  getChainId(): Promise<number>;
}
