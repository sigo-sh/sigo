/**
 * mapMarketMeta — Gamma `/markets` DTO → `OrderMarketMeta`（挂单行富化）的**防腐边界 mapper**（ACL）。
 *
 * 挑选规则（实测字段语义）：
 * - **title** = 市场 `question`（主标题）；缺则退父事件 `title`。
 * - **subtitle** = 父事件 `title`（与 title 不同才显——给多结果事件补上下文，如
 *   "Will Abiy Ahmed be next PM?" 下补 "Next Prime Minister of Ethiopia?"）；无父事件则退 `groupItemTitle`。
 * - **icon** = 市场 `image`/`icon`，缺则父事件 `image`/`icon`；空串一律归 null（防空 src 泄漏进 <img>）。
 *
 * 全字段可缺 → 对应 null（整体降级，见 `PredictionOrder` OrderMarketMeta docblock）。React-free。
 */
import type { OrderMarketMeta } from "../../../domain/entities/PredictionOrder";
import type { GammaMarketMetaDto } from "./gammaDto";

/** 空串 / 纯空白 → null，否则 trim 后的值。 */
function cleanText(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  return trimmed ? trimmed : null;
}

export function mapMarketMeta(dto: GammaMarketMetaDto): OrderMarketMeta {
  const question = cleanText(dto.question);
  const event = dto.events?.[0];
  const eventTitle = cleanText(event?.title);
  const title = question ?? eventTitle;
  // 副标题优先父事件标题（与主标题不同才有信息量）；否则退候选名。
  const subtitle = eventTitle && eventTitle !== title ? eventTitle : cleanText(dto.groupItemTitle);
  const icon =
    cleanText(dto.image) ??
    cleanText(dto.icon) ??
    cleanText(event?.image) ??
    cleanText(event?.icon);
  return { title, subtitle, icon };
}
