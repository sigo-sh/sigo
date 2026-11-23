// 群标识互斥（SIGLA-2313）：官方 × 诈骗 / 冒充、诈骗 × 冒充不能同时成立。
import { describe, expect, it } from "vitest";

import { applyGroupOpsFlags, groupOpsWarned } from "./groupOps";

const NONE = { official: false, scam: false, impersonation: false };

describe("群标识互斥", () => {
  it("官方与诈骗 / 冒充互斥，诈骗与冒充互斥", () => {
    expect(applyGroupOpsFlags(NONE, { official: true })).toMatchObject({
      ok: true,
      flags: { official: true },
    });
    expect(applyGroupOpsFlags({ ...NONE, official: true }, { scam: true })).toEqual({
      ok: false,
      error: "FLAG_CONFLICT",
    });
    expect(applyGroupOpsFlags({ ...NONE, official: true }, { impersonation: true })).toEqual({
      ok: false,
      error: "FLAG_CONFLICT",
    });
    expect(applyGroupOpsFlags({ ...NONE, scam: true }, { impersonation: true })).toEqual({
      ok: false,
      error: "FLAG_CONFLICT",
    });
  });

  it("摘掉冲突标识后可以挂另一个", () => {
    expect(
      applyGroupOpsFlags({ ...NONE, scam: true }, { scam: false, impersonation: true }),
    ).toMatchObject({ ok: true, flags: { scam: false, impersonation: true } });
    expect(
      applyGroupOpsFlags({ ...NONE, official: true }, { official: false, scam: true }),
    ).toMatchObject({ ok: true, flags: { official: false, scam: true } });
  });

  it("诈骗 / 冒充任一 = 警示", () => {
    expect(groupOpsWarned(NONE)).toBe(false);
    expect(groupOpsWarned({ scam: false, impersonation: false })).toBe(false);
    expect(groupOpsWarned({ scam: true, impersonation: false })).toBe(true);
    expect(groupOpsWarned({ scam: false, impersonation: true })).toBe(true);
  });
});
