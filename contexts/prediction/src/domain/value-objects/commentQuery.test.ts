import { describe, expect, it } from "vitest";

import { isCommentAudience, isCommentSort } from "./commentQuery";

describe("isCommentSort / isCommentAudience（BFF 入口白名单）", () => {
  it("三个排序档放行", () => {
    expect(isCommentSort("newest")).toBe(true);
    expect(isCommentSort("oldest")).toBe(true);
    expect(isCommentSort("most-liked")).toBe(true);
  });

  /** 🔴 上游对**任意真实字段名**的 `order` 都返 200 ⇒ 透传 = 开放转发器，闸只能在这层。 */
  it("上游认得但我们不认的字段名一律不放行", () => {
    expect(isCommentSort("createdAt")).toBe(false);
    expect(isCommentSort("reactionCount")).toBe(false);
    expect(isCommentSort("")).toBe(false);
  });

  it("两个受众档放行、其余不放行", () => {
    expect(isCommentAudience("all")).toBe(true);
    expect(isCommentAudience("holders")).toBe(true);
    expect(isCommentAudience("holders_only")).toBe(false);
    expect(isCommentAudience("")).toBe(false);
  });
});
