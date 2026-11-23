/**
 * 确认前预构建 user-signed action（SIGLA-1504，父票 SIGLA-1492 决策 14）—— 让 HL SDK 自己当唯一编码源：
 *
 * 1. **干跑**（`captureUserSignedAction`）：用一个只记录、不签名的签名器跑一遍 exchange 调用，SDK 在签名处交出它
 *    将要签的完整 typed data 后即被截停——不签、不发任何请求。
 * 2. 整批 typed data 交原生确认面一次签完。
 * 3. **回放**（`presignedSigningWallet`）：用同样的入参与同一个 nonce 再跑一遍 exchange 调用，签名器只对与确认过的
 *    那份 EIP-712 digest 完全相同的 typed data 交出预签名，否则拒——SDK 若在两次之间换了内容，宁可失败也不提交。
 *
 * 不自己拼 HL 的 typed data：与 SDK 双份编码迟早漂移。React-free。
 */
import { hashTypedData, type Hex, type TypedDataDefinition } from "viem";

import type { Address, NetworkConfig, SigningWallet } from "@sigla/shared-kernel";
import type { TypedDataPayload } from "@sigla/wallet";

type SigningParams = Parameters<SigningWallet["signTypedData"]>[0];

/** 干跑截停的哨兵：只在本模块内抛出、接住。 */
class CaptureComplete extends Error {
  constructor() {
    super("presignedUserAction: typed data captured");
    this.name = "CaptureComplete";
  }
}

function digestOf(typedData: SigningParams | TypedDataPayload): Hex {
  // viem 自己从 domain 推 EIP712Domain，types 里带了要剔掉（与金库 fake / 原生同口径）。
  const { EIP712Domain: _domain, ...types } = typedData.types;
  return hashTypedData({ ...typedData, types } as unknown as TypedDataDefinition);
}

function signerIdentity(address: Address, network: NetworkConfig) {
  return {
    getAddresses: () => Promise.resolve([address]),
    getChainId: () => Promise.resolve(network.getChainId()),
  };
}

/** 干跑 `run`，取它交给签名器的那份 typed data。`run` 没走到签名就失败 ⇒ 原样抛出它的错。 */
export async function captureUserSignedAction(
  address: Address,
  network: NetworkConfig,
  run: (wallet: SigningWallet) => Promise<unknown>,
): Promise<TypedDataPayload> {
  let captured: TypedDataPayload | null = null;
  const wallet: SigningWallet = {
    ...signerIdentity(address, network),
    signTypedData(params) {
      captured = params;
      return Promise.reject(new CaptureComplete());
    },
  };
  try {
    await run(wallet);
  } catch (error) {
    if (captured !== null) return captured;
    throw error;
  }
  throw new Error("presignedUserAction: exchange call finished without signing");
}

/** 只对 `typedData`（按 EIP-712 digest）交出 `signature` 的签名器；只用一次。 */
export function presignedSigningWallet(
  address: Address,
  network: NetworkConfig,
  typedData: TypedDataPayload,
  signature: Hex,
): SigningWallet {
  const expected = digestOf(typedData);
  let used = false;
  return {
    ...signerIdentity(address, network),
    signTypedData(params) {
      if (used || digestOf(params) !== expected) {
        return Promise.reject(
          new Error("presignedUserAction: typed data differs from what was confirmed"),
        );
      }
      used = true;
      return Promise.resolve(signature);
    },
  };
}
