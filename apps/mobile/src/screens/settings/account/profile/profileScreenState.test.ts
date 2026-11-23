import { describe, expect, it } from "vitest";

import { resolveProfileViewStatus } from "./profileScreenState";

describe("resolveProfileViewStatus", () => {
  it("会话未建立时保留会话态（未登录 / 过期 / 存储失败都有各自页面）", () => {
    expect(
      resolveProfileViewStatus("signed-out", { profile: null, loading: false, error: null }),
    ).toBe("signed-out");
    expect(
      resolveProfileViewStatus("session-error", {
        profile: null,
        loading: false,
        error: "storage",
      }),
    ).toBe("session-error");
  });

  it("会话已建立：有资料 ⇒ ready；首次读中 ⇒ loading；失败 ⇒ profile-error", () => {
    expect(
      resolveProfileViewStatus("ready", {
        profile: { userId: "u" },
        loading: false,
        error: null,
      } as never),
    ).toBe("ready");
    expect(resolveProfileViewStatus("ready", { profile: null, loading: true, error: null })).toBe(
      "loading-profile",
    );
    expect(
      resolveProfileViewStatus("ready", { profile: null, loading: false, error: "network" }),
    ).toBe("profile-error");
  });

  it("临时失败且仍有资料 ⇒ 仍显示 ready（由 stale 提示未刷新）", () => {
    expect(
      resolveProfileViewStatus("ready", {
        profile: { userId: "u" },
        loading: false,
        error: "network",
      } as never),
    ).toBe("ready");
  });
});
