/**
 * mapActivity — Data API activity DTO → domain `PredictionActivity` 的**防腐边界 mapper**（ACL）。
 *
 * 同 `mapPosition`：丢弃 `proxyWallet`（纯回显、非事实）、空串归 null、数值交给 entity 归一。
 *
 * 🔴 本 mapper 的特殊压力：**每种 type 填哪些字段极不均质**（FINDINGS §4）⇒
 * **缺席的字段必须映成 `null`，不能吞成 0 / 空串**——`REDEEM` 行没有 `price`，
 * 吞成 0 会渲出「成交价 $0.00」，那是编造（`REDEEM` 确实可以 `usdcSize=0`，两者会混淆）。
 *
 * React-free（infrastructure 层铁律）。
 */
import {
  PredictionActivity,
  type PredictionActivitySide,
} from "../../domain/entities/PredictionActivity";
import type { DataApiActivityDto } from "./dataApiDto";

/** `side` 只认实测的两个值；其余（含**空串**哨兵）→ null（**缺 ≠ BUY**）。 */
function mapSide(raw: string | null | undefined): PredictionActivitySide | null {
  if (raw === "BUY" || raw === "SELL") return raw;
  return null;
}

/**
 * 🔴 **`price` 只在 `TRADE` 行有意义**——这是本 mapper 最容易写错的一行。
 *
 * FINDINGS §4 记的是「`REDEEM`/`MERGE`/`REWARD` 的 `price` 为**空**」，但实测线上格式是
 * **`price: 0`（数字零哨兵），不是字段缺席**（同理 `side: ""` / `asset: ""` / `outcome: ""`）。
 * ⇒ `dto.price ?? null` **接不住**（`0 ?? null` = `0`），会让 `REDEEM` 行渲出「成交价 $0.00」
 * ——而 `REDEEM` 的 `usdcSize` **确实可以是 0**（输家侧兑 $0，18/153），两个 0 会被混淆成同一回事。
 * ⇒ 唯一诚实的映射：**非 `TRADE` 一律 `null`**（那些行本就无从谈「成交价」）。
 */
function mapPrice(dto: DataApiActivityDto): number | string | null {
  if (dto.type !== "TRADE") return null;
  return dto.price ?? null;
}

/**
 * 单行映射；**缺 `type`（无从判断行形态）→ null**（该行丢弃，由调用方过滤）。
 *
 * `type` 是**唯一**的必需字段——刻意不校验其余任何字段：`REWARD` 连 `title`/`conditionId` 都没有，
 * 任何「字段齐全」的校验都会把合法行误杀。
 */
export function mapActivity(dto: DataApiActivityDto): PredictionActivity | null {
  if (!dto.type) return null;

  // Data API 不给行 id ⇒ 自造组合键。`transactionHash` 缺席时退到 type+timestamp+size
  // （React key 用；同一 tx 内的多腿靠 asset/outcome 再区分）。
  const id = [
    dto.transactionHash ?? "notx",
    dto.timestamp ?? "0",
    dto.type,
    dto.asset ?? dto.conditionId ?? "",
  ].join(":");

  return new PredictionActivity({
    id,
    type: dto.type,
    timestamp: dto.timestamp ?? 0,
    size: dto.size ?? 0,
    usdcSize: dto.usdcSize ?? 0,
    // 🔴 见 `mapPrice`：非-TRADE 的 `price` 是 **0 哨兵**而非缺席，`?? null` 接不住。
    price: mapPrice(dto),
    side: mapSide(dto.side),
    // `||` 而非 `??`：空串 title 视为「无市场」（account-credit 形态）。
    title: dto.title?.trim() || null,
    icon: dto.icon || null,
    eventSlug: dto.eventSlug || null,
    outcome: dto.outcome?.trim() || null,
  });
}
