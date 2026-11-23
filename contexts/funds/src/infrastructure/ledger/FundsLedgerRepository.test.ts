import { describe, expect, it, vi } from "vitest";

import {
  decodeFundsLedgerEntries,
  fundsLedgerChannel,
  FundsLedgerRepository,
  HL_INFO_PAGE_LIMIT,
} from "./FundsLedgerRepository";

// 逐字取自 docs/spikes/hl-deposit-ledger-shape/FINDINGS.md 的 testnet 实测帧（SIGLA-927）。
const USER = "0x7fea6971eb1663623690edbb779a05dd9440d824";
const LEGACY_ROW = {
  time: 1790676225382,
  hash: "0x99578c8c33468946e8b0da80a4acd535258f4cf75b610f457182c910518cc67f",
  delta: { type: "deposit", usdc: "5.0" },
};
const CCTP_ROW = {
  time: 1790676247499,
  hash: "0x6d87531e9e9aef076f01042a7be3950000c26b04399e0dd9114ffe715d9ec8f2",
  delta: {
    type: "send",
    user: "0x0b80659a4076e9e93c7dbe0f10675a16a3e5c206",
    destination: USER,
    sourceDex: "spot",
    destinationDex: "",
    token: "USDC",
    amount: "5.8",
    usdcValue: "5.8",
    fee: "0.0",
    nativeTokenFee: "0.0",
    nonce: 545273,
    feeToken: "",
  },
};

describe("decodeFundsLedgerEntries", () => {
  it("Legacy deposit 与 CCTP send 按字符串金额解码", () => {
    expect(decodeFundsLedgerEntries([LEGACY_ROW, CCTP_ROW])).toEqual([
      { time: LEGACY_ROW.time, hash: LEGACY_ROW.hash, delta: { type: "deposit", usdc: "5.0" } },
      {
        time: CCTP_ROW.time,
        hash: CCTP_ROW.hash,
        delta: {
          type: "send",
          user: CCTP_ROW.delta.user,
          destination: USER,
          token: "USDC",
          amount: "5.8",
          nonce: "545273",
          nativeTokenFee: "0.0",
        },
      },
    ]);
  });

  // 逐字取自 docs/spikes/hl-withdraw-shape/FINDINGS.md §1.1 / §2.1 的 testnet 实测帧（SIGLA-935）。
  it("出站提现：CCTP `send → 0x2000…0000` 带签名 nonce 与 HYPE 手续费；Legacy `withdraw` 带实到额 / fee / nonce×1000", () => {
    const cctpWithdraw = {
      time: 1790749557533,
      hash: "0x3edb0fce9644dbd04054042a8d391201020027b43147faa2e2a3bb215548b5ba",
      delta: {
        type: "send",
        user: USER,
        destination: "0x2000000000000000000000000000000000000000",
        sourceDex: "spot",
        destinationDex: "spot",
        token: "USDC",
        amount: "7.0",
        usdcValue: "7.0",
        fee: "0.0",
        nativeTokenFee: "0.00002",
        nonce: 1790749555912,
        feeToken: "",
      },
    };
    const legacyWithdraw = {
      time: 1790749815327,
      hash: "0x59ac7c7e29fa3584bca15d3a44c8fce20b080cff6bcc9c1c5f64f2550b33c372",
      delta: { type: "withdraw", usdc: "5.0", nonce: 1790749589243000, fee: "1.0" },
    };

    expect(decodeFundsLedgerEntries([cctpWithdraw, legacyWithdraw])).toEqual([
      {
        time: cctpWithdraw.time,
        hash: cctpWithdraw.hash,
        delta: {
          type: "send",
          user: USER,
          destination: "0x2000000000000000000000000000000000000000",
          token: "USDC",
          amount: "7.0",
          nonce: "1790749555912",
          nativeTokenFee: "0.00002",
        },
      },
      {
        time: legacyWithdraw.time,
        hash: legacyWithdraw.hash,
        delta: { type: "withdraw", usdc: "5.0", fee: "1.0", nonce: "1790749589243000" },
      },
    ]);
  });

  it("send 缺 nativeTokenFee 仍解码，记 null（回执不编造手续费）", () => {
    const { nativeTokenFee: _fee, ...delta } = CCTP_ROW.delta;
    expect(decodeFundsLedgerEntries([{ ...CCTP_ROW, delta }])[0]?.delta).toMatchObject({
      type: "send",
      nativeTokenFee: null,
    });
  });

  it("send 缺 nonce 仍解码（充值匹配不看它），nonce 记 null", () => {
    const { nonce: _nonce, ...delta } = CCTP_ROW.delta;
    expect(decodeFundsLedgerEntries([{ ...CCTP_ROW, delta }])[0]?.delta).toMatchObject({
      type: "send",
      nonce: null,
    });
  });

  // 逐字取自 docs/spikes/hl-hyperevm-deposit-ledger-shape/FINDINGS.md 的 testnet 实测帧（ADR-0158）。
  it("HyperEVM 入金：system address → 本账户的 `spotTransfer` 按字符串金额解码", () => {
    const row = {
      time: 1790915126065,
      hash: "0x7d0ae70db4f8e1057e84042ab3ccb2010500fef34ffbffd720d3926073fcbaf0",
      delta: {
        type: "spotTransfer",
        token: "USDC",
        amount: "1.0",
        usdcValue: "1.0",
        user: "0x2000000000000000000000000000000000000000",
        destination: USER,
        fee: "0.0",
        nativeTokenFee: "0.0",
        nonce: 553713,
        feeToken: "",
      },
    };
    expect(decodeFundsLedgerEntries([row])).toEqual([
      {
        time: row.time,
        hash: row.hash,
        delta: {
          type: "spotTransfer",
          user: "0x2000000000000000000000000000000000000000",
          destination: USER,
          token: "USDC",
          amount: "1.0",
        },
      },
    ]);
  });

  it("文档外 / 无关类型与缺字段条目跳过，不抛错", () => {
    const rows = [
      { time: 1, hash: "0x1", delta: { type: "borrowLend", token: "USDC", amount: "1" } },
      { time: 2, hash: "0x2", delta: { type: "cStakingTransfer", token: "HYPE", amount: "1" } },
      { time: 3, hash: "0x3", delta: { type: "withdraw", usdc: "1", fee: "1" } },
      { time: 4, hash: "0x4", delta: { type: "deposit" } },
      { time: 6, hash: "0x6", delta: { type: "spotTransfer", token: "USDC", amount: "1" } },
      { time: "5", hash: "0x5", delta: { type: "deposit", usdc: "1" } },
      null,
    ];
    expect(decodeFundsLedgerEntries(rows)).toEqual([]);
  });

  it("文档口径的 number 金额也收，转十进制字符串", () => {
    expect(
      decodeFundsLedgerEntries([{ ...LEGACY_ROW, delta: { type: "deposit", usdc: 5 } }])[0]?.delta,
    ).toEqual({ type: "deposit", usdc: "5" });
  });

  it("非数组 ⇒ 空集", () => {
    expect(decodeFundsLedgerEntries({ nope: true })).toEqual([]);
  });
});

