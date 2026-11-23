/**
 * mapPosition — Data API position DTO → domain `PredictionPosition` 的**防腐边界 mapper**
 * （ACL，ADR-0065 Addendum 6）。
 *
 * 边界在此处一次性完成三件事，下游永不再碰：
 * 1. 🔴 **丢弃 `proxyWallet`**——它是查询参数的纯回显、不是事实（CONTEXT.md §`proxyWallet` 是个谎）。
 *    地址在下游的名字叫 `PredictionAccount`，且**只从我们自己传的查询参数来**，不从响应读。
 * 2. **空串 `icon` → `null`**（实测 23% 是空串）——防空串 src 泄漏到 `<img>`（同 `mapGammaEvent` 的既有做法）。
 * 3. 数值原样传给 entity（`safeBN` 在 entity 内归一，同 `mapGammaEvent` 的分工）。
 *
 * React-free（infrastructure 层铁律）。
 */
import { PredictionPosition } from "../../domain/entities/PredictionPosition";
import type { DataApiPositionDto } from "./dataApiDto";

/**
 * 单行映射；**缺 `asset`（identity，无法定位/去重）→ null**（该行丢弃，由调用方过滤）。
 *
 * 其余字段一律兜底：Data API 的行来自公开索引，缺字段是常态而非异常
 * （实测 `icon` 空串 23%、`REDEEM` 侧多列为空），一行的瑕疵不该让整页炸。
 */
export function mapPosition(dto: DataApiPositionDto): PredictionPosition | null {
  if (!dto.asset) return null;
  return new PredictionPosition({
    asset: dto.asset,
    conditionId: dto.conditionId ?? "",
    size: dto.size ?? 0,
    avgPrice: dto.avgPrice ?? 0,
    initialValue: dto.initialValue ?? 0,
    currentValue: dto.currentValue ?? 0,
    cashPnl: dto.cashPnl ?? 0,
    percentPnl: dto.percentPnl ?? 0,
    totalBought: dto.totalBought ?? 0,
    realizedPnl: dto.realizedPnl ?? 0,
    curPrice: dto.curPrice ?? 0,
    // 缺字段按「未结算」兜底：把未知行渲成「已定局」是更坏的谎（它会让盈亏看起来不会再变）。
    redeemable: dto.redeemable ?? false,
    title: (dto.title ?? "").trim(),
    // `||` 而非 `??`：空串 icon 视为「无图」（实测 23%）→ null → 缩略图兜底。
    icon: dto.icon || null,
    eventSlug: dto.eventSlug || null,
    outcome: (dto.outcome ?? "").trim(),
  });
}
