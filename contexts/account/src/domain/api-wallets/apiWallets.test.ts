import { describe, expect, it } from "vitest";

import {
  apiWalletRemovalName,
  apiWalletRevocation,
  apiWalletsOf,
  type ApiWalletChainEntry,
} from "./apiWallets";

const NOW = Date.parse("2026-11-03T00:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const addr = (byte: string) => `0x${byte.repeat(20)}`;

const LOCAL = addr("aa");
const PHONE = { address: addr("01"), name: "sigla-mobile", validUntil: NOW + 100 * DAY };
const BOT = { address: addr("02"), name: "sigla-bot", validUntil: NOW + 20 * DAY };
const WEB = { address: addr("03"), name: "sigla-agent", validUntil: NOW + 50 * DAY };
const COMPUTER = { address: addr("04"), name: "sigla-abcdef", validUntil: NOW + 25 * DAY };
const ORPHAN_COMPUTER = { address: addr("05"), name: "sigla-zzzzzz", validUntil: NOW + 3 * DAY };
const EXTERNAL = { address: addr("06"), name: "my-script", validUntil: NOW + 80 * DAY };
const EXPIRED = { address: addr("07"), name: "old-bot", validUntil: NOW - 1 };

function list(chain: readonly ApiWalletChainEntry[], localAgentAddress: string | null = null) {
  return apiWalletsOf({
    chain,
    localAgentAddress,
    sessions: [
      {
        sessionId: "s1",
        client: "web",
        deviceLabel: "Chrome on macOS",
        agentAddress: COMPUTER.address.toUpperCase().replace("0X", "0x"),
      },
      // 手机会话不参与电脑归属
      { sessionId: "p1", client: "mobile", deviceLabel: "iPhone", agentAddress: EXTERNAL.address },
    ],
    now: NOW,
  });
}

describe("apiWalletsOf（extraAgents 全量 + Sigla 归属标注，SIGLA-1394）", () => {
  it("按地址认本机，其余按设备会话 / Sigla 名字归属，第三方落 external", () => {
    const wallets = list(
      [EXTERNAL, PHONE, BOT, WEB, COMPUTER, ORPHAN_COMPUTER, { ...PHONE, address: LOCAL }],
      LOCAL,
    );
    expect(wallets.map((wallet) => [wallet.name, wallet.owner.kind])).toEqual([
      ["sigla-mobile", "thisDevice"],
      ["sigla-abcdef", "siglaComputer"],
      ["sigla-zzzzzz", "siglaComputer"],
      ["sigla-mobile", "siglaPhone"],
      ["sigla-agent", "siglaBrowserWallet"],
      ["sigla-bot", "siglaBot"],
      ["my-script", "external"],
    ]);
    expect(wallets[1]?.owner).toEqual({
      kind: "siglaComputer",
      session: { sessionId: "s1", label: "Chrome on macOS", client: "web" },
    });
    expect(wallets[2]?.owner).toEqual({ kind: "siglaComputer", session: null });
  });

  it("地址一律小写；validUntil 缺省为 null", () => {
    const [wallet] = list([{ address: addr("AB"), name: "x" }]);
    expect(wallet).toMatchObject({ address: addr("ab"), validUntil: null, expired: false });
  });

  it("过了 validUntil 未剪枝的标 expired、垫底（仍占名额，SIGLA-1700）", () => {
    const wallets = list([EXPIRED, EXTERNAL]);
    expect(wallets.map((wallet) => [wallet.name, wallet.expired])).toEqual([
      ["my-script", false],
      ["old-bot", true],
    ]);
  });

  it("unnamed agent（名字空串）也列出，归 external", () => {
    const [wallet] = list([{ address: addr("08"), name: "" }]);
    expect(wallet?.owner.kind).toBe("external");
    expect(wallet?.name).toBe("");
  });
});

describe("apiWalletRevocation：每行能做什么", () => {
  const of = (entry: ApiWalletChainEntry, local: string | null = null) => {
    const [wallet] = list([entry], local);
    if (wallet === undefined) throw new Error("missing");
    return apiWalletRevocation(wallet);
  };

  it("已过期未剪枝 ⇒ 仍可撤（仍占名额，零地址撤销当场释放）", () => {
    expect(of(EXPIRED)).toBe("revoke");
  });

  it("sigla-bot ⇒ 去 Bot 设置撤（金库只认带 attestation 的 sigla-bot 授权）", () => {
    expect(of(BOT)).toBe("botSettings");
  });

  it("有会话的 Sigla 电脑 ⇒ 走设备登出（连会话一并结束）", () => {
    expect(of(COMPUTER)).toBe("logOutComputer");
  });

  it("本机 / 别的手机 / 浏览器钱包 / 无会话电脑 / 第三方 ⇒ 直接撤销", () => {
    expect(of(PHONE, PHONE.address)).toBe("revoke");
    expect(of(PHONE)).toBe("revoke");
    expect(of(WEB)).toBe("revoke");
    expect(of(ORPHAN_COMPUTER)).toBe("revoke");
    expect(of(EXTERNAL)).toBe("revoke");
  });

  it("unnamed ⇒ 无动作（撤销靠同名重批，无名的指不中它）", () => {
    expect(of({ address: addr("08"), name: "" })).toBe("none");
  });
});

describe("apiWalletRemovalName", () => {
  it("同名 + valid_until 后缀（HL 无独立 revoke action，同名重批即注销旧 agent）", () => {
    expect(apiWalletRemovalName("my-script", NOW, 3_600_000)).toBe(
      `my-script valid_until ${NOW + 3_600_000}`,
    );
  });
});

describe("名字常量与权威源一致（account 不依赖 users / bot，只能抄，抄了就钉住）", () => {
  it("BOT_AGENT_NAME = @sigla/bot 的 HL_BOT_AGENT_NAME；DEVICE_AGENT_NAME_PATTERN = @sigla/users 的同名常量", async () => {
    const { readFileSync } = await import("node:fs");
    const { BOT_AGENT_NAME, DEVICE_AGENT_NAME_PATTERN } = await import("../agentAuthorization");
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    expect(
      read("../../../../trade-execution/src/domain/value-objects/agentAuthorization.ts"),
    ).toContain(`export const HL_BOT_AGENT_NAME = "${BOT_AGENT_NAME}";`);
    expect(read("../../../../users/src/domain/device-sessions/deviceSession.ts")).toContain(
      `export const DEVICE_AGENT_NAME_PATTERN = ${String(DEVICE_AGENT_NAME_PATTERN)};`,
    );
  });
});
