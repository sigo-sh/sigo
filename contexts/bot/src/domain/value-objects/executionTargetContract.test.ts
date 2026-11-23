import { describe, expect, it } from "vitest";

import { DESKTOP_AUDIT_STAGES, DESKTOP_NODE_CLOSE } from "@sigla/execution-target/server";

import { AUDIT_STAGES } from "../entities/auditEvent";
import { BOT_WS_CLOSE } from "./chatProtocol";

// execution-target 自持的两份常量与 bot 核心码表的对拍（ADR-0327 规则一：能力不依赖核心，数值各持一份，由本测试守住一致）。
describe("execution-target 常量与 bot 核心码表对拍", () => {
  it("桌面节点关闭码与聊天连接的 BOT_WS_CLOSE 一致", () => {
    expect(DESKTOP_NODE_CLOSE).toEqual({
      accessRevoked: BOT_WS_CLOSE.accessRevoked,
      nodeRemoved: BOT_WS_CLOSE.nodeRemoved,
      nodeDisabled: BOT_WS_CLOSE.nodeDisabled,
      nodeReplaced: BOT_WS_CLOSE.nodeReplaced,
      appOutdated: BOT_WS_CLOSE.appOutdated,
    });
  });

  it("桌面节点 6 个所有者级审计 stage 都在 AUDIT_STAGES 里（所有者级，删 bot 保留）", () => {
    for (const stage of DESKTOP_AUDIT_STAGES) expect(AUDIT_STAGES).toContain(stage);
  });
});
