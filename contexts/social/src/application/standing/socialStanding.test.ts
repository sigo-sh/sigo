import { describe, expect, it } from "vitest";

import { COMMUNITY_TERMS_VERSION, DEFAULT_SOCIAL_SETTINGS } from "../../domain/socialSettings";
import { createFakeSocialStanding } from "../../testing/fakeSocialStanding";
import { createSocialStanding } from "./socialStanding";

const NOW = Date.parse("2026-11-17T00:00:00.000Z");
const ALICE = {
  createdAt: "2026-11-01T00:00:00.000Z",
  walletAddress: "0x00000000000000000000000000000000000000a1",
  username: "alice",
  usernameAcquiredAt: "2026-11-02T00:00:00.000Z",
  badge: "none",
};

describe("createSocialStanding · tradingOf", () => {
  it("有成交 ⇒ traded；无成交 ⇒ never", async () => {
    const fake = createFakeSocialStanding({ nowMs: NOW });
    fake.users.set("alice", ALICE);
    expect(await fake.standing.tradingOf("alice")).toBe("never");
    fake.tradedAddresses.add(ALICE.walletAddress);
    expect(await fake.standing.tradingOf("alice")).toBe("traded");
  });

  it("HL 抛错 ⇒ unknown（不是 never）", async () => {
    const fake = createFakeSocialStanding({ hl: "throws", nowMs: NOW });
    fake.users.set("alice", ALICE);
    expect(await fake.standing.tradingOf("alice")).toBe("unknown");
    expect(fake.hlCalls()).toBe(1);
  });

  it("HL 未配置 ⇒ unknown", async () => {
    const fake = createFakeSocialStanding({ hl: "unconfigured", nowMs: NOW });
    fake.users.set("alice", ALICE);
    expect(await fake.standing.tradingOf("alice")).toBe("unknown");
  });

  it("无用户 / 无钱包 ⇒ never，且不打 HL", async () => {
    const fake = createFakeSocialStanding({ nowMs: NOW });
    fake.users.set("walletless", { ...ALICE, walletAddress: "" });
    expect(await fake.standing.tradingOf("ghost")).toBe("never");
    expect(await fake.standing.tradingOf("walletless")).toBe("never");
    expect(fake.hlCalls()).toBe(0);
  });

  it("tradingAt 按已知地址查，同一三值语义", async () => {
    const fake = createFakeSocialStanding({ hl: "throws", nowMs: NOW });
    expect(await fake.standing.tradingAt(ALICE.walletAddress)).toBe("unknown");
  });
});

describe("createSocialStanding · standingOf", () => {
  it("officialAccount 取自 badge；无设置行 = 全默认", async () => {
    const fake = createFakeSocialStanding({ nowMs: NOW });
    fake.users.set("ops", { ...ALICE, badge: "official" });
    fake.users.set("alice", ALICE);
    expect(await fake.standing.standingOf("ops")).toEqual({
      userId: "ops",
      registeredAtMs: Date.parse(ALICE.createdAt),
      usernameAcquiredAt: ALICE.usernameAcquiredAt,
      suspended: false,
      suspendedUntil: null,
      termsAccepted: false,
      officialAccount: true,
    });
    expect((await fake.standing.standingOf("alice")).officialAccount).toBe(false);
  });

  it("无用户行 ⇒ registeredAtMs null，其余按设置行", async () => {
    const fake = createFakeSocialStanding({ nowMs: NOW });
    fake.settings.set("ghost", {
      userId: "ghost",
      ...DEFAULT_SOCIAL_SETTINGS,
      communityTermsAcceptedAt: "2026-11-03T00:00:00.000Z",
      communityTermsVersion: COMMUNITY_TERMS_VERSION,
      socialSuspendedAt: "2026-11-10T00:00:00.000Z",
      socialSuspendedUntil: "2026-12-01T00:00:00.000Z",
    });
    expect(await fake.standing.standingOf("ghost")).toEqual({
      userId: "ghost",
      registeredAtMs: null,
      usernameAcquiredAt: null,
      suspended: true,
      suspendedUntil: "2026-12-01T00:00:00.000Z",
      termsAccepted: true,
      officialAccount: false,
    });
  });

  it("撤权到期按 nowMs 惰性失效", async () => {
    const fake = createFakeSocialStanding({ nowMs: NOW });
    fake.settings.set("alice", {
      userId: "alice",
      ...DEFAULT_SOCIAL_SETTINGS,
      socialSuspendedAt: "2026-11-01T00:00:00.000Z",
      socialSuspendedUntil: "2026-11-16T00:00:00.000Z",
    });
    expect((await fake.standing.standingOf("alice")).suspended).toBe(false);
  });

  it("standingOf 不触发 HL 读（调用计数 = 0）", async () => {
    const fake = createFakeSocialStanding({ nowMs: NOW });
    fake.users.set("alice", ALICE);
    await fake.standing.standingOf("alice");
    expect(fake.hlCalls()).toBe(0);
  });
});

