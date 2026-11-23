// 私信入口用例单测（SIG-130）：请求门槛（用户名 24 小时内走 standing.tradingOf）、拉黑后不可建会话、额度。
// 端口全是 `testing/` 的内存实现；线上端到端在 apps/server 的 dm*.integration.test.ts。
import { describe, expect, it } from "vitest";

import { createFakeDmEntry } from "../../testing/fakeDmEntry";
import { createFakeSocialStanding } from "../../testing/fakeSocialStanding";
import {
  dmAvailability,
  dmRequestFactsFromStanding,
  DmRequestGateError,
  DmRequestLimitedError,
  DmTermsRequiredError,
  DmUnavailableError,
  openDirectConversation,
} from "./dmEntry";

const SENDER = "sender";
const PEER = "peer";
const NOW = Date.parse("2026-11-18T12:00:00.000Z");
const HOURS = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

/** 双方已命名、发送者已同意规则；对方默认 everyone 且没关注发送者 ⇒ 新会话走「请求」。 */
function setup() {
  const fake = createFakeDmEntry();
  fake.named.add(SENDER);
  fake.named.add(PEER);
  fake.acceptTerms(SENDER);
  fake.accountCreatedAt.set(SENDER, iso(NOW - 30 * 24 * HOURS));
  return fake;
}

describe("请求门槛", () => {
  it("用户名取得不满 24 小时且没成交 ⇒ DmRequestGateError，不登记目录也不进会话 DO", async () => {
    const fake = setup();
    fake.usernameAcquiredAt.set(SENDER, iso(NOW - 2 * HOURS));
    await expect(openDirectConversation(fake.deps, SENDER, PEER, NOW)).rejects.toBeInstanceOf(
      DmRequestGateError,
    );
    expect(fake.directory.size).toBe(0);
    expect(fake.hostOpens).toEqual([]);
  });

  it("用户名不满 24 小时但有成交 ⇒ 放行（成交事实走 standing.tradingOf）", async () => {
    const harness = createFakeSocialStanding({ nowMs: NOW });
    harness.users.set(SENDER, {
      createdAt: iso(NOW - 30 * 24 * HOURS),
      walletAddress: "0xsender",
      username: "sender",
      usernameAcquiredAt: iso(NOW - 2 * HOURS),
      badge: "none",
    } as never);
    harness.tradedAddresses.add("0xsender");
    const fake = setup();
    const request = { ...fake.deps.request, ...dmRequestFactsFromStanding(harness.standing) };
    const result = await openDirectConversation({ ...fake.deps, request }, SENDER, PEER, NOW);
    expect(result.mode).toBe("request");
    expect(harness.hlCalls()).toBe(1);
  });

  it("成交读失败 ⇒ 按没成交算（fail closed），仍是 DmRequestGateError 而不是 5xx", async () => {
    const harness = createFakeSocialStanding({ nowMs: NOW, hl: "throws" });
    harness.users.set(SENDER, {
      createdAt: iso(NOW - 30 * 24 * HOURS),
      walletAddress: "0xsender",
      username: "sender",
      usernameAcquiredAt: iso(NOW - 2 * HOURS),
      badge: "none",
    } as never);
    const fake = setup();
    const request = { ...fake.deps.request, ...dmRequestFactsFromStanding(harness.standing) };
    await expect(
      openDirectConversation({ ...fake.deps, request }, SENDER, PEER, NOW),
    ).rejects.toBeInstanceOf(DmRequestGateError);
  });

  it("用户名满 24 小时 ⇒ 放行且不问成交", async () => {
    const fake = setup();
    fake.usernameAcquiredAt.set(SENDER, iso(NOW - 25 * HOURS));
    const result = await openDirectConversation(fake.deps, SENDER, PEER, NOW);
    expect(result.mode).toBe("request");
    expect(fake.hostOpens).toHaveLength(1);
  });

  it("日额度用尽 ⇒ DmRequestLimitedError（新账户一天 5 个）", async () => {
    const fake = setup();
    fake.usernameAcquiredAt.set(SENDER, iso(NOW - 25 * HOURS));
    fake.accountCreatedAt.set(SENDER, iso(NOW - 1 * HOURS));
    for (let index = 0; index < 5; index += 1) {
      const peer = `peer-${index}`;
      fake.named.add(peer);
      await openDirectConversation(fake.deps, SENDER, peer, NOW);
    }
    await expect(openDirectConversation(fake.deps, SENDER, PEER, NOW)).rejects.toBeInstanceOf(
      DmRequestLimitedError,
    );
  });
});

describe("拉黑", () => {
  it.each([
    ["我屏蔽了对方", `${SENDER}→${PEER}`],
    ["对方屏蔽了我", `${PEER}→${SENDER}`],
  ])("%s ⇒ 不可建会话，availability 为 denied", async (_name, edge) => {
    const fake = setup();
    fake.usernameAcquiredAt.set(SENDER, iso(NOW - 25 * HOURS));
    fake.blocks.add(edge);
    await expect(openDirectConversation(fake.deps, SENDER, PEER, NOW)).rejects.toBeInstanceOf(
      DmUnavailableError,
    );
    expect(await dmAvailability(fake.deps, SENDER, PEER)).toBe("denied");
    expect(fake.directory.size).toBe(0);
    expect(fake.hostOpens).toEqual([]);
  });

  it("已有会话也挡：屏蔽立即生效", async () => {
    const fake = setup();
    fake.usernameAcquiredAt.set(SENDER, iso(NOW - 25 * HOURS));
    await openDirectConversation(fake.deps, SENDER, PEER, NOW);
    fake.blocks.add(`${PEER}→${SENDER}`);
    await expect(openDirectConversation(fake.deps, SENDER, PEER, NOW)).rejects.toBeInstanceOf(
      DmUnavailableError,
    );
  });
});

describe("其他入口规则", () => {
  it("没同意社区规则 ⇒ DmTermsRequiredError", async () => {
    const fake = setup();
    fake.settings.delete(SENDER);
    await expect(openDirectConversation(fake.deps, SENDER, PEER, NOW)).rejects.toBeInstanceOf(
      DmTermsRequiredError,
    );
  });

  it("自己对自己 ⇒ DmUnavailableError", async () => {
    const fake = setup();
    await expect(openDirectConversation(fake.deps, SENDER, SENDER, NOW)).rejects.toBeInstanceOf(
      DmUnavailableError,
    );
  });
});
