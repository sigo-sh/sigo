import { describe, expect, it } from "vitest";

import { decideDmEntry, type DmEligibilityFacts } from "./dmEligibility";

const BASE: DmEligibilityFacts = {
  senderNamed: true,
  recipientNamed: true,
  blockedEitherWay: false,
  senderSuspended: false,
  senderDeactivated: false,
  recipientDeactivated: false,
  recipientPolicy: "everyone",
  recipientFollowsSender: true,
};

describe("decideDmEntry", () => {
  it("收件人关注发起者 → direct；未关注且策略 everyone → request", () => {
    expect(decideDmEntry(BASE)).toBe("direct");
    expect(decideDmEntry({ ...BASE, recipientFollowsSender: false })).toBe("request");
  });

  it("策略 following 只放行收件人关注的人，nobody 一律拒", () => {
    expect(decideDmEntry({ ...BASE, recipientPolicy: "following" })).toBe("direct");
    expect(
      decideDmEntry({ ...BASE, recipientPolicy: "following", recipientFollowsSender: false }),
    ).toBe("denied");
    expect(decideDmEntry({ ...BASE, recipientPolicy: "nobody" })).toBe("denied");
  });

  it("任一方未命名、屏蔽、发起者被封禁 → denied（不区分原因）", () => {
    expect(decideDmEntry({ ...BASE, senderNamed: false })).toBe("denied");
    expect(decideDmEntry({ ...BASE, recipientNamed: false })).toBe("denied");
    expect(decideDmEntry({ ...BASE, blockedEitherWay: true })).toBe("denied");
    expect(decideDmEntry({ ...BASE, senderSuspended: true })).toBe("denied");
  });

  it("任一方注销 → denied（已有会话的只读进入由 open 单独处理）", () => {
    expect(decideDmEntry({ ...BASE, senderDeactivated: true })).toBe("denied");
    expect(decideDmEntry({ ...BASE, recipientDeactivated: true })).toBe("denied");
  });
});
