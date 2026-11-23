/**
 * mapEventTrade — Data API event trades → `PredictionEventTrade` 的防腐边界。
 *
 * 这里是外部裸数进入金融域的唯一入口：price / size / timestamp 一次性归一为 BigNumber；未知 side、
 * 非有限数、越界价格、非正 size 或缺关键成交字段均 fail closed。数组映射只过滤残行，**绝不按
 * transactionHash 去重**。
 */
import { safeBNNullable } from "@sigla/shared-kernel";

import {
  PredictionEventTrade,
  type PredictionEventTradeSide,
} from "../../domain/entities/PredictionEventTrade";
import { resolveProfileDisplayName } from "../../domain/value-objects/profileDisplayName";
import type { DataApiEventTradeDto } from "./dataApiDto";

const WALLET_PATTERN = /^0x[a-fA-F0-9]{40}$/;
const TRANSACTION_PATTERN = /^0x[a-fA-F0-9]{64}$/;

function nonEmpty(value: string | null | undefined): string | null {
  const normalized = value?.trim() ?? "";
  return normalized === "" ? null : normalized;
}

function eventTradeSide(value: string | null | undefined): PredictionEventTradeSide | null {
  return value === "BUY" || value === "SELL" ? value : null;
}

function avatarUrl(dto: DataApiEventTradeDto): string | null {
  const candidate = nonEmpty(dto.profileImageOptimized) ?? nonEmpty(dto.profileImage);
  return candidate !== null && /^https?:\/\//i.test(candidate) ? candidate : null;
}

export function mapEventTrade(dto: DataApiEventTradeDto): PredictionEventTrade | null {
  const side = eventTradeSide(dto.side);
  const assetId = nonEmpty(dto.asset);
  const marketTitle = nonEmpty(dto.title);
  const outcome = nonEmpty(dto.outcome);
  const transactionHash = nonEmpty(dto.transactionHash);
  const price = safeBNNullable(dto.price);
  const size = safeBNNullable(dto.size);
  const timestamp = safeBNNullable(dto.timestamp);

  if (
    side === null ||
    assetId === null ||
    marketTitle === null ||
    outcome === null ||
    transactionHash === null ||
    !TRANSACTION_PATTERN.test(transactionHash) ||
    price === null ||
    !price.isFinite() ||
    price.isNegative() ||
    price.isGreaterThan(1) ||
    size === null ||
    !size.isFinite() ||
    !size.isGreaterThan(0) ||
    timestamp === null ||
    !timestamp.isFinite() ||
    !timestamp.isInteger() ||
    !timestamp.isGreaterThan(0)
  ) {
    return null;
  }

  const rawWallet = nonEmpty(dto.proxyWallet);
  const proxyWallet = rawWallet !== null && WALLET_PATTERN.test(rawWallet) ? rawWallet : null;
  return new PredictionEventTrade({
    proxyWallet,
    displayName: resolveProfileDisplayName({
      proxyWallet,
      name: nonEmpty(dto.name),
      pseudonym: nonEmpty(dto.pseudonym),
      // `/trades` 返回的是公开 profile 投影，没有 comments/holders 那个 visibility 字段。
      displayUsernamePublic: true,
    }),
    avatarUrl: avatarUrl(dto),
    side,
    assetId,
    price,
    size,
    timestamp,
    marketTitle,
    outcome,
    transactionHash: transactionHash.toLowerCase(),
  });
}

export function mapEventTrades(dtos: readonly DataApiEventTradeDto[]): PredictionEventTrade[] {
  return dtos.flatMap((dto) => {
    const trade = mapEventTrade(dto);
    return trade === null ? [] : [trade];
  });
}
