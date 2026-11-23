import { z } from "zod";

import {
  DEFAULT_HL_PLACE_ORDERS_MAX,
  HL_PLACE_ORDERS_HARD_MAX,
  HL_PLACE_ORDERS_MIN,
} from "../protocol/hlOrdersProtocol";

/**
 * `hl__place_orders` 一批至多几笔的运营参数（ADR-0260 §3）：取自运营配置对象（现为 KV `BOT_CONFIG.computer`，带 `v: 1`，多余键放过）的
 * `placeOrdersMax` 键，缺省 10，可调到 [2, 20]（20 = 入参 schema 硬顶）。SIG-87 从 bot 的 `ComputerConfigSchema` 拆来（SIG-78 split）。
 */
const PlaceOrdersConfigSchema = z.looseObject({
  v: z.literal(1),
  placeOrdersMax: z.int().min(HL_PLACE_ORDERS_MIN).max(HL_PLACE_ORDERS_HARD_MAX).optional(),
});

/** `hl__place_orders` 笔数上限：缺键 / 读失败 / 非法用缺省 10（ADR-0260 §3）。 */
export function placeOrdersMaxOf(raw: unknown): number {
  const parsed = PlaceOrdersConfigSchema.safeParse(raw);
  return (parsed.success ? parsed.data.placeOrdersMax : undefined) ?? DEFAULT_HL_PLACE_ORDERS_MAX;
}
