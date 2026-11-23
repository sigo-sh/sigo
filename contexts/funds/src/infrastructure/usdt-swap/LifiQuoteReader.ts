/**
 * LifiQuoteReader — LI.FI `GET /v1/quote` 的 ACL（SIGLA-879）。
 *
 * quote 里的 `transactionRequest` 是**要让用户原样签发的交易**，所以本 reader 不只是解码，还是
 * 防篡改闸：链、进出 token、输入额、收款方、value 任一与请求不符 ⇒ 整条拒收（`invalid`），绝不
 * 「修正」后再用。尤其收款方必须是用户自己的钱包——bridge2 按发送方入账，产出若直接打给 bridge2
 * 会入到 LI.FI 合约名下（ADR-0145 决策 5）。
 * wire 形态见 `.scratch/multi-asset-funding/FINDINGS.md`「SIGLA-879 spike」。
 */
import BigNumber from "bignumber.js";
import ky from "ky";

import type { Address } from "@sigla/shared-kernel";

import type { UsdtSwapQuote } from "../../domain/usdt-swap/UsdtSwapQuote";
import { decodeLifiSwapCalldata } from "./lifiCalldata";
import type { UsdtSwapConfig } from "./usdtSwapConfig";

export type LifiJsonGetter = (url: string) => Promise<unknown>;

const getJson: LifiJsonGetter = (url) => ky.get(url, { retry: 0 }).json();

export class UsdtSwapQuoteError extends Error {
  readonly kind: "unavailable" | "invalid";

  constructor(kind: "unavailable" | "invalid", message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "UsdtSwapQuoteError";
    this.kind = kind;
  }
}

export interface ReadUsdtSwapQuoteParams {
  readonly config: UsdtSwapConfig;
  readonly fromAddress: Address;
  readonly fromAmountUnits: bigint;
  /** 当前 USDC deposit route 的余额 token（swap 产出必须正是它）。 */
  readonly usdc: { readonly address: Address; readonly decimals: number };
  readonly get?: LifiJsonGetter;
}

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const UNITS_RE = /^\d+$/;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function invalid(detail: string): never {
  throw new UsdtSwapQuoteError("invalid", `LI.FI quote rejected: ${detail}`);
}

function sameAddress(value: unknown, expected: string): boolean {
  return typeof value === "string" && value.toLowerCase() === expected.toLowerCase();
}

function readAddress(value: unknown, field: string): Address {
  if (typeof value !== "string" || !ADDRESS_RE.test(value)) invalid(`${field} is not an address`);
  return value as Address;
}

function readUnits(value: unknown, field: string): BigNumber {
  if (typeof value !== "string" || !UNITS_RE.test(value)) invalid(`${field} is not integer units`);
  return new BigNumber(value);
}

/** hex / 十进制串都可能出现；只接受能证明为 0 的值。 */
function isZeroValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value !== "string") return false;
  return /^(0x0*|0)$/i.test(value);
}

function quoteUrl(params: ReadUsdtSwapQuoteParams): string {
  const { config, fromAddress, fromAmountUnits, usdc } = params;
  const query = new URLSearchParams({
    fromChain: String(config.chainId),
    toChain: String(config.chainId),
    fromToken: config.usdtAddress,
    toToken: usdc.address,
    fromAddress,
    // 显式钉死收款方 = 用户钱包，不依赖 LI.FI「缺省 = fromAddress」的隐式行为。
    toAddress: fromAddress,
    fromAmount: fromAmountUnits.toString(),
    slippage: config.slippage,
    integrator: config.integrator,
  });
  return `${config.quoteUrl}?${query.toString()}`;
}

