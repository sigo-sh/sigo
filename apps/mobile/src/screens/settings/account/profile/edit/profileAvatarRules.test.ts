import { describe, expect, it } from "vitest";

import { UserApiError } from "@sigla/users/shell";

import { avatarFailureOf } from "./profileAvatarRules";

describe("avatarFailureOf", () => {
  it("PAYLOAD_TOO_LARGE / UNSUPPORTED_IMAGE_TYPE / rate-limited 各自提示，结果已确认", () => {
    expect(
      avatarFailureOf(new UserApiError("validation", { serverCode: "PAYLOAD_TOO_LARGE" })),
    ).toEqual({ problem: "tooLarge", resultUnknown: false });
    expect(
      avatarFailureOf(new UserApiError("validation", { serverCode: "UNSUPPORTED_IMAGE_TYPE" })),
    ).toEqual({ problem: "unsupportedType", resultUnknown: false });
    expect(avatarFailureOf(new UserApiError("rate-limited"))).toEqual({
      problem: "rateLimited",
      resultUnknown: false,
    });
  });

  it("其余已确认失败用通用文案", () => {
    expect(avatarFailureOf(new UserApiError("validation"))).toEqual({
      problem: "failed",
      resultUnknown: false,
    });
    expect(avatarFailureOf(new UserApiError("server", { status: 500 }))).toEqual({
      problem: "failed",
      resultUnknown: false,
    });
  });

  it("网络错误 / 响应丢失 / 非 API 错误 = 写入结果未知，需回读服务端真实状态", () => {
    for (const error of [
      new UserApiError("network"),
      new UserApiError("unknown"),
      new UserApiError("malformed"),
      new Error("boom"),
    ])
      expect(avatarFailureOf(error)).toEqual({ problem: "failed", resultUnknown: true });
  });
});
