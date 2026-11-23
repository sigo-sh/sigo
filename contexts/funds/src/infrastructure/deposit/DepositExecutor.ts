import {
  concatHex,
  encodeFunctionData,
  erc20Abi,
  numberToHex,
  pad,
  stringToHex,
  type Hex,
} from "viem";

import type { SessionWallet } from "@sigla/account";
import { ensureWalletChain, sendEvmTransaction } from "@sigla/account/server";

import { traceDepositBroadcast } from "../../application/depositSpan";
import { assertDepositAmount, toUsdcUnits } from "../../domain/deposit/depositAmount";
import type {
  CctpFundingRoute,
  FundingRoute,
  FundingRouteNetworkConfig,
  LegacyFundingRoute,
} from "../../domain/FundingRoute";
import { minimumDepositForRoute, netDepositForRoute } from "../../domain/fundingRouteAmount";

export interface DepositWalletProvider {
  request(args: { method: string; params?: readonly unknown[] | object }): Promise<unknown>;
}

export type DepositWallet = SessionWallet;
export type DepositNetworkConfig = FundingRouteNetworkConfig;

export interface ExecuteDepositParams {
  readonly wallet: DepositWallet;
  readonly route: FundingRoute;
  readonly amountUsdc: string;
  /** CCTP route 必填，由 Circle fee API 解析；legacy 必须为 null。 */
  readonly cctpFeeUsdc: string | null;
}

export interface DepositResult {
  readonly txHash: `0x${string}`;
  readonly routeId: FundingRoute["id"];
  readonly amountUnits: bigint;
  readonly feeUsdc: string;
  readonly netUsdc: string;
}

export const CCTP_EXTENSION_ABI = [
  {
    name: "batchDepositForBurnWithAuth",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [
      {
        name: "_receiveWithAuthorizationData",
        type: "tuple",
        components: [
          { name: "amount", type: "uint256" },
          { name: "authValidAfter", type: "uint256" },
          { name: "authValidBefore", type: "uint256" },
          { name: "authNonce", type: "bytes32" },
          { name: "v", type: "uint8" },
          { name: "r", type: "bytes32" },
          { name: "s", type: "bytes32" },
        ],
      },
      {
        name: "_depositForBurnData",
        type: "tuple",
        components: [
          { name: "amount", type: "uint256" },
          { name: "destinationDomain", type: "uint32" },
          { name: "mintRecipient", type: "bytes32" },
          { name: "destinationCaller", type: "bytes32" },
          { name: "maxFee", type: "uint256" },
          { name: "minFinalityThreshold", type: "uint32" },
          { name: "hookData", type: "bytes" },
        ],
      },
    ],
    outputs: [],
  },
] as const;

function randomNonce(): Hex {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

export function encodeForwardHookData(recipient: `0x${string}`, destinationDex: number): Hex {
  return concatHex([
    stringToHex("cctp-forward", { size: 24 }),
    numberToHex(0, { size: 4 }),
    numberToHex(24, { size: 4 }),
    recipient,
    numberToHex(destinationDex, { size: 4 }),
  ]);
}

function parseProviderSignature(signature: string): { r: Hex; s: Hex; v: number } {
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    throw new Error("executeDeposit: provider returned invalid EIP-3009 signature");
  }
  const recovery = Number.parseInt(signature.slice(130, 132), 16);
  const v = recovery < 27 ? recovery + 27 : recovery;
  if (v !== 27 && v !== 28) {
    throw new Error("executeDeposit: provider returned invalid EIP-3009 recovery id");
  }
  return { r: signature.slice(0, 66) as Hex, s: `0x${signature.slice(66, 130)}`, v };
}

/**
 * EIP-1559 fee cap 余量：取最新块 base fee × 2，tip 置 0。
 * 钱包自估的 `maxFeePerGas` 常贴着当前 base fee，签 EIP-3009 + 等钱包确认期间 base fee 一涨，
 * 节点即拒「max fee per gas less than block base fee」。超出 base fee 的部分不扣费
 * （实付 = base fee + tip，https://docs.arbitrum.io/how-arbitrum-works/deep-dives/gas-and-fees），
 * 故放宽上限不增加用户成本。读不到 base fee 时不覆写，交回钱包自估。
 */
const BASE_FEE_CAP_MULTIPLIER = 2n;

async function readFeeOverrides(
  provider: DepositWalletProvider,
): Promise<{ maxFeePerGas: Hex; maxPriorityFeePerGas: Hex } | Record<string, never>> {
  try {
    const block = await provider.request({
      method: "eth_getBlockByNumber",
      params: ["latest", false],
    });
    const baseFee =
      typeof block === "object" && block !== null
        ? (block as { baseFeePerGas?: unknown }).baseFeePerGas
        : undefined;
    if (typeof baseFee !== "string" || !/^0x[0-9a-fA-F]+$/.test(baseFee)) return {};
    return {
      maxFeePerGas: numberToHex(BigInt(baseFee) * BASE_FEE_CAP_MULTIPLIER),
      maxPriorityFeePerGas: numberToHex(0n),
    };
  } catch {
    return {};
  }
}