export function decodeUsdtSwapQuote(wire: unknown, params: ReadUsdtSwapQuoteParams): UsdtSwapQuote {
  const { config, fromAddress, fromAmountUnits, usdc } = params;
  const root = record(wire);
  const action = record(root?.["action"]);
  const estimate = record(root?.["estimate"]);
  const tx = record(root?.["transactionRequest"]);
  if (!root || !action || !estimate || !tx)
    invalid("missing action / estimate / transactionRequest");

  const fromToken = record(action["fromToken"]);
  const toToken = record(action["toToken"]);
  if (action["fromChainId"] !== config.chainId || action["toChainId"] !== config.chainId) {
    invalid("chain mismatch");
  }
  if (!sameAddress(fromToken?.["address"], config.usdtAddress)) invalid("fromToken mismatch");
  if (!sameAddress(toToken?.["address"], usdc.address)) invalid("toToken mismatch");
  if (toToken?.["decimals"] !== usdc.decimals) invalid("toToken decimals mismatch");
  if (action["fromAmount"] !== fromAmountUnits.toString()) invalid("fromAmount mismatch");
  if (!sameAddress(action["toAddress"], fromAddress)) invalid("recipient is not the wallet");

  if (tx["chainId"] !== config.chainId) invalid("transaction chain mismatch");
  if (!isZeroValue(tx["value"])) invalid("transaction carries native value");
  const data = tx["data"];
  if (typeof data !== "string" || !/^0x[0-9a-fA-F]+$/.test(data)) invalid("transaction data");
  const gas = tx["gasLimit"];

  const toAmount = readUnits(estimate["toAmount"], "toAmount");
  const toAmountMin = readUnits(estimate["toAmountMin"], "toAmountMin");
  if (toAmountMin.isGreaterThan(toAmount) || toAmountMin.isZero()) invalid("toAmountMin range");

  const approvalAddress = readAddress(estimate["approvalAddress"], "approvalAddress");
  const to = readAddress(tx["to"], "transaction.to");
  // spender 与交易目标都只能是 LI.FI Diamond。
  if (!sameAddress(approvalAddress, config.lifiDiamondAddress))
    invalid("approvalAddress is not LI.FI Diamond");
  if (!sameAddress(to, config.lifiDiamondAddress))
    invalid("transaction target is not LI.FI Diamond");

  // 真正要签的是 calldata：JSON 元数据与它是两份独立来源，必须解码后逐项对一遍（SIGLA-1398 包 H）。
  // 未知 selector fail closed——聚合路由的 swap 路径逐次不同，但入口 facet 只有已知几个。
  const calldata = decodeLifiSwapCalldata(data as `0x${string}`);
  if (calldata === null) invalid("unsupported or malformed swap calldata");
  if (!sameAddress(calldata.receiver, fromAddress)) invalid("calldata receiver is not the wallet");
  if (new BigNumber(calldata.minAmountOut.toString()).isLessThan(toAmountMin)) {
    invalid("calldata minAmountOut is below quoted toAmountMin");
  }
  if (!sameAddress(calldata.sendingAssetId, config.usdtAddress)) invalid("calldata input token");
  if (calldata.fromAmount !== fromAmountUnits) invalid("calldata input amount");
  if (!sameAddress(calldata.receivingAssetId, usdc.address)) invalid("calldata output token");

  return {
    fromAmountUnits,
    toAmountUsdc: toAmount.shiftedBy(-usdc.decimals).toFixed(),
    toAmountMinUsdc: toAmountMin.shiftedBy(-usdc.decimals).toFixed(),
    slippage: config.slippage,
    approvalAddress,
    transaction: {
      to,
      data: data as `0x${string}`,
      chainId: config.chainId,
      gas: typeof gas === "string" && /^0x[0-9a-fA-F]+$/.test(gas) ? (gas as `0x${string}`) : null,
    },
  };
}

export async function readUsdtSwapQuote(params: ReadUsdtSwapQuoteParams): Promise<UsdtSwapQuote> {
  let wire: unknown;
  try {
    wire = await (params.get ?? getJson)(quoteUrl(params));
  } catch (error) {
    throw new UsdtSwapQuoteError("unavailable", "LI.FI quote unavailable", { cause: error });
  }
  return decodeUsdtSwapQuote(wire, params);
}
