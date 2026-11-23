import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { approvalAuthorityOf, approvalIndexOf } from "./approvalThread";

describe("approvalIndexOf 的结算权威（ADR-0320 §5，SIG-89）", () => {
  const tool = (approvalId: string, authority?: string): UIMessage => ({
    id: `m-${approvalId}`,
    role: "assistant",
    parts: [
      {
        type: "tool-hl__place_order",
        toolCallId: `c-${approvalId}`,
        state: "output-available",
        input: {},
        output: {
          status: "awaiting_approval",
          approvalId,
          ...(authority === undefined ? {} : { authority }),
        },
      } as unknown as UIMessage["parts"][number],
    ],
  });

  it("写 tool 输出带 authority 就记下；没带 / 形状不对归 bot", () => {
    const index = approvalIndexOf([tool("a1", "execution"), tool("a2"), tool("a3", "weird")]);
    expect(approvalAuthorityOf(index, "a1")).toBe("execution");
    expect(approvalAuthorityOf(index, "a2")).toBe("bot");
    expect(approvalAuthorityOf(index, "a3")).toBe("bot");
    expect(approvalAuthorityOf(index, "unknown")).toBe("bot");
  });

  it("开实盘的确认卡（strategy 部署 tool，SIG-90）带 authority=execution：客户端直连执行环境答（只认手机批准）", () => {
    const live: UIMessage = {
      id: "m-live",
      role: "assistant",
      parts: [
        {
          type: "tool-start_live_deployment",
          toolCallId: "c-live",
          state: "output-available",
          input: {},
          output: { status: "awaiting_approval", approvalId: "live-1", authority: "execution" },
        } as unknown as UIMessage["parts"][number],
      ],
    };
    expect(approvalAuthorityOf(approvalIndexOf([live]), "live-1")).toBe("execution");
  });
});
