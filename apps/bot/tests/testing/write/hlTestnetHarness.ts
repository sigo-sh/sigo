import { privateKeyToAccount } from "viem/accounts";

import { builderFeeField } from "@sigla/account/server";
import {
  createExchangeClient,
  NetworkConfig,
  type SigningWallet,
} from "@sigla/shared-kernel/server";

// 真 testnet 实测的公共件（SIGLA-1832 起）：一次性 master 的入金、builder fee、spot → perp 划转，全是 master 自签的 user-signed
// action。🔒 私钥只经参数传入，不打印。

export const TESTNET = "https://api.hyperliquid-testnet.xyz";
const TESTNET_USDC = "USDC:0xeb62eee3685fc4c43992febcd9e75443";
export const TESTNET_CONFIG = new NetworkConfig(null);
TESTNET_CONFIG.lockNetwork("testnet");
const config = TESTNET_CONFIG;

const USER_SIGNED_DOMAIN = {
  name: "HyperliquidSignTransaction",
  version: "1",
  chainId: 0x66eee,
  verifyingContract: "0x0000000000000000000000000000000000000000",
} as const;

export async function post(path: "exchange" | "info", body: unknown): Promise<unknown> {
  const response = await fetch(`${TESTNET}/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return response.json();
}

function split(signature: `0x${string}`) {
  return {
    r: `0x${signature.slice(2, 66)}`,
    s: `0x${signature.slice(66, 130)}`,
    v: Number.parseInt(signature.slice(130, 132), 16),
  };
}

/** user-signed action：按 EIP-712 签好直接 POST（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/signing）。 */
export async function userSigned(
  key: `0x${string}`,
  primaryType: string,
  fields: readonly { readonly name: string; readonly type: string }[],
  action: Record<string, unknown> & { readonly nonce: number },
): Promise<unknown> {
  const message = Object.fromEntries(
    fields.map(({ name, type }) => [
      name,
      type === "uint64" ? BigInt(action[name] as number) : action[name],
    ]),
  );
  const signature = await privateKeyToAccount(key).signTypedData({
    domain: USER_SIGNED_DOMAIN,
    types: { [primaryType]: [...fields] },
    primaryType,
    message,
  });
  return post("exchange", { action, nonce: action.nonce, signature: split(signature) });
}

/** Core `sendAsset`（spot → spot）：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#send-asset */
export function fund(funderKey: `0x${string}`, destination: string, amount: string) {
  return userSigned(
    funderKey,
    "HyperliquidTransaction:SendAsset",
    [
      { name: "hyperliquidChain", type: "string" },
      { name: "destination", type: "string" },
      { name: "sourceDex", type: "string" },
      { name: "destinationDex", type: "string" },
      { name: "token", type: "string" },
      { name: "amount", type: "string" },
      { name: "fromSubAccount", type: "string" },
      { name: "nonce", type: "uint64" },
    ],
    {
      type: "sendAsset",
      signatureChainId: "0x66eee",
      hyperliquidChain: "Testnet",
      destination,
      sourceDex: "spot",
      destinationDex: "spot",
      token: TESTNET_USDC,
      amount,
      fromSubAccount: "",
      nonce: Date.now(),
    },
  );
}

/** master 批 Sigla builder fee（agent 签不了 user-signed）：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#approve-a-builder-fee */
export function approveBuilderFee(masterKey: `0x${string}`) {
  return userSigned(
    masterKey,
    "HyperliquidTransaction:ApproveBuilderFee",
    [
      { name: "hyperliquidChain", type: "string" },
      { name: "maxFeeRate", type: "string" },
      { name: "builder", type: "address" },
      { name: "nonce", type: "uint64" },
    ],
    {
      type: "approveBuilderFee",
      signatureChainId: "0x66eee",
      hyperliquidChain: "Testnet",
      maxFeeRate: config.getBuilderMaxFeeRate(),
      // 授权对象 = 下单 builder 字段的地址（ADR-0323 §4 单点）
      builder: builderFeeField(config, { venue: "perp", side: "buy" }).b.toLowerCase(),
      nonce: Date.now() + 1,
    },
  );
}

/** spot → perp 划转（非统一账户才需要；统一账户回 err，忽略）。https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#transfer-from-spot-account-to-perp-account-and-vice-versa */
export function toPerp(masterKey: `0x${string}`, amount: string) {
  return userSigned(
    masterKey,
    "HyperliquidTransaction:UsdClassTransfer",
    [
      { name: "hyperliquidChain", type: "string" },
      { name: "amount", type: "string" },
      { name: "toPerp", type: "bool" },
      { name: "nonce", type: "uint64" },
    ],
    {
      type: "usdClassTransfer",
      signatureChainId: "0x66eee",
      hyperliquidChain: "Testnet",
      amount,
      toPerp: true,
      nonce: Date.now() + 2,
    },
  );
}

/** master 自己签 L1 `twapOrder`（不经 bot：给撤单实测造一个运行中的 TWAP）。https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint#place-a-twap-order */
export async function placeTwapAsMaster(
  masterKey: `0x${string}`,
  twap: {
    readonly asset: number;
    readonly isBuy: boolean;
    readonly size: string;
    readonly minutes: number;
  },
): Promise<unknown> {
  const account = privateKeyToAccount(masterKey);
  const client = createExchangeClient(TESTNET_CONFIG, {
    wallet: {
      signTypedData: ({ domain, types, primaryType, message }) =>
        account.signTypedData({ domain, types, primaryType, message }),
      getAddresses: () => Promise.resolve([account.address]),
      getChainId: () => Promise.resolve(TESTNET_CONFIG.getChainId()),
    } satisfies SigningWallet,
    nonceManager: () => Date.now(),
  });
  try {
    return await client.twapOrder({
      twap: { a: twap.asset, b: twap.isBuy, s: twap.size, r: false, m: twap.minutes, t: false },
    });
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}
