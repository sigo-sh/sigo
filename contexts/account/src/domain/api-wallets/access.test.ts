import { describe, expect, it, vi } from "vitest";

import { accessListOf, revokeAccessKey, type AccessRevokers } from "./access";
import { apiWalletsOf, type ApiWalletChainEntry } from "./apiWallets";

const NOW = Date.parse("2026-11-03T00:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const addr = (byte: string) => `0x${byte.repeat(20)}`;

const LOCAL = addr("aa");
const LOCAL_AGENT = { address: LOCAL, name: "sigla-mobile", validUntil: NOW + 100 * DAY };
const PHONE = { address: addr("01"), name: "sigla-mobile", validUntil: NOW + 100 * DAY };
const BOT = { address: addr("02"), name: "sigla-bot", validUntil: NOW + 20 * DAY };
const WEB = { address: addr("03"), name: "sigla-agent", validUntil: NOW + 50 * DAY };
const COMPUTER = { address: addr("04"), name: "sigla-abcdef", validUntil: NOW + 25 * DAY };
const ORPHAN_COMPUTER = { address: addr("05"), name: "sigla-zzzzzz", validUntil: NOW + 3 * DAY };
const EXTERNAL = { address: addr("06"), name: "my-script", validUntil: NOW + 80 * DAY };
const EXPIRED = { address: addr("07"), name: "old-bot", validUntil: NOW - 1 };
const UNNAMED = { address: addr("08"), name: "" };

function access(chain: readonly ApiWalletChainEntry[], localAgentAddress: string | null = null) {
  return accessListOf(
    apiWalletsOf({
      chain,
      localAgentAddress,
      sessions: [
        {
          sessionId: "s1",
          client: "web",
          deviceLabel: "Chrome on macOS",
          agentAddress: COMPUTER.address,
        },
      ],
      now: NOW,
    }),
  );
}

describe("accessListOf：Owner 行 + 可撤的 key", () => {
  it("本机交易 agent 并进 Owner 行，不进 keys", () => {
    const list = access([EXTERNAL, LOCAL_AGENT, BOT], LOCAL);
    expect(list.ownerAgent?.address).toBe(LOCAL);
    expect(list.keys.map((key) => key.wallet.name)).toEqual(["sigla-bot", "my-script"]);
  });

  it("本机 agent 不在链上（未开启交易 / 已过期被剪）⇒ Owner 行照在、ownerAgent 为 null", () => {
    const list = access([EXTERNAL], LOCAL);
    expect(list.ownerAgent).toBeNull();
    expect(list.keys).toHaveLength(1);
  });

  it("keys 保持读模型顺序（Sigla 各端在前、第三方在后、过期垫底），条数 = 链上条数 − 本机那把", () => {
    const chain = [EXPIRED, EXTERNAL, PHONE, BOT, WEB, COMPUTER, ORPHAN_COMPUTER, LOCAL_AGENT];
    const list = access(chain, LOCAL);
    expect(list.keys.map((key) => key.wallet.address)).toEqual(
      [COMPUTER, ORPHAN_COMPUTER, PHONE, WEB, BOT, EXTERNAL, EXPIRED].map((entry) => entry.address),
    );
    expect(list.keys.length + (list.ownerAgent === null ? 0 : 1)).toBe(chain.length);
  });

  it("每把 key 带它的撤销路径：Bot ⇒ botDelegation，有会话电脑 ⇒ logOutComputer，其余 revoke，unnamed ⇒ none", () => {
    const list = access([BOT, COMPUTER, ORPHAN_COMPUTER, PHONE, WEB, EXTERNAL, EXPIRED, UNNAMED]);
    expect(
      Object.fromEntries(list.keys.map((key) => [key.wallet.address, key.revocation])),
    ).toEqual({
      [BOT.address]: "botDelegation",
      [COMPUTER.address]: "logOutComputer",
      [ORPHAN_COMPUTER.address]: "revoke",
      [PHONE.address]: "revoke",
      [WEB.address]: "revoke",
      [EXTERNAL.address]: "revoke",
      [EXPIRED.address]: "revoke",
      [UNNAMED.address]: "none",
    });
  });
});

describe("revokeAccessKey：按归属选撤销用例", () => {
  function runners() {
    return {
      revoke: vi.fn(() => "direct"),
      logOutComputer: vi.fn(() => "computer"),
      botDelegation: vi.fn(() => "bot"),
    } satisfies AccessRevokers<string>;
  }
  const keyOf = (entry: ApiWalletChainEntry) => {
    const [key] = access([entry]).keys;
    if (key === undefined) throw new Error("missing");
    return key;
  };

  it("siglaBot ⇒ bot 委托撤销，不碰零地址撤销", () => {
    const r = runners();
    expect(revokeAccessKey(keyOf(BOT), r)).toBe("bot");
    expect(r.botDelegation).toHaveBeenCalledOnce();
    expect(r.revoke).not.toHaveBeenCalled();
    expect(r.logOutComputer).not.toHaveBeenCalled();
  });

  it("有会话的 siglaComputer ⇒ 设备会话撤销，并把会话交给用例", () => {
    const r = runners();
    expect(revokeAccessKey(keyOf(COMPUTER), r)).toBe("computer");
    expect(r.logOutComputer).toHaveBeenCalledWith(
      expect.objectContaining({ address: COMPUTER.address }),
      { sessionId: "s1", label: "Chrome on macOS", client: "web" },
    );
    expect(r.revoke).not.toHaveBeenCalled();
    expect(r.botDelegation).not.toHaveBeenCalled();
  });

  it.each([
    ["siglaPhone", PHONE],
    ["siglaBrowserWallet", WEB],
    ["无会话 siglaComputer", ORPHAN_COMPUTER],
    ["external", EXTERNAL],
    ["已过期未剪枝", EXPIRED],
  ])("%s ⇒ 直接在 HL 上撤 agent", (_label, entry) => {
    const r = runners();
    expect(revokeAccessKey(keyOf(entry), r)).toBe("direct");
    expect(r.revoke).toHaveBeenCalledWith(expect.objectContaining({ address: entry.address }));
    expect(r.logOutComputer).not.toHaveBeenCalled();
    expect(r.botDelegation).not.toHaveBeenCalled();
  });

  it("unnamed ⇒ 无用例可跑，返回 null", () => {
    const r = runners();
    expect(revokeAccessKey(keyOf(UNNAMED), r)).toBeNull();
    expect(r.revoke).not.toHaveBeenCalled();
  });
});
