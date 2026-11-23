/**
 * Across Protocol `/hyperliquid-transfers` 读仓（SIGLA-1305）——HyperEVM 路由的 USDC 充提桥腿。
 *
 * 非 HL endpoint，无官方公开文档；判官是官方 testnet bundle `ZM`（`${acrossApiUrl}/hyperliquid-transfers
 * ?direction=in|out&user=<address>`）+ 本仓 testnet 实测（`0x7fea…d824` 账户逐条与
 * `userNonFundingLedgerUpdates` 的 `send` delta `nonce` 字段对上）。读失败交空数组，不抛错——
 * 调用方（headless）据此让桥腿行退回 SIGLA-1286 既有的泛化语义，表格不因第三方 API 故障白屏。
 */
import ky from "ky";

import type { Address } from "@sigla/shared-kernel";

import type { AcrossBridgeLegRecord } from "../domain/calculators/PortfolioTransferClassifier";

export type AcrossTransferDirection = "in" | "out";

type JsonGetter = (url: string, searchParams: Record<string, string>) => Promise<unknown>;

async function getJson(url: string, searchParams: Record<string, string>): Promise<unknown> {
  return ky.get(url, { searchParams }).json();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function nullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseRecord(raw: unknown): AcrossBridgeLegRecord | null {
  if (!isRecord(raw) || typeof raw["nonce"] !== "string") return null;
  return {
    nonce: raw["nonce"],
    originChainId: nullableNumber(raw["originChainId"]),
    destinationChainId: nullableNumber(raw["destinationChainId"]),
    depositTxnRef: nullableString(raw["depositTxnRef"]),
    fillTxnRef: nullableString(raw["fillTxnRef"]),
  };
}

/**
 * 取某方向（充 `in` / 提 `out`）的桥腿记录。`baseUrl` 由调用方传平台 runtime 的 `network.getAcrossIndexerApiUrl()`
 * （mainnet/testnet 分流，见 `NetworkConfig`），与本仓其余 HL endpoint 的网络切换口径一致。
 */
export async function fetchAcrossHyperliquidTransfers(
  baseUrl: string,
  direction: AcrossTransferDirection,
  address: Address,
  request: JsonGetter = getJson,
): Promise<ReadonlyArray<AcrossBridgeLegRecord>> {
  const response = await request(`${baseUrl}/hyperliquid-transfers`, {
    direction,
    user: address.toLowerCase(),
  });
  if (!Array.isArray(response)) return [];
  return response.flatMap((item: unknown) => {
    const parsed = parseRecord(item);
    return parsed === null ? [] : [parsed];
  });
}