async function executeCctpDeposit(
  provider: DepositWalletProvider,
  wallet: DepositWallet,
  route: Extract<FundingRoute, { id: "cctp" }>,
  amountUnits: bigint,
  feeUnits: bigint,
): Promise<unknown> {
  const nowSeconds = BigInt(Date.now()) / 1000n;
  const validAfter = nowSeconds - 3600n;
  const validBefore = nowSeconds + 3600n;
  const nonce = randomNonce();
  const typedData = {
    domain: {
      name: "USD Coin",
      version: "2",
      chainId: route.chainId,
      verifyingContract: route.balance.tokenAddress,
    },
    types: {
      // 必须显式声明：MetaMask（eth-sig-util）缺它时补空数组，域分隔符算错 ⇒ USDC 合约
      // `FiatTokenV2: invalid signature`，钱包 gas 估算失败回退到区块上限（viem 会自动推导，故 spike 未暴露）。
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
      ReceiveWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    },
    primaryType: "ReceiveWithAuthorization",
    message: {
      from: wallet.address,
      to: route.deposit.extensionAddress,
      value: amountUnits.toString(),
      validAfter: validAfter.toString(),
      validBefore: validBefore.toString(),
      nonce,
    },
  };
  const rawSignature = await provider.request({
    method: "eth_signTypedData_v4",
    params: [wallet.address, JSON.stringify(typedData)],
  });
  if (typeof rawSignature !== "string") {
    throw new Error("executeDeposit: provider returned invalid EIP-3009 signature");
  }
  const signature = parseProviderSignature(rawSignature);
  const forwarder = pad(route.deposit.forwarderAddress, { size: 32 });
  const data = encodeFunctionData({
    abi: CCTP_EXTENSION_ABI,
    functionName: "batchDepositForBurnWithAuth",
    args: [
      {
        amount: amountUnits,
        authValidAfter: validAfter,
        authValidBefore: validBefore,
        authNonce: nonce,
        ...signature,
      },
      {
        amount: amountUnits,
        destinationDomain: route.deposit.destinationDomain,
        mintRecipient: forwarder,
        destinationCaller: forwarder,
        maxFee: feeUnits,
        minFinalityThreshold: route.deposit.minFinalityThreshold,
        hookData: encodeForwardHookData(wallet.address, route.deposit.destinationDex),
      },
    ],
  });
  return sendEvmTransaction({
    provider,
    chainId: route.chainId,
    tx: {
      from: wallet.address,
      to: route.deposit.extensionAddress,
      data,
      ...(await readFeeOverrides(provider)),
    },
  });
}

export async function executeDeposit({
  wallet,
  route,
  amountUsdc,
  cctpFeeUsdc,
}: ExecuteDepositParams): Promise<DepositResult> {
  // HyperEVM route 执行走 CoreEvmTransferExecutor（`executeEvmToCore`），不进本执行器——
  // 误传说明调用方接错线，fail fast 而非把它当 legacy 走一遍 Arbitrum 桥。
  if (route.id === "hyperevm") {
    throw new Error("executeDeposit: HyperEVM route must use executeEvmToCore instead");
  }
  const minimum = minimumDepositForRoute(route, cctpFeeUsdc);
  assertDepositAmount(amountUsdc, minimum);
  const amountUnits = toUsdcUnits(amountUsdc, route.balance.decimals);
  // 金额校验之后才进 span：起止 = 切链 + 签名广播 → 拿到 tx hash（SIG-60）。
  return traceDepositBroadcast(() =>
    broadcastDeposit({ wallet, route, amountUsdc, cctpFeeUsdc }, amountUnits),
  );
}

async function broadcastDeposit(
  {
    wallet,
    route,
    amountUsdc,
    cctpFeeUsdc,
  }: ExecuteDepositParams & { readonly route: CctpFundingRoute | LegacyFundingRoute },
  amountUnits: bigint,
): Promise<DepositResult> {
  const provider = await wallet.getEthereumProvider();
  // 外部与内嵌钱包一视同仁：先对齐链，发送端口再回读 eth_chainId 断言（SIGLA-1398 包 F）。
  await ensureWalletChain(wallet, route.chainId);

  let txHash: unknown;
  if (route.id === "legacy-bridge") {
    if (cctpFeeUsdc !== null) throw new Error("Legacy deposit cannot use a CCTP fee");
    const data = encodeFunctionData({
      abi: erc20Abi,
      functionName: "transfer",
      args: [route.deposit.bridgeAddress, amountUnits],
    });
    txHash = await sendEvmTransaction({
      provider,
      chainId: route.chainId,
      tx: {
        from: wallet.address,
        to: route.balance.tokenAddress,
        data,
        ...(await readFeeOverrides(provider)),
      },
    });
  } else {
    const feeUnits = toUsdcUnits(cctpFeeUsdc, route.balance.decimals);
    // 本地钱包 master 交 CCTP 入金意图（父票 SIGLA-1492 决策 13）：EIP-3009 授权、calldata 与签名全在原生侧生成，
    // 授权签名不出原生；JS 组装两签只留给 Privy / 外部钱包腿。
    txHash = wallet.nativeConfirmation
      ? await wallet.nativeConfirmation.sendCctpDeposit({
          chainId: route.chainId,
          amount: amountUnits,
          maxFee: feeUnits,
        })
      : await executeCctpDeposit(provider, wallet, route, amountUnits, feeUnits);
  }

  if (typeof txHash !== "string" || !txHash.startsWith("0x")) {
    throw new Error("executeDeposit: provider returned non-hex tx hash");
  }
  return {
    txHash: txHash as `0x${string}`,
    routeId: route.id,
    amountUnits,
    feeUsdc: route.id === "cctp" ? (cctpFeeUsdc ?? "") : "0",
    netUsdc: netDepositForRoute(route, amountUsdc, cctpFeeUsdc).toFixed(),
  };
}