describe("fundsLedgerChannel", () => {
  it("按用户地址（小写）分 transport key", () => {
    expect(fundsLedgerChannel.key("0x7FEA6971EB1663623690EDBB779A05DD9440D824")).toBe(
      `userNonFundingLedgerUpdates:${USER}`,
    );
  });

  it("解码快照与增量帧；别的用户的帧丢弃", () => {
    expect(
      fundsLedgerChannel.decode(
        { user: USER, isSnapshot: true, nonFundingLedgerUpdates: [LEGACY_ROW] },
        USER,
      ),
    ).toHaveLength(1);
    expect(
      fundsLedgerChannel.decode(
        { user: "0x1111111111111111111111111111111111111111", nonFundingLedgerUpdates: [] },
        USER,
      ),
    ).toBeUndefined();
    expect(fundsLedgerChannel.decode({}, USER)).toBeUndefined();
  });
});

describe("FundsLedgerRepository.read", () => {
  it("HTTP 补查带 startTime，结果走同一 decoder", async () => {
    const userNonFundingLedgerUpdates = vi.fn().mockResolvedValue([LEGACY_ROW, CCTP_ROW]);
    const realtime = { transport: {}, subscriptionClient: {} } as never;
    const repo = new FundsLedgerRepository(realtime, { userNonFundingLedgerUpdates });

    const entries = await repo.read(USER, 1_790_676_161_168);

    expect(userNonFundingLedgerUpdates).toHaveBeenCalledWith({
      user: USER,
      startTime: 1_790_676_161_168,
    });
    expect(entries.map((e) => e.delta.type)).toEqual(["deposit", "send"]);
  });

  it("满页（500 条）即以末条时间翻页，同一时刻的重复行去重，读到末页才返回（完整读取）", async () => {
    const filler = (i: number) => ({
      time: 1_790_676_000_000 + i,
      hash: `0x${i.toString(16).padStart(64, "0")}`,
      delta: { type: "cStakingTransfer", token: "HYPE", amount: "1" },
    });
    const firstPage = [
      ...Array.from({ length: HL_INFO_PAGE_LIMIT - 1 }, (_, i) => filler(i)),
      CCTP_ROW,
    ];
    const cctpTime = CCTP_ROW.time;
    const userNonFundingLedgerUpdates = vi
      .fn()
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce([CCTP_ROW, LEGACY_ROW]);
    const realtime = { transport: {}, subscriptionClient: {} } as never;
    const repo = new FundsLedgerRepository(realtime, { userNonFundingLedgerUpdates });

    const entries = await repo.read(USER, 1_790_676_000_000);

    expect(userNonFundingLedgerUpdates).toHaveBeenLastCalledWith({
      user: USER,
      startTime: cctpTime,
    });
    expect(entries.map((e) => e.delta.type)).toEqual(["send", "deposit"]);
  });

  it("翻不到末页（时间不前进）⇒ 抛错，不拿截断结果冒充完整读取", async () => {
    const page = Array.from({ length: HL_INFO_PAGE_LIMIT }, () => CCTP_ROW);
    const userNonFundingLedgerUpdates = vi.fn().mockResolvedValue(page);
    const realtime = { transport: {}, subscriptionClient: {} } as never;
    const repo = new FundsLedgerRepository(realtime, { userNonFundingLedgerUpdates });

    await expect(repo.read(USER, CCTP_ROW.time)).rejects.toThrow(/pagination/);
  });
});
