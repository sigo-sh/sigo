// 自建群申诉复核分配（ADR-0282 §5，SIGLA-2329）：非处置人的 admin 复核；处置人自己不审，
// 唯一例外是 owner 的处置且群里没有其他 admin → owner 复议（reconsider）。
import { describe, expect, it } from "vitest";

import {
  appealDeadlineAt,
  appealReviewerAllowed,
  groupAppealReviewAccess,
  type ContentAppeal,
  type ContentDisposition,
} from "./dispositions";

const appeal = (overrides: Partial<ContentAppeal> = {}): ContentAppeal => ({
  appealId: "a1",
  dispositionId: "d1",
  appellantId: "target",
  reviewScope: "group",
  groupId: "grp_1",
  originalActorId: "mod",
  status: "open",
  message: "please",
  reviewerId: null,
  decisionReason: null,
  createdAt: "2026-11-10T00:00:00.000Z",
  decidedAt: null,
  slaDueAt: "2026-11-13T00:00:00.000Z",
  misjudged: false,
  ...overrides,
});

describe("groupAppealReviewAccess", () => {
  it.each([
    ["非处置人的 admin 复核", "mod", "admin2", "admin", true, "review"],
    ["owner 复核 admin 的处置", "admin1", "owner", "owner", false, "review"],
    ["处置人本人（admin）不能审", "admin1", "admin1", "admin", true, "none"],
    [
      "处置人本人（admin）即使没有别的 admin 也不能审（owner 会审）",
      "admin1",
      "admin1",
      "admin",
      false,
      "none",
    ],
    ["owner 的处置、还有其他 admin：交给那位 admin", "owner", "owner", "owner", true, "none"],
    ["owner 的处置、没有其他 admin：owner 复议", "owner", "owner", "owner", false, "reconsider"],
  ] as const)(
    "%s",
    (_label, originalActorId, reviewerId, reviewerRole, otherAdminExists, expected) => {
      expect(
        groupAppealReviewAccess({ originalActorId, reviewerId, reviewerRole, otherAdminExists }),
      ).toBe(expected);
    },
  );

  it("appealReviewerAllowed 按传入的群复核资格判；运营范围不受影响", () => {
    expect(appealReviewerAllowed(appeal({ originalActorId: "owner" }), "owner", "reconsider")).toBe(
      true,
    );
    expect(appealReviewerAllowed(appeal({ originalActorId: "owner" }), "owner", "none")).toBe(
      false,
    );
    expect(appealReviewerAllowed(appeal({ originalActorId: "owner" }), "owner")).toBe(false);
    expect(
      appealReviewerAllowed(
        appeal({ reviewScope: "ops", originalActorId: "op1" }),
        "op1",
        "reconsider",
      ),
    ).toBe(false);
  });
});

describe("appealDeadlineAt", () => {
  const disposition = (overrides: Partial<ContentDisposition> = {}): ContentDisposition => ({
    dispositionId: "d1",
    reportId: null,
    source: "group_staff",
    reviewScope: "group",
    kind: "member_timeout",
    targetUserId: "target",
    targetGroupId: "grp_1",
    targetChannelId: null,
    targetSeq: null,
    targetMessageId: null,
    actorId: "mod",
    actorRole: "moderator",
    reason: "spam",
    detail: null,
    expiresAt: null,
    evidenceJson: null,
    appealable: true,
    createdAt: "2026-11-10T00:00:00.000Z",
    revokedAt: null,
    revokedBy: null,
    falsePositive: false,
    ...overrides,
  });
  it("可申诉 = 处置时刻 + 7 天；不可申诉 / 已撤销 = null", () => {
    expect(appealDeadlineAt(disposition())).toBe("2026-11-17T00:00:00.000Z");
    expect(appealDeadlineAt(disposition({ appealable: false }))).toBeNull();
    expect(appealDeadlineAt(disposition({ revokedAt: "2026-11-11T00:00:00.000Z" }))).toBeNull();
  });
});
