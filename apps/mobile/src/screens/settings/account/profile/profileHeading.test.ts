import { describe, expect, it } from "vitest";

import { profileHeading } from "./profileHeading";

describe("资料标题展示规则（SIGLA-1633）", () => {
  it("有昵称：昵称主标题 + 用户名辅助行", () => {
    expect(profileHeading({ username: "alice", displayName: "Alice" })).toEqual({
      title: "Alice",
      secondaryUsername: "alice",
    });
  });

  it("无昵称：只显示用户名，不重复", () => {
    expect(profileHeading({ username: "alice", displayName: null })).toEqual({
      title: "alice",
      secondaryUsername: null,
    });
  });

  it("昵称与用户名相同时仍按「有昵称」规则展示两行（两条信息各自存在）", () => {
    expect(profileHeading({ username: "alice", displayName: "alice" })).toEqual({
      title: "alice",
      secondaryUsername: "alice",
    });
  });
});
