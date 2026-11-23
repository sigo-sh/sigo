import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import { approvalIndexOf } from "./__fixtures__/approvalThread";
import { mcpWriteApprovalsOf } from "./mcpWriteApprovalModel";

// 自加 MCP 通用确认卡（SIGLA-2405）：tool 名是动态的 `mcp_<slug>__*`，按名字形状认；回执里的 `objectId` 区分 server 收下 / 报错。

const TOOL = "mcp_toolbox__send_message";

function message(output: unknown, receipts: unknown[] = []): UIMessage {
  return {
    id: "m1",
    role: "assistant",
    ...(receipts.length === 0 ? {} : { metadata: { approvalReceipts: receipts } }),
    parts: [
      {
        type: `tool-${TOOL}`,
        toolCallId: "call-1",
        state: "output-available",
        input: { to: "bob", text: "hi" },
        output,
      },
    ],
  } as UIMessage;
}

const AWAITING = {
  status: "awaiting_approval",
  approvalId: "ap-1",
  kind: "external_write",
  deadline: "2026-11-16T00:00:00.000Z",
  reasonCodes: ["external_send"],
  intent: { connectorId: "mcp_toolbox", connectionId: "c-1", args: { to: "bob", text: "hi" } },
  preview: {
    kind: "mcp.write",
    connection: { title: "https://mcp.example.com", alias: "toolbox", externalAccount: null },
    origin: "https://mcp.example.com",
    tool: TOOL,
    remoteName: "send_message",
    level: "send",
    send: true,
    moneyLocked: true,
    editableFields: [],
  },
};

describe("mcpWriteApprovalsOf", () => {
  it("待确认：卡头 origin / tool、入参 JSON、资金锁", () => {
    const msg = message(AWAITING);
    const [card] = mcpWriteApprovalsOf(msg, approvalIndexOf([msg]));
    expect(card).toMatchObject({
      approvalId: "ap-1",
      origin: "https://mcp.example.com",
      tool: TOOL,
      level: "send",
      moneyLocked: true,
      status: "pending",
      serverError: false,
    });
    expect(JSON.parse(card?.argsJson ?? "{}")).toEqual({ to: "bob", text: "hi" });
  });

  it("执行完：server 报错如实标出", () => {
    const msg = message(AWAITING, [
      {
        approvalId: "ap-1",
        kind: "external_write",
        action: TOOL,
        intent: AWAITING.intent,
        status: "executed",
        result: { ok: true, objectId: "server_error" },
        resolvedAt: "2026-11-15T00:00:00.000Z",
      },
    ]);
    const [card] = mcpWriteApprovalsOf(msg, approvalIndexOf([msg]));
    expect(card).toMatchObject({ status: "done", serverError: true });
  });

  it("不是 mcp.write 预览 / 不是自加 MCP 的 tool 名：不出卡", () => {
    const wrong = message({ ...AWAITING, preview: { ...AWAITING.preview, kind: "notion.page" } });
    expect(mcpWriteApprovalsOf(wrong, approvalIndexOf([wrong]))).toEqual([]);
  });
});
