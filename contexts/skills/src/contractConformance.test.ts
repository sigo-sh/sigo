import { describe, expect, it } from "vitest";
import type { z } from "zod";

import type { DeepReadonly } from "@sigla/contract-kit";

import * as contract from "./contract";
import type { SkillActivityView } from "./domain/skills/skillAudit";
import type {
  SkillRevocationPreview,
  SkillRevocationRoot,
  SkillRevocationStepView,
} from "./domain/skills/skillLineage";
import type {
  OfficialSkillContentView,
  OfficialSkillEntry,
  SkillDetail,
  SkillLibrarySnapshot,
  SkillVersionContent,
  SkillVersionSummary,
} from "./domain/skills/skillProtocol";
import type { SkillWriteOutcome } from "./domain/skills/usage/skillWriteProtocol";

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

describe("skills 契约与领域同形（编译期）", () => {
  it("视图双向可赋值", () => {
    conforms<typeof contract.skillRevocationRootSchema, SkillRevocationRoot>(true, true);
    conforms<typeof contract.skillRevocationStepViewSchema, SkillRevocationStepView>(true, true);
    conforms<typeof contract.skillRevocationPreviewSchema, SkillRevocationPreview>(true, true);
    conforms<typeof contract.officialSkillEntrySchema, OfficialSkillEntry>(true, true);
    conforms<typeof contract.skillDetailSchema, SkillDetail>(true, true);
    conforms<typeof contract.skillLibrarySnapshotSchema, SkillLibrarySnapshot>(true, true);
    conforms<typeof contract.skillVersionSummarySchema, SkillVersionSummary>(true, true);
    conforms<typeof contract.skillVersionContentSchema, SkillVersionContent>(true, true);
    conforms<typeof contract.officialSkillContentViewSchema, OfficialSkillContentView>(true, true);
    conforms<typeof contract.skillActivityViewSchema, SkillActivityView>(true, true);
    conforms<typeof contract.skillWriteOutcomeSchema, SkillWriteOutcome>(true, true);
    expect(true).toBe(true);
  });
});
