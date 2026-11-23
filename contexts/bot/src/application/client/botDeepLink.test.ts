import { describe, expect, it } from "vitest";

import { planBotDeepLink, type BotDeepLinkContext } from "./botDeepLink";

const USER = "f8b15865-0000-4000-8000-000000000001";
const OTHER = "f8b15865-0000-4000-8000-000000000002";
const BOT = "01923a7b-0000-7000-8000-00000000000a";
const MSG = "4f0c2a8e-0000-4000-8000-0000000000aa";
const ALICE = "0x" + "a".repeat(40);
const BOB = "0x" + "b".repeat(40);
const CHAT = { kind: "chat", userId: USER, keyFailures: [] } as const;
const HERE: BotDeepLinkContext = {
  activeAddress: ALICE,
  localAddresses: new Set([ALICE, BOB]),
  subscriptions: [
    { userId: USER, walletAddress: ALICE },
    { userId: OTHER, walletAddress: BOB },
  ],
  switching: false,
};

describe("planBotDeepLink（SIGLA-1623 决策 6 / SIGLA-1663）", () => {
  it("没有参数 ⇒ none", () => {
    expect(planBotDeepLink({}, CHAT, HERE)).toEqual({ kind: "none" });
  });

  it("所有者还没定（加载 / 等签名 / /me 失败待重试）或正在切账户 ⇒ 参数留着等", () => {
    for (const state of [{ kind: "loading" }, { kind: "signIn" }, { kind: "accessError" }] as const)
      expect(planBotDeepLink({ bot: BOT }, state, HERE)).toEqual({ kind: "wait" });
    expect(planBotDeepLink({ u: USER, bot: BOT }, CHAT, { ...HERE, switching: true })).toEqual({
      kind: "wait",
    });
    // 订阅记录还没从 Keychain 读出来：不知道 u 属于哪个本机账户，先不动。
    expect(
      planBotDeepLink({ u: OTHER, bot: BOT }, CHAT, { ...HERE, subscriptions: undefined }),
    ).toEqual({ kind: "wait" });
  });

  it("所有者 = u ⇒ 选中 bot、定位消息并清参数；没有自带 key 时同样记下", () => {
    expect(planBotDeepLink({ u: USER, bot: BOT, m: MSG }, CHAT, HERE)).toEqual({
      kind: "consume",
      selectBot: BOT,
      focus: { botId: BOT, messageId: MSG },
      openPage: null,
    });
    expect(
      planBotDeepLink({ bot: BOT }, { kind: "chat", userId: USER, keyFailures: null }, HERE),
    ).toEqual({
      kind: "consume",
      selectBot: BOT,
      focus: null,
      openPage: null,
    });
  });

  it("目标账户在本机但不是当前账户 ⇒ 切过去；切完会话还停在旧所有者那一帧 ⇒ 等", () => {
    expect(planBotDeepLink({ u: OTHER, bot: BOT, m: MSG }, CHAT, HERE)).toEqual({
      kind: "switch",
      address: BOB,
    });
    expect(
      planBotDeepLink({ u: OTHER, bot: BOT, m: MSG }, CHAT, { ...HERE, activeAddress: BOB }),
    ).toEqual({ kind: "wait" });
  });

  it("订阅在、账户已不在本机 ⇒ 撤订并清参数（落首页）", () => {
    expect(
      planBotDeepLink({ u: OTHER, bot: BOT }, CHAT, { ...HERE, localAddresses: new Set([ALICE]) }),
    ).toEqual({ kind: "revoke", userId: OTHER });
  });

  it("所有者级系统通知（只有 u）⇒ 必要时切账户，然后只清参数", () => {
    expect(planBotDeepLink({ u: OTHER }, CHAT, HERE)).toEqual({ kind: "switch", address: BOB });
    expect(planBotDeepLink({ u: USER }, CHAT, HERE)).toEqual({
      kind: "consume",
      selectBot: null,
      focus: null,
      openPage: null,
    });
  });

  it("委托授权将到期（to=delegation）⇒ 必要时切账户，然后交出要开的页面；认哪个页面归壳（核心原样交出）", () => {
    expect(planBotDeepLink({ u: OTHER, to: "delegation" }, CHAT, HERE)).toEqual({
      kind: "switch",
      address: BOB,
    });
    expect(planBotDeepLink({ u: USER, to: "delegation" }, CHAT, HERE)).toEqual({
      kind: "consume",
      selectBot: null,
      focus: null,
      openPage: "delegation",
    });
    expect(planBotDeepLink({ u: USER, to: "trade" }, CHAT, HERE)).toMatchObject({
      openPage: "trade",
    });
  });

  it("u 对不上本机任何订阅 ⇒ 只清参数", () => {
    expect(planBotDeepLink({ u: "someone-else", bot: BOT }, CHAT, HERE)).toEqual({
      kind: "consume",
      selectBot: null,
      focus: null,
      openPage: null,
    });
  });

  it("当前所有者用不了 bot ⇒ 只清参数", () => {
    for (const state of [{ kind: "guest" }, { kind: "paused" }] as const)
      expect(planBotDeepLink({ bot: BOT }, state, HERE)).toEqual({
        kind: "consume",
        selectBot: null,
        focus: null,
        openPage: null,
      });
  });

  it("bot 不是 UUID ⇒ 不选不定位；m 形状不对 ⇒ 只选 bot", () => {
    expect(planBotDeepLink({ bot: "../../x", m: MSG }, CHAT, HERE)).toEqual({
      kind: "consume",
      selectBot: null,
      focus: null,
      openPage: null,
    });
    expect(planBotDeepLink({ bot: BOT, m: "<script>" }, CHAT, HERE)).toEqual({
      kind: "consume",
      selectBot: BOT,
      focus: null,
      openPage: null,
    });
  });
});
