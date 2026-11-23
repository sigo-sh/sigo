import { expect, it } from "vitest";

import { UserApiError } from "@sigla/users/shell";

import { followProblemOf } from "./followProblem";

it("没有错误时不出提示", () => {
  expect(followProblemOf(null)).toBeNull();
  expect(followProblemOf(undefined)).toBeNull();
});

it("FOLLOW_UNAVAILABLE 映射到专用文案档", () => {
  expect(
    followProblemOf(new UserApiError("unknown", { status: 403, serverCode: "FOLLOW_UNAVAILABLE" })),
  ).toBe("unavailable");
});

it.each([
  new UserApiError("unknown", { status: 403 }),
  new UserApiError("rate-limited", { status: 429, serverCode: "RATE_LIMITED" }),
  new UserApiError("validation", { status: 400, serverCode: "SELF_FOLLOW" }),
  new TypeError("timeout"),
  new Error("FOLLOW_UNAVAILABLE"),
])("其余失败维持通用文案：%s", (error) => {
  expect(followProblemOf(error)).toBe("unconfirmed");
});
