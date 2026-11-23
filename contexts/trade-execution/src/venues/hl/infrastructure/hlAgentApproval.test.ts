import { describe, expect, it } from "vitest";

import { classifyApprovalRejection } from "./hlAgentApproval";

describe("classifyApprovalRejection", () => {
  it("名额满原文归 agent_limit_reached，大小写不敏感；其它未识别仍是 rejected", () => {
    expect(
      classifyApprovalRejection(
        "Too many extra agents for cumulative volume traded. Current limit is 3",
      ),
    ).toBe("agent_limit_reached");
    expect(classifyApprovalRejection("TOO MANY EXTRA AGENTS for cumulative volume traded")).toBe(
      "agent_limit_reached",
    );
    expect(classifyApprovalRejection("Extra agent already used.")).toBe("agent_already_used");
    expect(classifyApprovalRejection("User has pending agent removal")).toBe(
      "pending_agent_removal",
    );
    expect(classifyApprovalRejection("Must deposit before performing actions.")).toBe(
      "account_not_funded",
    );
    expect(classifyApprovalRejection("Something else went wrong")).toBe("rejected");
  });
});