describe("createSocialStanding · 同实例合并身份读", () => {
  it("standingOf + tradingOf 并发只读一遍 users", async () => {
    let reads = 0;
    const standing = createSocialStanding({
      users: {
        identityOf: () => {
          reads += 1;
          return Promise.resolve(ALICE);
        },
      },
      settings: { load: () => Promise.resolve(null) },
      operators: { activeOperatorIdOf: () => Promise.resolve(null) },
      trading: null,
      nowMs: NOW,
    });
    await Promise.all([
      standing.standingOf("alice"),
      standing.tradingOf("alice"),
      standing.usernameStateOf("alice"),
    ]);
    expect(reads).toBe(1);
  });
});

describe("createSocialStanding · 只读一边的访问器", () => {
  function counted() {
    const reads = { users: 0, settings: 0 };
    const standing = createSocialStanding({
      users: {
        identityOf: () => {
          reads.users += 1;
          return Promise.resolve(ALICE);
        },
      },
      settings: {
        load: () => {
          reads.settings += 1;
          return Promise.resolve(null);
        },
      },
      operators: { activeOperatorIdOf: () => Promise.resolve(null) },
      trading: null,
      nowMs: NOW,
    });
    return { standing, reads };
  }

  it("termsAcceptedOf 只读设置行（群视图每次一读 SOCIAL_DB，不碰 USER_DB）", async () => {
    const { standing, reads } = counted();
    expect(await standing.termsAcceptedOf("alice")).toBe(false);
    expect(reads).toEqual({ users: 0, settings: 1 });
  });

  it("accountAgeOf 只读身份且与 usernameStateOf 合并：私信请求门槛不读设置行", async () => {
    const { standing, reads } = counted();
    const [age] = await Promise.all([
      standing.accountAgeOf("alice"),
      standing.accountAgeOf("alice"),
      standing.usernameStateOf("alice"),
    ]);
    expect(age).toEqual({
      registeredAtMs: Date.parse(ALICE.createdAt),
      usernameAcquiredAt: ALICE.usernameAcquiredAt,
    });
    expect(reads).toEqual({ users: 1, settings: 0 });
  });
});

describe("createSocialStanding · usernameStateOf", () => {
  it("已设 = named；没设 = unnamed；无用户行（不存在 / 已注销）= missing", async () => {
    const fake = createFakeSocialStanding({ nowMs: NOW });
    fake.users.set("alice", ALICE);
    fake.users.set("anon", { ...ALICE, username: null });
    expect(await fake.standing.usernameStateOf("alice")).toBe("named");
    expect(await fake.standing.usernameStateOf("anon")).toBe("unnamed");
    expect(await fake.standing.usernameStateOf("ghost")).toBe("missing");
  });
});

describe("createSocialStanding · operatorIdOf", () => {
  it("透传运营人员目录结果", async () => {
    const fake = createFakeSocialStanding({ nowMs: NOW });
    fake.operators.set("ops", "op_01");
    expect(await fake.standing.operatorIdOf("ops")).toBe("op_01");
    expect(await fake.standing.operatorIdOf("alice")).toBeNull();
  });
});
