import { describe, expect, it } from "vitest";
import type { z } from "zod";

import type { DeepReadonly } from "@sigla/contract-kit";

import * as contract from "./contract";
import type {
  RoutineDetailView,
  RoutineView,
} from "./domain/value-objects/routine/routineProtocol";
import type {
  RoutineWebhookAddress,
  WebhookDeliveryView,
} from "./domain/value-objects/routine/webhookDelivery";

// 契约 ⇄ 领域的双向一致（ADR-0319，SIG-228；随能力 context 拆分各守各的，SIG-51）：领域值赋得进契约的入参形（服务端出口不丢字段、
// 类型对得上），契约解析出的形赋得回领域类型（客户端拿到的就是领域类型）。改了领域类型而契约没跟上 → 这里编译不过。
function conforms<S extends z.ZodType, T>(
  ..._check: [
    [DeepReadonly<T>] extends [DeepReadonly<z.input<S>>] ? true : never,
    [z.output<S>] extends [T] ? true : never,
  ]
): void {
  // 只在编译期起作用：两个实参的类型就是断言
}

describe("routines 契约与领域同形（编译期）", () => {
  it("视图双向可赋值", () => {
    conforms<typeof contract.routineViewSchema, RoutineView>(true, true);
    conforms<typeof contract.routineDetailViewSchema, RoutineDetailView>(true, true);
    conforms<typeof contract.webhookDeliveryViewSchema, WebhookDeliveryView>(true, true);
    conforms<typeof contract.routineWebhookAddressSchema, RoutineWebhookAddress>(true, true);
    expect(true).toBe(true);
  });
});
