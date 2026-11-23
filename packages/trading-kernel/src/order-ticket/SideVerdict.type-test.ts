import type BigNumber from "bignumber.js";

import type { Issue, SideVerdict } from "./types";

interface TestFooter {
  readonly label: string;
}

interface TestVars {
  readonly kind: "limit";
}

type TestCode = "missingSize" | "insufficientBalance";

function proveVerdictNarrowing(
  verdict: SideVerdict<TestCode, "size", TestFooter, never, TestVars>,
): BigNumber {
  // @ts-expect-error 未按 canSubmit 窄化前，vars 在不可提交分支不存在。
  void verdict.vars;
  // @ts-expect-error blocker 集合不属于 Published Language（Addendum B1）。
  void verdict.blockers;
  if (verdict.canSubmit) {
    const vars: TestVars = verdict.vars;
    const reason: null = verdict.reason;
    void vars;
    void reason;
  } else {
    const reason: Issue<TestCode, "size"> = verdict.reason;
    void reason;
  }
  return verdict.maxSize;
}

void proveVerdictNarrowing;
