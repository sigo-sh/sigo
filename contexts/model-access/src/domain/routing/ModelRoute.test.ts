import { describe, expect, it } from "vitest";

import { DEFAULT_HOSTED_ROUTES } from "../value-objects/model/hostedRouting";
import {
  byokSummaryModelId,
  hostedCandidates,
  hostedPurposeOf,
  modelAdmission,
  routeNoTraining,
  routeOrigin,
} from "./ModelRoute";

const RESETS = "2026-11-20T00:00:00.000Z";
const hosted = (
  patch: Partial<Extract<Parameters<typeof modelAdmission>[0], { mode: "hosted" }>> = {},
) =>
  ({
    mode: "hosted",
    allowanceExhausted: false,
    resetsAt: RESETS,
    circuit: "ok",
    routineCapReached: false,
    ...patch,
  }) as const;

// 对照表（SIG-141）：每条断言对应 apps/bot 集成测里守的一条路由规则，出处写在 it 名里。
describe("hostedPurposeOf", () => {
  it("Routine 来源走 routine，其余走 chat（hostedRouting：Routine 便宜档）", () => {
    expect(hostedPurposeOf("routine")).toBe("routine");
    expect(hostedPurposeOf("user")).toBe("chat");
  });
});

describe("modelAdmission：托管", () => {
  it("额度耗尽 → allowance_exhausted 带重置时刻（modelAccess / starterAllowance）", () => {
    expect(modelAdmission(hosted({ allowanceExhausted: true }), "submit")).toEqual({
      reason: "allowance_exhausted",
      resetsAt: RESETS,
    });
  });

  it("Routine 当日上限到了 → allowance_exhausted（hostedRouting 的 Routine 日内上限）", () => {
    expect(modelAdmission(hosted({ routineCapReached: true }), "call")?.reason).toBe(
      "allowance_exhausted",
    );
  });

  it("熔断只挡提交，已在跑的 Run 每次调用前不看（hostedCircuit）", () => {
    expect(modelAdmission(hosted({ circuit: "paused" }), "submit")).toEqual({
      reason: "hosted_unavailable",
      resetsAt: null,
    });
    expect(modelAdmission(hosted({ circuit: "paused" }), "call")).toBeNull();
  });

  it("额度耗尽先于熔断（先报所有者自己的，再报平台级）", () => {
    expect(
      modelAdmission(hosted({ allowanceExhausted: true, circuit: "paused" }), "submit")?.reason,
    ).toBe("allowance_exhausted");
  });

  it("一切正常放行", () => {
    expect(modelAdmission(hosted(), "submit")).toBeNull();
  });
});

describe("modelAdmission：BYOK", () => {
  it("槽空着 → no_credential；失效凭证照拦（keyFailureScope / credential）", () => {
    expect(modelAdmission({ mode: "byok", credential: null }, "submit")?.reason).toBe(
      "no_credential",
    );
    expect(
      modelAdmission(
        { mode: "byok", credential: { provider: "deepseek", status: "invalid_key" } },
        "call",
      ),
    ).toEqual({ reason: "invalid_key", resetsAt: null });
    expect(
      modelAdmission(
        { mode: "byok", credential: { provider: "deepseek", status: "out_of_credit" } },
        "call",
      )?.reason,
    ).toBe("out_of_credit");
  });

  it("可用凭证放行，且不受额度 / 熔断影响（BYOK 不扣平台额度）", () => {
    expect(
      modelAdmission(
        { mode: "byok", credential: { provider: "deepseek", status: "ok" } },
        "submit",
      ),
    ).toBeNull();
  });
});

describe("hostedCandidates：用途 × 档位 × no-training 选路由格", () => {
  const routes = DEFAULT_HOSTED_ROUTES;
  it("按档位 × 用途取格", () => {
    expect(
      hostedCandidates({ purpose: "chat", noTraining: false, tier: "standard", routes }),
    ).toEqual(routes.standard.chat);
    expect(
      hostedCandidates({ purpose: "routine", noTraining: false, tier: "premium", routes }),
    ).toEqual(routes.premium.routine);
    expect(
      hostedCandidates({ purpose: "compaction", noTraining: false, tier: "premium", routes }),
    ).toEqual(routes.premium.compaction);
  });

  it("要不可训练内容的 bot：chat / routine 改走 no_training，压缩不换（noTraining）", () => {
    expect(
      hostedCandidates({ purpose: "chat", noTraining: true, tier: "standard", routes }),
    ).toEqual(routes.standard.no_training);
    expect(
      hostedCandidates({ purpose: "routine", noTraining: true, tier: "premium", routes }),
    ).toEqual(routes.premium.no_training);
    expect(
      hostedCandidates({ purpose: "compaction", noTraining: true, tier: "standard", routes }),
    ).toEqual(routes.standard.compaction);
  });
});

describe("routeOrigin / routeNoTraining：模型来源与不训练判定", () => {
  it("托管恒 preset；BYOK 按 provider，自定义端点与空槽为 custom", () => {
    expect(routeOrigin("hosted", null)).toBe("preset");
    expect(routeOrigin("byok", { provider: "deepseek" })).toBe("preset");
    expect(routeOrigin("byok", { provider: "custom" })).toBe("custom");
    expect(routeOrigin("byok", null)).toBe("custom");
  });

  it("托管取决于 bot 是否要不可训练内容；BYOK 看 provider，自定义 / 空槽 fail-closed 为否", () => {
    expect(routeNoTraining("hosted", null, true)).toBe(true);
    expect(routeNoTraining("hosted", null, false)).toBe(false);
    expect(routeNoTraining("byok", { provider: "openrouter" }, true)).toBe(true);
    expect(routeNoTraining("byok", { provider: "custom" }, true)).toBe(false);
    expect(routeNoTraining("byok", null, true)).toBe(false);
  });
});

describe("byokSummaryModelId：BYOK 压缩先用这家的摘要模型", () => {
  it("非压缩用途不换模型；压缩用途按 provider 的摘要模型，与槽里相同或没配 → null", () => {
    expect(byokSummaryModelId("chat", { provider: "deepseek" }, "deepseek-v4-pro")).toBeNull();
    expect(byokSummaryModelId("compaction", { provider: "custom" }, "m")).toBeNull();
    expect(byokSummaryModelId("compaction", { provider: "deepseek" }, "deepseek-v4-pro")).toBe(
      "deepseek-flash",
    );
    expect(byokSummaryModelId("compaction", { provider: "deepseek" }, "deepseek-flash")).toBeNull();
  });
});
