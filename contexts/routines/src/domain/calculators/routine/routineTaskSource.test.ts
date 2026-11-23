import { describe, expect, it } from "vitest";

import { proposedTaskSource } from "./routineTaskSource";

const CLEAN = { tainted: false, customContext: false };

describe("proposedTaskSource（确认卡落库的 task 来源，SIGLA-2027）", () => {
  it("来源 Run 干净、提案时也没打污染 / 端点理由码：可信，记来源 Run", () => {
    expect(
      proposedTaskSource({ sourceRunId: "run1", reasonCodes: ["per_trade_confirmation"] }, CLEAN),
    ).toEqual({ sourceRunId: "run1", untrusted: false });
  });

  it("提案时上下文污染或端点来源（理由码），即使来源 Run 现在看起来干净：不可信", () => {
    expect(
      proposedTaskSource({ sourceRunId: "run1", reasonCodes: ["tainted_context"] }, CLEAN),
    ).toEqual({ sourceRunId: "run1", untrusted: true });
    expect(
      proposedTaskSource({ sourceRunId: "run1", reasonCodes: ["custom_endpoint"] }, CLEAN),
    ).toEqual({ sourceRunId: "run1", untrusted: true });
  });

  it("来源 Run 污染（含传递）/ 端点来源 / 查不到：不可信", () => {
    const approval = { sourceRunId: "run1", reasonCodes: [] };
    expect(proposedTaskSource(approval, { tainted: true, customContext: false }).untrusted).toBe(
      true,
    );
    expect(proposedTaskSource(approval, { tainted: false, customContext: true }).untrusted).toBe(
      true,
    );
    expect(proposedTaskSource(approval, null).untrusted).toBe(true);
    expect(proposedTaskSource({ sourceRunId: null, reasonCodes: [] }, null)).toEqual({
      sourceRunId: null,
      untrusted: true,
    });
  });
});
