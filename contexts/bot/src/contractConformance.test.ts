import { describe, expect, it } from "vitest";
import type { z } from "zod";

import type { KeyFailure, ModelAccessMode } from "@sigla/agent-tooling";
import type { DeepReadonly } from "@sigla/contract-kit";

import type { UsageView } from "./application/usage/usageWire";
import * as contract from "./contract";
import type { ApprovalView } from "./domain/value-objects/approvalProtocol";
import type { BotAvatar } from "./domain/value-objects/botAvatar";
import type { BotView, ModelAccessView, RunView } from "./domain/value-objects/chatProtocol";
import type {
  ProfileEntryView,
  ProfileSnapshot,
  ProfileWriteOutcome,
} from "./domain/value-objects/proposalProtocol";

// 契约 ⇄ 领域的双向一致（ADR-0319，SIG-228）：契约不能 import domain，响应视图由 TS 编译器从领域类型生成后各存一份；这里在 tsc
// 层面守两边——领域值赋得进契约的入参形（服务端出口不丢字段、类型对得上），契约解析出的形赋得回领域类型（客户端拿到的就是领域
// 类型，不另手写线上类型）。改了领域类型而契约没跟上 → 这里编译不过。
function conforms<S extends z.ZodType, T>(
  ..._check: [
    [DeepReadonly<T>] extends [DeepReadonly<z.input<S>>] ? true : never,
    [z.output<S>] extends [T] ? true : never,
  ]
): void {
  // 只在编译期起作用：两个实参的类型就是断言
}

describe("bot 契约与领域同形（编译期）", () => {
  it("账户面视图双向可赋值", () => {
    conforms<typeof contract.modelAccessModeSchema, ModelAccessMode>(true, true);
    conforms<typeof contract.keyFailureSchema, KeyFailure>(true, true);
    conforms<typeof contract.usageViewSchema, UsageView>(true, true);
    conforms<typeof contract.modelAccessViewSchema, ModelAccessView>(true, true);
    conforms<typeof contract.profileEntryViewSchema, ProfileEntryView>(true, true);
    conforms<typeof contract.profileSnapshotSchema, ProfileSnapshot>(true, true);
    conforms<typeof contract.profileWriteOutcomeSchema, ProfileWriteOutcome>(true, true);
    expect(true).toBe(true);
  });

  it("bot / Run / Routine / webhook / 确认卡视图双向可赋值", () => {
    conforms<typeof contract.botAvatarSchema, BotAvatar>(true, true);
    conforms<typeof contract.botViewSchema, BotView>(true, true);
    // Run 的 `hits` 在核心是不透明载荷（内容归 routines，SIG-51），线上形状由契约逐字段描述：这一项不比
    const runView = contract.runViewSchema.omit({ hits: true });
    conforms<typeof runView, Omit<RunView, "hits">>(true, true);
    conforms<typeof contract.approvalViewSchema, ApprovalView>(true, true);
    expect(true).toBe(true);
  });
});
