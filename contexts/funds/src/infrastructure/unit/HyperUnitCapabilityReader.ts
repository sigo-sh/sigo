/**
 * HyperUnitCapabilityReader — Unit wire DTO 的 ACL（SIGLA-294 AC7）。
 *
 * 三个只读 endpoint 在此归一化为 domain 形状，wire 字段名与 vendor 特有的
 * erc20-* 变体一律不外泄：
 * - `GET /v2/estimate-fees`  → `FundingVendorQuotes`（逐 network 的 fee / ETA）
 * - `GET /gen/:src/:dst/:asset/:addr` → `UnitGeneratedAddress`
 * - `GET /operations/:address` → `UnitOperationRecord[]`
 * https://docs.hyperunit.xyz/developers/api
 *
 * 归一化一律 fail closed：字段缺失 / 类型不符即丢弃该条目，绝不填默认值——
 * 缺一格就会让上游 resolver 少一道漂移判据。
 *
 * ⚠️ `/operations/:address` 在本 context 里有**两个**解码器，是刻意的不是疏忽：
 * `core-token-send/HyperUnitProtocolReader` 的 `readHyperUnitProtocolReferences` 取的是
 * 另一个投影（protocol address / send nonce 的排除集），且**故意宽松**——它只要 operation
 * 里能抠出地址就收，字段残缺照收不误，因为漏一个地址就会让跨链 protocol address 冒充
 * 「另一个用户」出现在最近收款人里（丢币面）。本 reader 反过来必须严格：字段残缺的
 * operation 不该进生命周期读模型，否则会被当成一笔可追踪的转账。两者合并只能二选一地
 * 放松或收紧其中一侧，都是拿钱换 DRY。**Unit 改 payload 时两处都要改。**
 */
import ky from "ky";

import type { Address } from "@sigla/shared-kernel";

import type {
  FundingVendorQuote,
  FundingVendorQuotes,
} from "../../domain/funding-capability/resolveFundingCapabilities";
import type { UnitGeneratedAddress } from "../../domain/unit/UnitGeneratedAddress";
import type { UnitOperationRecord } from "../../domain/unit/UnitOperation";
import { isJsonRecord, parseJsonWithDecimalStrings, readWireString } from "./unitWireJson";

/** 注入口：默认走 ky，取 **原始文本**以便保数字精度解析。 */
export type UnitTextGetter = (url: string) => Promise<string>;

const getText: UnitTextGetter = (url) => ky.get(url).text();

function joinUrl(apiUrl: string, path: string): string {
  return `${apiUrl.replace(/\/$/, "")}${path}`;
}

/**
 * 普通链用裸驼峰字段名（`depositEta`），`ethereum-erc20` / `base-erc20` 这类纯 ERC-20 档
 * **只有** kebab-case 的 `erc20-` 前缀字段（`erc20-deposit-eta`，无驼峰变体，2026-09-26
 * 实测 `/v2/estimate-fees` 真实响应核实）——取不到就落 kebab 变体，两个都取不到才算缺失。
 */
