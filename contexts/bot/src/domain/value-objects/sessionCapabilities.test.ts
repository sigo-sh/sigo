import { describe, expect, it } from "vitest";

import { sessionCan } from "./sessionCapabilities";

describe("Bot 会话能力表（ADR-0197 §2）", () => {
  it("聊天、确认提案、管理 bot、删除数据、发起委托授权（SIGLA-1830）：三端都行", () => {
    for (const client of ["mobile", "web", "desktop"] as const)
      for (const capability of [
        "chat",
        "confirmProposal",
        "manageBots",
        "deleteOwnerData",
        "requestAgentGrant",
      ] as const)
        expect(sessionCan(client, capability)).toBe(true);
  });

  it("签 / 交回 bot 的 agent 授权、调高策略闸：只有手机", () => {
    for (const capability of ["manageAgentGrant", "raisePolicyLimit"] as const) {
      expect(sessionCan("mobile", capability)).toBe(true);
      expect(sessionCan("web", capability)).toBe(false);
      expect(sessionCan("desktop", capability)).toBe(false);
    }
  });
});
