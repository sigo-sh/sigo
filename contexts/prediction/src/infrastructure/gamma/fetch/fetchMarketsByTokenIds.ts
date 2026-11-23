/**
 * fetchMarketsByTokenIds — 按 clobTokenId 批量反查市场富化元数据（Orders tab 用）。
 *
 * CLOB `getOpenOrders` 只给 conditionId + tokenId ⇒ 挂单行的标题/缩略图靠这里从 Gamma `/markets`
 * 补齐。返回 **`conditionId → OrderMarketMeta` 的 Map**（键用 conditionId 而非 tokenId：一个市场的
 * Yes/No 两 token 共享同一元数据，按 conditionId 天然去重；挂单行按 `order.conditionId` join）。
 *
 * 🔴 **分块请求**（每块 ≤ `CHUNK`）：Gamma 对重复 query param 数量与 URL 长度都有上限，一个持仓多的
 * 账户挂单跨几十个市场时单发会撞墙。分块并发 + 合并——**任一块失败不拖垮其余**（该块对应的挂单降级
 * 为占位，符合「富化可缺」契约）。
 *
 * React-free（infrastructure 层铁律）。
 */
import type { OrderMarketMeta } from "../../../domain/entities/PredictionOrder";
import { gammaClient } from "../client/gammaClient";
import { toGammaLocale, type GammaLocale } from "../client/gammaLocale";
import type { GammaMarketMetaDto } from "../map/gammaDto";
import { mapMarketMeta } from "../map/mapMarketMeta";

/** 每块 token 数上限（保守值，避让 Gamma 的重复参数 / URL 长度上限）。 */
const CHUNK = 20;

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** 单块请求：撞错 → 返回空 Map（该块挂单降级为占位，不抛断整表）。 */
async function fetchChunk(
  tokenIds: readonly string[],
  locale?: GammaLocale,
  signal?: AbortSignal,
): Promise<Map<string, OrderMarketMeta>> {
  const searchParams = new URLSearchParams();
  for (const id of tokenIds) searchParams.append("clob_token_ids", id);
  if (locale !== undefined) searchParams.set("locale", locale);

  const map = new Map<string, OrderMarketMeta>();
  try {
    const dtos = await gammaClient
      .get("markets", { searchParams, ...(signal ? { signal } : {}) })
      .json<readonly GammaMarketMetaDto[]>();
    for (const dto of dtos) {
      if (!dto.conditionId) continue;
      map.set(dto.conditionId, mapMarketMeta(dto));
    }
  } catch {
    // 富化可缺：撞错的块对应挂单显占位（缩略图 + outcome），价/量/撤单照常。
  }
  return map;
}

/**
 * @param tokenIds 挂单涉及的 clobTokenId（去重后传入即可，内部不再去重）。
 * @returns `conditionId → OrderMarketMeta`；空输入 → 空 Map（不发请求）。
 */
export async function fetchMarketsByTokenIds(
  tokenIds: readonly string[],
  locale?: string,
  signal?: AbortSignal,
): Promise<Map<string, OrderMarketMeta>> {
  if (tokenIds.length === 0) return new Map();
  const gammaLocale = toGammaLocale(locale);
  const parts = await Promise.all(
    chunk(tokenIds, CHUNK).map((ids) => fetchChunk(ids, gammaLocale, signal)),
  );
  const merged = new Map<string, OrderMarketMeta>();
  for (const part of parts) for (const [key, value] of part) merged.set(key, value);
  return merged;
}
