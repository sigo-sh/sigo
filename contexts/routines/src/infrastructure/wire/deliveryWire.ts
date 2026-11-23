import { z } from "zod";

import {
  RunDeliverySchema,
  type RunDelivery,
} from "../../domain/value-objects/routine/webhookDelivery";

// webhook 来件引用的线上解码（SIG-234 从核心的线程 wire 收回 routines）：核心只透传 Routine 输入消息 metadata 上的来件载荷，两壳用这里读。

/** 线上形状宽进：新服务端多带的键丢掉（落库形状才严格）；信号字段 / 说明的值仍按 domain schema 校验。 */
const RunDeliveryWireSchema = z.object(RunDeliverySchema.shape);

/** 来件引用：缺键 / null（定时 / 命中 Run、旧服务端）→ null；坏形状 → undefined。 */
export function decodeRunDelivery(value: unknown): RunDelivery | null | undefined {
  if (value === undefined || value === null) return null;
  const parsed = RunDeliveryWireSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
