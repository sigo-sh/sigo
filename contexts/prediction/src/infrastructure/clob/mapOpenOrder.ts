/**
 * mapOpenOrder — CLOB `getOpenOrders` DTO → domain `PredictionOrder` 的**防腐边界 mapper**（ACL）。
 *
 * 同 `mapPosition`/`mapActivity`：数值归一交给 entity（safeBN），空串归 null，语义在此处钉死。
 *
 * 🔴 两处易错点：
 * - **expiration**：`order_type` 非 `GTD` 或 `expiration` 为 `"0"`/空 → **永不过期**（`null`）。仅 GTD 且
 *   有正值时才是真到期时刻——CLOB `expiration` 是 **unix 秒**，×1000 转 ms（下游统一 ms）。
 * - **side**：CLOB 只发 `BUY`/`SELL`；大小写归一后非 `SELL` 即 `BUY`（不臆造第三态）。
 *
 * 富化元数据（`title`/`subtitle`/`icon`）由调用方从 Gamma join 后传入 `meta`；缺则 entity 存 null、
 * 整行降级为占位（绝不因富化失败而丢挂单——挂单是用户真实挂着的钱）。
 *
 * React-free（infrastructure 层铁律）。
 */
import {
  PredictionOrder,
  type OrderMarketMeta,
  type PredictionOrderSide,
} from "../../domain/entities/PredictionOrder";
import type { ClobOpenOrderDto } from "./createClobOrdersClient";

const MS_PER_SEC = 1000;

/** CLOB 只发 `BUY`/`SELL`（大小写归一）；非 SELL 即 BUY（不臆造第三态）。 */
function mapSide(raw: string | null | undefined): PredictionOrderSide {
  return (raw ?? "").toUpperCase() === "SELL" ? "SELL" : "BUY";
}

/**
 * 到期时刻（unix ms）；`null` = 永不过期。
 *
 * 🔴 只有 `GTD` 且 `expiration` 为正才是真到期。GTC / `"0"` / 缺 / 脏值 → null（until-cancelled）。
 * Sigla 只造 GTC ⇒ 本仓挂单恒 null；GTD 分支是为「别处挂的单」也如实显示到期时间。
 */
function mapExpirationMs(dto: ClobOpenOrderDto): number | null {
  if ((dto.order_type ?? "").toUpperCase() !== "GTD") return null;
  const seconds = Number(dto.expiration);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return seconds * MS_PER_SEC;
}

export function mapOpenOrder(dto: ClobOpenOrderDto, meta?: OrderMarketMeta): PredictionOrder {
  return new PredictionOrder({
    id: dto.id,
    asset: dto.asset_id,
    conditionId: dto.market,
    side: mapSide(dto.side),
    // 空串 outcome 归一为空串（entity 不解释 label，UI 中性渲染）。
    outcome: dto.outcome?.trim() ?? "",
    // 线上是字符串金额；缺 → 0 交给 safeBN（entity 内归一）。
    price: dto.price ?? 0,
    originalSize: dto.original_size ?? 0,
    sizeMatched: dto.size_matched ?? 0,
    expirationMs: mapExpirationMs(dto),
    status: dto.status ?? "",
    title: meta?.title ?? null,
    subtitle: meta?.subtitle ?? null,
    icon: meta?.icon ?? null,
  });
}
