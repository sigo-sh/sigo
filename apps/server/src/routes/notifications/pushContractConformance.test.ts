import { describe, expect, it } from "vitest";

import { DESKTOP_APPROVAL_DEEP_LINK_TARGET } from "@sigla/execution-target/server";
import {
  PUSH_COIN_MAX_LENGTH,
  PUSH_COIN_PATTERN,
  PUSH_GROUP_ID_PATTERN,
  PUSH_MESSAGE_ID_PATTERN,
  PushCoinSchema,
  SIGN_PUSH_KINDS,
} from "@sigla/notifications/contract";
import { PUSH_OPEN_TARGET } from "@sigla/notifications/server";
import {
  NOTIFICATION_COIN_MAX_LENGTH,
  NOTIFICATION_COIN_PATTERN,
} from "@sigla/shared-kernel/server";
import { CLIENT_MESSAGE_ID_PATTERN, GROUP_ID_PATTERN } from "@sigla/social/server";
import {
  CONNECTION_DEEP_LINK_TARGET,
  DELEGATION_DEEP_LINK_TARGET,
} from "@sigla/trade-execution/server";
import { SIGN_REQUEST_KINDS } from "@sigla/users/server";

// notifications 的 `/contract` 只 import zod（ADR-0319 §1），也不 import 任何生产方（ADR-0330 §1）：锁屏形状闸与生产方常量各写一份。
// 壳是唯一同时看得见两边的地方，在这里守同值——漂了 = 生产方组的意图被投递方拒收，或点开路由不认。
describe("推送契约与生产方常量同值", () => {
  it("币种形状 = shared-kernel 的 NOTIFICATION_COIN_PATTERN", () => {
    expect(PUSH_COIN_MAX_LENGTH).toBe(NOTIFICATION_COIN_MAX_LENGTH);
    expect(PUSH_COIN_PATTERN.source).toBe(NOTIFICATION_COIN_PATTERN.source);
    for (const coin of ["BTC", "xyz:BRK.B", "@107", "#12", "PURR/USDC", "../x", "a b", ""])
      expect(PushCoinSchema.safeParse(coin).success, coin).toBe(
        NOTIFICATION_COIN_PATTERN.test(coin),
      );
  });

  it("群 / 消息 ID = social 的 GROUP_ID_PATTERN / CLIENT_MESSAGE_ID_PATTERN", () => {
    expect(PUSH_GROUP_ID_PATTERN.source).toBe(GROUP_ID_PATTERN.source);
    expect(PUSH_MESSAGE_ID_PATTERN.source).toBe(CLIENT_MESSAGE_ID_PATTERN.source);
  });

  it("待签种类 = users 的 SIGN_REQUEST_KINDS", () => {
    expect([...SIGN_PUSH_KINDS].sort()).toEqual([...SIGN_REQUEST_KINDS].sort());
  });

  it("推送点开的页面键 = bot 的深链目标（mobile 按它路由）", () => {
    expect(PUSH_OPEN_TARGET).toEqual({
      delegation: DELEGATION_DEEP_LINK_TARGET,
      connection: CONNECTION_DEEP_LINK_TARGET,
      desktopApproval: DESKTOP_APPROVAL_DEEP_LINK_TARGET,
    });
  });
});
