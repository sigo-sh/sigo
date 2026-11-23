import { describe, expect, it } from "vitest";

import { profileWriteDecision } from "./profileWritePolicy";

const CHAT = { source: "user", customContext: false } as const;

describe("profileWriteDecision（ADR-0242 §13）", () => {
  it("未污染的聊天 Run + user_stated → 当场写", () => {
    expect(profileWriteDecision({ run: CHAT, tainted: false, origin: "user_stated" })).toEqual({
      mode: "auto",
    });
  });

  it.each([
    [{ run: CHAT, tainted: true, origin: "user_stated" }, ["persistent_change", "tainted_context"]],
    [{ run: CHAT, tainted: false, origin: "inferred" }, ["persistent_change", "model_inferred"]],
    [
      { run: { source: "user", customContext: true }, tainted: false, origin: "user_stated" },
      ["persistent_change", "custom_endpoint"],
    ],
    [
      { run: { source: "routine", customContext: false }, tainted: false, origin: "user_stated" },
      ["persistent_change"],
    ],
    // 补不出 Run：按端点来源算（fail-closed）
    [
      { run: null, tainted: false, origin: "user_stated" },
      ["persistent_change", "custom_endpoint"],
    ],
  ] as const)("%o → 确认卡 %o", (input, reasonCodes) => {
    expect(profileWriteDecision(input)).toEqual({ mode: "approval", reasonCodes });
  });
});
