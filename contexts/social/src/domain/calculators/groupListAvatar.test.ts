import { describe, expect, it } from "vitest";

import type { GroupHeadView } from "../value-objects/groupInboxProtocol";
import { groupListAvatarOf, marketGroupAvatarOf } from "./groupListAvatar";

function head(overrides: Partial<GroupHeadView>): GroupHeadView {
  return {
    groupId: "g1",
    name: "BTC",
    visibility: "public",
    archived: false,
    myRole: "member",
    channels: [],
    latest: null,
    ...overrides,
  };
}

describe("groupListAvatarOf（会话列表群头像，SIGLA-2332）", () => {
  it("自建群（无群键）→ 人群图标，不挂官方", () => {
    expect(groupListAvatarOf(head({ groupKey: null, official: false }), "Desk")).toEqual({
      avatar: { kind: "people" },
      official: false,
    });
  });

  it("群头没到 / 旧服务端缺省字段 → 人群图标", () => {
    expect(groupListAvatarOf(undefined, "Desk")).toEqual({
      avatar: { kind: "people" },
      official: false,
    });
    expect(groupListAvatarOf(head({}), "Desk").avatar).toEqual({ kind: "people" });
  });

  it("主 dex perp 群 → perp 币种图标 + 官方角标", () => {
    expect(groupListAvatarOf(head({ groupKey: "asset:BTC", official: true }), "BTC")).toEqual({
      avatar: { kind: "market", logo: { kind: "perp", coin: "BTC" }, label: "BTC" },
      official: true,
    });
  });

  it("HIP-3 群 → dex:symbol 的 perp 身份", () => {
    expect(
      groupListAvatarOf(head({ groupKey: "asset:hip3:xyz:TSLA" }), "TSLA (xyz)").avatar,
    ).toEqual({ kind: "market", logo: { kind: "perp", coin: "xyz:TSLA" }, label: "TSLA" });
  });

  it("独立 spot 群 → spot tokenId 身份", () => {
    expect(groupListAvatarOf(head({ groupKey: "asset:spot:0xabc" }), "PURR").avatar).toEqual({
      kind: "market",
      logo: { kind: "spot", tokenId: "0xabc" },
      label: "PURR",
    });
  });

  it("recurring outcome 群 → 标的币图标；问题 / 独立群 → 图表方块（SIGLA-2319）", () => {
    expect(
      groupListAvatarOf(head({ groupKey: "outcome:recurring:updown:BTC:1h" }), "BTC · 1h").avatar,
    ).toEqual({ kind: "market", logo: { kind: "perp", coin: "BTC" }, label: "BTC" });
    expect(
      groupListAvatarOf(head({ groupKey: "outcome:question:42", official: true }), "Fed cut?"),
    ).toEqual({ avatar: { kind: "outcome" }, official: true });
    expect(groupListAvatarOf(head({ groupKey: "outcome:standalone:9" }), "Rain?").avatar).toEqual({
      kind: "outcome",
    });
  });

  it("上传过群图标的优先用图标，官方角标照挂", () => {
    expect(
      groupListAvatarOf(
        head({
          groupKey: "asset:BTC",
          official: true,
          iconUrl: "/api/social/v1/groups/g1/icon/v2",
        }),
        "BTC",
      ),
    ).toEqual({
      avatar: { kind: "icon", iconUrl: "/api/social/v1/groups/g1/icon/v2" },
      official: true,
    });
  });
});

describe("按市场键画的群头像（SIGLA-2335 / SIGLA-2319）", () => {
  it("perp / spot 市场键取币种图标，outcome 画图表方块", () => {
    expect(marketGroupAvatarOf("perp:xyz:TSLA", "TSLA")).toEqual({
      avatar: { kind: "market", logo: { kind: "perp", coin: "xyz:TSLA" }, label: "TSLA" },
      official: false,
    });
    expect(marketGroupAvatarOf("spot:0xabc", "PURR")).toEqual({
      avatar: { kind: "market", logo: { kind: "spot", tokenId: "0xabc" }, label: "PURR" },
      official: false,
    });
    expect(marketGroupAvatarOf("outcome:12", "Fed cut?").avatar).toEqual({ kind: "outcome" });
  });

  it("嵌入预览 / 我的市场按响应挂官方角标", () => {
    expect(marketGroupAvatarOf("perp:BTC", "BTC", true).official).toBe(true);
    expect(marketGroupAvatarOf("outcome:12", "Fed cut?", true)).toEqual({
      avatar: { kind: "outcome" },
      official: true,
    });
  });
});
