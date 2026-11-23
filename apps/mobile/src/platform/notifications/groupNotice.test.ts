import { describe, expect, it } from "vitest";

import { readGroupNotice } from "./notificationPayload";

const base = {
  v: 1,
  kind: "group_mention",
  u: "8b25badf-cf7c-4768-96ab-ddf95aadf1bc",
  groupId: "grp_01M73QHFMR0MDZVPWNT3KM0QR8",
  channelId: "ch_01M73QHFMR0MDZVPWNT3KM0QR9",
  seq: 3,
  intentId: "group_mention:grp_01M73QHFMR0MDZVPWNT3KM0QR8:01KS1G1A479417360000000001",
};

describe("readGroupNotice", () => {
  it("群提及 / 回复：只取路由用的 ID 与 seq", () => {
    expect(readGroupNotice(base)).toEqual({
      kind: "group_mention",
      notificationId: base.intentId,
      userId: base.u,
      groupId: base.groupId,
      channelId: base.channelId,
      seq: 3,
    });
    expect(readGroupNotice({ ...base, kind: "group_reply" })?.kind).toBe("group_reply");
  });

  it.each([
    ["别的种类", { ...base, kind: "dm" }],
    ["群 ID 形状不对", { ...base, groupId: "grp_x" }],
    ["seq 不是正整数", { ...base, seq: 0 }],
    ["缺 intentId", { ...base, intentId: undefined }],
  ])("%s → null", (_, raw) => {
    expect(readGroupNotice(raw)).toBeNull();
  });
});