function readQuoteField(record: Record<string, unknown>, key: string): string | null {
  const kebabKey = `erc20-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
  return readWireString(record, key) ?? readWireString(record, kebabKey);
}

/**
 * 费用只取人类可读的 `<direction>-fee-in-units`（ERC-20 档为 `erc20-` 前缀变体）。裸驼峰
 * `depositFee` / `withdrawalFee` 是链最小单位整数（BTC 为 sats、EVM 为 wei），直接当资产单位
 * 展示会差 1e8 / 1e18 倍（SIGLA-877 simulator 实拍「~715 BTC」，2026-09-27 testnet 响应核实：
 * `withdrawalFee: 715` ↔ `withdrawal-fee-in-units: 0.00000715`）。取不到可读值即缺失，不回落。
 */
function readQuoteFee(
  record: Record<string, unknown>,
  direction: "deposit" | "withdrawal",
): string | null {
  const key = `${direction}-fee-in-units`;
  return readWireString(record, key) ?? readWireString(record, `erc20-${key}`);
}

function toQuote(record: Record<string, unknown>): FundingVendorQuote | null {
  const depositFee = readQuoteFee(record, "deposit");
  const withdrawalFee = readQuoteFee(record, "withdrawal");
  const depositEta = readQuoteField(record, "depositEta");
  const withdrawalEta = readQuoteField(record, "withdrawalEta");
  if (depositFee === null || withdrawalFee === null) return null;
  if (depositEta === null || withdrawalEta === null) return null;
  return { depositFee, withdrawalFee, depositEta, withdrawalEta };
}

export async function readUnitVendorQuotes(
  apiUrl: string,
  request: UnitTextGetter = getText,
): Promise<FundingVendorQuotes> {
  const response = parseJsonWithDecimalStrings(await request(joinUrl(apiUrl, "/v2/estimate-fees")));
  if (!isJsonRecord(response)) throw new Error("Invalid HyperUnit estimate-fees response");

  const quotes = new Map<string, FundingVendorQuote>();
  for (const [network, value] of Object.entries(response)) {
    if (!isJsonRecord(value)) continue;
    const quote = toQuote(value);
    if (quote !== null) quotes.set(network, quote);
  }
  return { quotes };
}

export interface UnitAddressRequest {
  readonly sourceChain: string;
  readonly destinationChain: string;
  readonly asset: string;
  readonly destinationAddress: Address;
}

export async function readUnitGeneratedAddress(
  apiUrl: string,
  params: UnitAddressRequest,
  request: UnitTextGetter = getText,
): Promise<UnitGeneratedAddress> {
  const path = `/gen/${params.sourceChain}/${params.destinationChain}/${params.asset}/${params.destinationAddress}`;
  const response = parseJsonWithDecimalStrings(await request(joinUrl(apiUrl, path)));
  if (!isJsonRecord(response)) throw new Error("Invalid HyperUnit address response");

  const address = readWireString(response, "address");
  const status = readWireString(response, "status");
  if (address === null || status === null) throw new Error("Invalid HyperUnit address response");

  return { address, status };
}

function toOperation(record: Record<string, unknown>): UnitOperationRecord | null {
  const operationId = readWireString(record, "operationId");
  const state = readWireString(record, "state");
  const asset = readWireString(record, "asset");
  const sourceChain = readWireString(record, "sourceChain");
  const destinationChain = readWireString(record, "destinationChain");
  if (operationId === null || state === null || asset === null) return null;
  if (sourceChain === null || destinationChain === null) return null;

  return {
    operationId,
    state,
    asset,
    sourceChain,
    destinationChain,
    // 金额留 wire 原文（保数字精度解析已把数字字面量转成字符串）。
    sourceAmount: readWireString(record, "sourceAmount") ?? "",
    destinationFeeAmount: readWireString(record, "destinationFeeAmount") ?? "",
    sourceTxHash: readWireString(record, "sourceTxHash") ?? "",
    destinationTxHash: readWireString(record, "destinationTxHash") ?? "",
    opCreatedAt: readWireString(record, "opCreatedAt") ?? "",
  };
}

export async function readUnitOperations(
  apiUrl: string,
  user: Address,
  request: UnitTextGetter = getText,
): Promise<readonly UnitOperationRecord[]> {
  const response = parseJsonWithDecimalStrings(
    await request(joinUrl(apiUrl, `/operations/${user}`)),
  );
  if (!isJsonRecord(response) || !Array.isArray(response["operations"])) {
    throw new Error("Invalid HyperUnit operations response");
  }

  const operations: UnitOperationRecord[] = [];
  for (const raw of response["operations"]) {
    if (!isJsonRecord(raw)) continue;
    const operation = toOperation(raw);
    if (operation !== null) operations.push(operation);
  }
  return operations;
}
