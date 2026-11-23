import { describe, expect, it } from "vitest";

import {
  DM_MESSAGE_ACTION_WINDOW_MS,
  dmMessageActionOpen,
  normalizeDmReactionEmoji,
} from "./messageActions";

const AT = Date.parse("2026-11-08T00:00:00.000Z");

describe("dmMessageActionOpen（编辑 / 撤回 15 分钟时限）", () => {
  it("刚发出、以及恰好 15 分钟时仍在窗口内；超过 1ms 就关", () => {
    expect(dmMessageActionOpen("2026-11-08T00:00:00.000Z", AT)).toBe(true);
    expect(dmMessageActionOpen("2026-11-08T00:00:00.000Z", AT + DM_MESSAGE_ACTION_WINDOW_MS)).toBe(
      true,
    );
    expect(
      dmMessageActionOpen("2026-11-08T00:00:00.000Z", AT + DM_MESSAGE_ACTION_WINDOW_MS + 1),
    ).toBe(false);
  });

  it("非法时刻按超时处理（fail closed）", () => {
    expect(dmMessageActionOpen("not-a-date", AT)).toBe(false);
  });
});

describe("normalizeDmReactionEmoji", () => {
  it("去首尾空白、保留 emoji；空 / 超长 / 非字符串 → null", () => {
    expect(normalizeDmReactionEmoji(" 👍 ")).toBe("👍");
    expect(normalizeDmReactionEmoji("")).toBeNull();
    expect(normalizeDmReactionEmoji("   ")).toBeNull();
    expect(normalizeDmReactionEmoji("x".repeat(65))).toBeNull();
    expect(normalizeDmReactionEmoji(null)).toBeNull();
  });
});
