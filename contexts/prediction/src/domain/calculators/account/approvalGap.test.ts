import { describe, expect, it } from "vitest";

import { hasApprovalGap } from "./approvalGap";

const ok = (approved: boolean) => ({ ok: true, approved });
const failed = { ok: false, approved: false };

describe("hasApprovalGap", () => {
  it("全部已授权 → 无缺口", () => {
    expect(hasApprovalGap([ok(true), ok(true), ok(true), ok(true)])).toBe(false);
  });

  it("任一项未授权 → 有缺口（授权集是 AND，缺一项就下不了单）", () => {
    expect(hasApprovalGap([ok(true), ok(true), ok(false), ok(true)])).toBe(true);
  });

  it("🔴 读失败不算缺口——RPC 抖一下不该把已设置好的用户打回去重跑 setup", () => {
    expect(hasApprovalGap([failed, failed, failed, failed])).toBe(false);
    expect(hasApprovalGap([ok(true), failed])).toBe(false);
  });

  it("读失败与真缺口并存时，真缺口仍然胜出", () => {
    expect(hasApprovalGap([failed, ok(false)])).toBe(true);
  });

  it("空读数 → 无缺口（没有证据就不指控）", () => {
    expect(hasApprovalGap([])).toBe(false);
  });
});
