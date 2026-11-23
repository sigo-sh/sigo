/**
 * mapPriceHistory — CLOB `/prices-history` DTO → domain `PricePoint[]` 的防腐边界 mapper（ACL）。
 *
 * `p`（float 0..1）经 `safeBN` 归一为 BigNumber；缺 `t` 的点丢弃、缺 `p` 兜底 0；`history` 缺失 / 非数组
 * → 空数组（图渲空态，不崩）。React-free（infrastructure 铁律）。
 */
import { safeBN } from "@sigla/shared-kernel";

import type { PricePoint } from "../../domain/entities/PricePoint";
import type { PricesHistoryDto } from "./clobDto";

export function mapPriceHistory(dto: PricesHistoryDto): PricePoint[] {
  // 注意：`Array.isArray` 会把 readonly 数组窄化成 `any[]`（TS 已知坑，泄漏 any）→ 用 null 守卫保留类型。
  const history = dto.history;
  if (!history) return [];
  return history.flatMap((point): PricePoint[] => {
    if (typeof point.t !== "number") return [];
    const p = typeof point.p === "number" ? point.p : 0;
    return [{ t: point.t, probability: safeBN(p) }];
  });
}
