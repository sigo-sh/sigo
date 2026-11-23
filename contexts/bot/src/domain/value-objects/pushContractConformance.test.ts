import { describe, expect, expectTypeOf, it } from "vitest";

import {
  PUSH_BOT_NAME_MAX_LENGTH,
  PUSH_CONDITION_EVENTS,
  type PushConditionEvent,
} from "@sigla/notifications/contract";
import { ConditionKindSchema, type ConditionKind } from "@sigla/routines/server";

import { BOT_NAME_MAX_LENGTH } from "../entities/bot";

// 推送意图的形状归 `@sigla/notifications/contract`（ADR-0330 §1，SIG-126），bot conform：锁屏能点名的条件事件、标题的 bot 名上限
// 与 bot 自己的定义同值。加一种条件 / 改名字上限 = 先改契约（先发 server），再改这里。
describe("bot 推送意图 conform notifications 契约", () => {
  it("条件事件集合与 ConditionKind 一致", () => {
    expectTypeOf<ConditionKind>().toEqualTypeOf<PushConditionEvent>();
    expect([...PUSH_CONDITION_EVENTS].sort()).toEqual([...ConditionKindSchema.options].sort());
  });

  it("标题 bot 名上限与 BOT_NAME_MAX_LENGTH 同值", () => {
    expect(PUSH_BOT_NAME_MAX_LENGTH).toBe(BOT_NAME_MAX_LENGTH);
  });
});
