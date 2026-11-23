import { describe, expect, it } from "vitest";

import { dmReadSyncExample, pushIntentExamples } from "./examples";
import { DmReadSyncMessageSchema, PushIntentSchema } from "./pushIntents";

describe("推送意图契约（ADR-0319 样例 + 宽进）", () => {
  it("每份样例都能被信封 schema 解析，种类判别正确", () => {
    for (const example of Object.values(pushIntentExamples))
      expect(PushIntentSchema.parse(example).kind).toBe(example.kind);
    expect(DmReadSyncMessageSchema.parse(dmReadSyncExample).userId).toBe(dmReadSyncExample.userId);
  });

  it("宽进：未知字段剥掉不拒（新生产方加可缺省字段，旧消费方照收）", () => {
    const parsed = PushIntentSchema.parse({ ...pushIntentExamples.strategy, extra: "x" });
    expect(parsed).not.toHaveProperty("extra");
  });

  it("所有者级模板不带线程、线程模板必带线程", () => {
    expect(
      PushIntentSchema.safeParse({
        ...pushIntentExamples.botOwnerNotice,
        thread: pushIntentExamples.bot.thread,
      }).success,
    ).toBe(false);
    expect(PushIntentSchema.safeParse({ ...pushIntentExamples.bot, thread: null }).success).toBe(
      false,
    );
  });

  it("锁屏形状闸：币种挡路径注入", () => {
    expect(
      PushIntentSchema.safeParse({ ...pushIntentExamples.fills, coin: "../etc/passwd" }).success,
    ).toBe(false);
  });
});
