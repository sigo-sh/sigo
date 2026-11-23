import { describe, expect, it } from "vitest";

import {
  hasHlDeposit,
  newStarterDepositBonusGrant,
  newStarterGrant,
  STARTER_ALLOWANCE_USD,
  starterAllowanceAmount,
  type LedgerTransfer,
} from "./allowanceGrant";

const ME = "0x7fea6971eb1663623690edbb779a05dd9440d824";

// 判据 fixture：逐行摘自 SIGLA-1943 spike `docs/spikes/starter-allowance-deposit-signal/raw/`（`<net>-0x7fea…d824.json`，
// 按 hash 可回查原行），只留判据读的三个字段。
const LEDGER = {
  /** mainnet 0xbbf0e31b…：Arbitrum 桥入金。 */
  bridgeDeposit: { type: "deposit", user: null, destination: null },
  /** testnet 0x8f11f13b…：CCTP / HyperEVM USDC → Core，来源 = CoreDepositWallet。 */
  coreDepositWalletSend: {
    type: "send",
    user: "0x0b80659a4076e9e93c7dbe0f10675a16a3e5c206",
    destination: ME,
  },
  /** testnet 0x551d9c89…：HyperEVM HYPE → Core，来源 = system address。 */
  systemSpotTransfer: {
    type: "spotTransfer",
    user: "0x2222222222222222222222222222222222222222",
    destination: ME,
  },
  /** testnet 0xae2a0912…：别的 HL 账户转入。 */
  otherInternalTransfer: {
    type: "internalTransfer",
    user: "0xe973105a27e17350500926ae664dfcfe6006d924",
    destination: ME,
  },
  /** testnet 0xc680e0be…：自己转出到 system address（Core → HyperEVM）。 */
  ownSend: { type: "send", user: ME, destination: "0x2000000000000000000000000000000000000000" },
  /** testnet 0xf799a120…：自己 spot 转给别人。 */
  ownSpotTransfer: {
    type: "spotTransfer",
    user: ME,
    destination: "0x6e9732217efa365306930bf34ecd86e73d5597cf",
  },
  /** testnet 0xa2be07c9…：perp ↔ spot 账户内挪动。 */
  accountClassTransfer: { type: "accountClassTransfer", user: null, destination: null },
  /** testnet 0x20880e28…：存进 vault。 */
  vaultDeposit: { type: "vaultDeposit", user: null, destination: null },
} satisfies Record<string, LedgerTransfer>;

describe("hasHlDeposit：master 的账本里有没有过一笔外来资金", () => {
  it.each([
    ["桥 deposit", LEDGER.bridgeDeposit],
    ["CoreDepositWallet send", LEDGER.coreDepositWalletSend],
    ["system address spotTransfer", LEDGER.systemSpotTransfer],
    ["他人 internalTransfer", LEDGER.otherInternalTransfer],
  ])("%s 命中", (_label, row) => {
    expect(hasHlDeposit(ME, [LEDGER.accountClassTransfer, row])).toBe(true);
  });

  it.each([
    ["自己转出的 send", LEDGER.ownSend],
    ["自己转出的 spotTransfer", LEDGER.ownSpotTransfer],
    ["accountClassTransfer", LEDGER.accountClassTransfer],
    ["vaultDeposit", LEDGER.vaultDeposit],
    [
      "未知类型（即便 destination 是自己）",
      { type: "brandNewInbound", user: "0xabc", destination: ME },
    ],
  ])("%s 不命中", (_label, row) => {
    expect(hasHlDeposit(ME, [row])).toBe(false);
  });

  it("空账本 = 没有入金", () => {
    expect(hasHlDeposit(ME, [])).toBe(false);
  });

  it("master 大小写不影响比对（账本里是小写）", () => {
    expect(hasHlDeposit(ME.toUpperCase().replace("0X", "0x"), [LEDGER.otherInternalTransfer])).toBe(
      true,
    );
  });
});

describe("starterAllowanceAmount：覆盖值只在 (0, $1] 内生效", () => {
  it("没有覆盖用缺省 $0.5", () => {
    expect(starterAllowanceAmount(undefined)).toBe(STARTER_ALLOWANCE_USD);
    expect(starterAllowanceAmount(null)).toBe(STARTER_ALLOWANCE_USD);
  });

  it("合法覆盖规范化后原样用", () => {
    expect(starterAllowanceAmount("0.80")).toBe("0.8");
    expect(starterAllowanceAmount("1")).toBe("1");
  });

  it.each(["0", "-0.1", "1.01", "abc", ""])("非法或越界 %j 回落缺省", (value) => {
    expect(starterAllowanceAmount(value)).toBe(STARTER_ALLOWANCE_USD);
  });
});

describe("起步额度与入金加赠的发放", () => {
  const starter = newStarterGrant({
    grantId: "01JS1G1ASTARTER0000000000",
    userId: "u1",
    amountUsd: "0.5",
    now: "2026-11-04T10:00:00.000Z",
  });

  it("起步额度发放起 7 天到期", () => {
    expect(starter).toMatchObject({
      kind: "starter",
      amountUsd: "0.5",
      currency: "USD",
      startsAt: "2026-11-04T10:00:00.000Z",
      expiresAt: "2026-11-11T10:00:00.000Z",
    });
  });

  it("窗口内的入金加赠：金额与到期都跟起步额度", () => {
    expect(
      newStarterDepositBonusGrant(starter, { grantId: "g2", now: "2026-11-06T00:00:00.000Z" }),
    ).toMatchObject({
      kind: "starter_deposit_bonus",
      amountUsd: "0.5",
      startsAt: "2026-11-06T00:00:00.000Z",
      expiresAt: starter.expiresAt,
    });
  });

  it("窗口过了（含恰好到期那一刻）不发", () => {
    expect(newStarterDepositBonusGrant(starter, { grantId: "g2", now: starter.expiresAt })).toBe(
      null,
    );
  });
});
