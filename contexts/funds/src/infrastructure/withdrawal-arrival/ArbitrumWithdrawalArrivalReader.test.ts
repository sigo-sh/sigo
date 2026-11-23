import { describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import {
  ArbitrumWithdrawalArrivalReader,
  decodeCctpForward,
  decodeFinalizedWithdrawal,
  findFirstBlockAtOrAfter,
  type ArbitrumLogClient,
  type ArbitrumRawLog,
} from "./ArbitrumWithdrawalArrivalReader";

// 逐字取自 docs/spikes/hl-withdraw-shape/raw-2026-09-30-run1.json 的 Arbitrum Sepolia receipt（SIGLA-935）。
const MASTER: Address = "0x7fea6971eb1663623690edbb779a05dd9440d824";
const OTHER: Address = "0x1111111111111111111111111111111111111111";
const CIRCLE_USDC: Address = "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d";
const MESSAGE_TRANSMITTER: Address = "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275";
const LEGACY_BRIDGE: Address = "0x08cfc1B6b2dCF36A1480b99353A354AA8AC56f89";
const CCTP_TX = "0xee2a5b1221bee0064b796f2dc30250c9dd9b6bd9642e4f962ce99cc512a41c66";
const CCTP_BLOCK = 314205980n;
const CCTP_BLOCK_MS = 1790749566000;
const LEGACY_TX = "0x59ac7c7e29fa3584bca15d3a44c8fce20b080cff6bcc9c1c5f64f2550b33c372";
const LEGACY_BLOCK = 314206921n;
const LEGACY_BLOCK_MS = 1790749805000;

type FixtureLog = Omit<ArbitrumRawLog, "transactionHash" | "blockNumber">;

const CCTP_RECEIPT_FIXTURE: FixtureLog[] = [
  {
    address: "0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d",
    topics: [
      "0xab8530f87dc9b59234c4623bf917212bb2536d647574c8e7e5da92c2ede0c9f8",
      "0x000000000000000000000000b43db544e2c27092c107639ad201b3defabcf192",
      "0x0000000000000000000000007fea6971eb1663623690edbb779a05dd9440d824",
    ],
    data: "0x000000000000000000000000000000000000000000000000000000000067c280",
    logIndex: 18,
  },
  {
    address: "0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d",
    topics: [
      "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
      "0x0000000000000000000000000000000000000000000000000000000000000000",
      "0x0000000000000000000000007fea6971eb1663623690edbb779a05dd9440d824",
    ],
    data: "0x000000000000000000000000000000000000000000000000000000000067c280",
    logIndex: 19,
  },
  {
    address: "0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d",
    topics: [
      "0xab8530f87dc9b59234c4623bf917212bb2536d647574c8e7e5da92c2ede0c9f8",
      "0x000000000000000000000000b43db544e2c27092c107639ad201b3defabcf192",
      "0x000000000000000000000000c17d06b66fb2f308bb3af99231a45380a28563a2",
    ],
    data: "0x0000000000000000000000000000000000000000000000000000000000030d40",
    logIndex: 20,
  },
  {
    address: "0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d",
    topics: [
      "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
      "0x0000000000000000000000000000000000000000000000000000000000000000",
      "0x000000000000000000000000c17d06b66fb2f308bb3af99231a45380a28563a2",
    ],
    data: "0x0000000000000000000000000000000000000000000000000000000000030d40",
    logIndex: 21,
  },
  {
    address: "0x8fe6b999dc680ccfdd5bf7eb0974218be2542daa",
    topics: [
      "0x50c55e915134d457debfa58eb6f4342956f8b0616d51a89a3659360178e1ab63",
      "0x0000000000000000000000007fea6971eb1663623690edbb779a05dd9440d824",
      "0x00000000000000000000000075faf114eafb1bdbe2f0316df893fd58ce46aa4d",
    ],
    data: "0x000000000000000000000000000000000000000000000000000000000067c2800000000000000000000000000000000000000000000000000000000000030d40",
    logIndex: 22,
  },
  {
    address: "0xe737e5cebeeba77efe34d4aa090756590b1ce275",
    topics: [
      "0xff48c13eda96b1cceacc6b9edeedc9e9db9d6226afbc30146b720c19d3addb1c",
      "0x00000000000000000000000095c725aaefcafbc358e9d7ff1dcd4b2057ed9ec7",
      "0x42946f6a949d0882193ee11c0cff213f90b435ada4387a89e684d4d5f5f445a4",
      "0x00000000000000000000000000000000000000000000000000000000000007d0",
    ],
    data: "0x00000000000000000000000000000000000000000000000000000000000000130000000000000000000000008fe6b999dc680ccfdd5bf7eb0974218be2542daa00000000000000000000000000000000000000000000000000000000000000600000000000000000000000000000000000000000000000000000000000000120000000010000000000000000000000002b3370ee501b4a559b57d449569354196457d8ab0000000000000000000000007fea6971eb1663623690edbb779a05dd9440d82400000000000000000000000000000000000000000000000000000000006acfc00000000000000000000000000b80659a4076e9e93c7dbe0f10675a16a3e5c2060000000000000000000000000000000000000000000000000000000000030d400000000000000000000000000000000000000000000000000000000000030d400000000000000000000000000000000000000000000000000000000000000000636374702d666f7277617264000000000000000000000000000000000000001c7fea6971eb1663623690edbb779a05dd9440d824000001a0f0fdbcc8",
    logIndex: 23,
  },
];

const LEGACY_RECEIPT_FIXTURE: FixtureLog[] = [
  {
    address: "0x1baabb04529d43a73232b713c0fe471f7c7334d5",
    topics: [
      "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
      "0x00000000000000000000000008cfc1b6b2dcf36a1480b99353a354aa8ac56f89",
      "0x0000000000000000000000007fea6971eb1663623690edbb779a05dd9440d824",
    ],
    data: "0x00000000000000000000000000000000000000000000000000000000004c4b40",
    logIndex: 20,
  },
  {
    address: "0x08cfc1b6b2dcf36a1480b99353a354aa8ac56f89",
    topics: [
      "0xe5c7fe3a4ffca1590f26d74c8ba8b0db69557f7f4607a2a43f82e93041611978",
      "0x0000000000000000000000007fea6971eb1663623690edbb779a05dd9440d824",
    ],
    data: "0x0000000000000000000000007fea6971eb1663623690edbb779a05dd9440d82400000000000000000000000000000000000000000000000000000000004c4b4000000000000000000000000000000000000000000000000000065cad61260478b06b1eae74fa3246022e3b0be9125d8930f63c8dcd377fc453a896d37477744b",
    logIndex: 21,
  },
];

// 目的地 ≠ master（ADR-0160）的真实样本：2026-10-03 testnet 内嵌钱包 CCTP 提现 1 USDC 到自填地址（SIGLA-960）。
// Arbitrum Sepolia tx 0x9577…190c 的 receipt 逐字取自 eth_getTransactionReceipt：mint 的 `to` = 目的地址，
// 而 forward hookData 里的地址 = HyperCore 发送方（master），两者不同。
const EMBEDDED_MASTER: Address = "0x6098cd1b3da49ecf1c702b432f9cd8ca56b14012";
const CUSTOM_DESTINATION: Address = MASTER;
const CUSTOM_TX = "0x9577f168d4367fb8bb0294baf35cc3108077b1722c65ad4c395cef9e5822190c";
const CUSTOM_BLOCK = 315367437n;

const CUSTOM_DESTINATION_RECEIPT_FIXTURE: FixtureLog[] = [
  {
    address: "0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d",
    topics: [
      "0xab8530f87dc9b59234c4623bf917212bb2536d647574c8e7e5da92c2ede0c9f8",
      "0x000000000000000000000000b43db544e2c27092c107639ad201b3defabcf192",
      "0x0000000000000000000000007fea6971eb1663623690edbb779a05dd9440d824",
    ],
    data: "0x00000000000000000000000000000000000000000000000000000000000c3500",
    logIndex: 0,
  },
  {
    address: "0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d",
    topics: [
      "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
      "0x0000000000000000000000000000000000000000000000000000000000000000",
      "0x0000000000000000000000007fea6971eb1663623690edbb779a05dd9440d824",
    ],
    data: "0x00000000000000000000000000000000000000000000000000000000000c3500",
    logIndex: 1,
  },
  {
    address: "0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d",
    topics: [
      "0xab8530f87dc9b59234c4623bf917212bb2536d647574c8e7e5da92c2ede0c9f8",
      "0x000000000000000000000000b43db544e2c27092c107639ad201b3defabcf192",
      "0x000000000000000000000000c17d06b66fb2f308bb3af99231a45380a28563a2",
    ],
    data: "0x0000000000000000000000000000000000000000000000000000000000030d40",
    logIndex: 2,
  },
  {
    address: "0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d",
    topics: [
      "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
      "0x0000000000000000000000000000000000000000000000000000000000000000",
      "0x000000000000000000000000c17d06b66fb2f308bb3af99231a45380a28563a2",
    ],
    data: "0x0000000000000000000000000000000000000000000000000000000000030d40",
    logIndex: 3,
  },
  {
    address: "0x8fe6b999dc680ccfdd5bf7eb0974218be2542daa",
    topics: [
      "0x50c55e915134d457debfa58eb6f4342956f8b0616d51a89a3659360178e1ab63",
      "0x0000000000000000000000007fea6971eb1663623690edbb779a05dd9440d824",
      "0x00000000000000000000000075faf114eafb1bdbe2f0316df893fd58ce46aa4d",
    ],
    data: "0x00000000000000000000000000000000000000000000000000000000000c35000000000000000000000000000000000000000000000000000000000000030d40",
    logIndex: 4,
  },
  {
    address: "0xe737e5cebeeba77efe34d4aa090756590b1ce275",
    topics: [
      "0xff48c13eda96b1cceacc6b9edeedc9e9db9d6226afbc30146b720c19d3addb1c",
      "0x000000000000000000000000de49f728ebda1d9ed3cb3720526ad726833e8caf",
      "0x778946418fff93c5b95ede43c8fd7e6bed6dc73eebb656fc636eb3cf35cd1712",
      "0x00000000000000000000000000000000000000000000000000000000000007d0",
    ],
    data: "0x00000000000000000000000000000000000000000000000000000000000000130000000000000000000000008fe6b999dc680ccfdd5bf7eb0974218be2542daa00000000000000000000000000000000000000000000000000000000000000600000000000000000000000000000000000000000000000000000000000000120000000010000000000000000000000002b3370ee501b4a559b57d449569354196457d8ab0000000000000000000000007fea6971eb1663623690edbb779a05dd9440d82400000000000000000000000000000000000000000000000000000000000f42400000000000000000000000000b80659a4076e9e93c7dbe0f10675a16a3e5c2060000000000000000000000000000000000000000000000000000000000030d400000000000000000000000000000000000000000000000000000000000030d400000000000000000000000000000000000000000000000000000000000000000636374702d666f7277617264000000000000000000000000000000000000001c6098cd1b3da49ecf1c702b432f9cd8ca56b14012000001a102554804",
    logIndex: 5,
  },
];

function withTx(logs: FixtureLog[], transactionHash: `0x${string}`, blockNumber: bigint) {
  return logs.map((log): ArbitrumRawLog => ({ ...log, transactionHash, blockNumber }));
}

const CCTP_RECEIPT = withTx(CCTP_RECEIPT_FIXTURE, CCTP_TX, CCTP_BLOCK);
const LEGACY_RECEIPT = withTx(LEGACY_RECEIPT_FIXTURE, LEGACY_TX, LEGACY_BLOCK);
const CUSTOM_DESTINATION_RECEIPT = withTx(
  CUSTOM_DESTINATION_RECEIPT_FIXTURE,
  CUSTOM_TX,
  CUSTOM_BLOCK,
);

describe("decodeCctpForward — MessageReceived hookData", () => {
  it("解出 HyperCore 发送方与签名 nonce（= 账本 send.nonce）", () => {
    expect(decodeCctpForward(CCTP_RECEIPT, MESSAGE_TRANSMITTER)).toEqual({
      hyperCoreSender: MASTER,
      nonce: "1790749555912",
    });
  });

  it("hookData 里的地址是 HyperCore 发送方，不是目的地址（目的地 ≠ master 实测）", () => {
    expect(decodeCctpForward(CUSTOM_DESTINATION_RECEIPT, MESSAGE_TRANSMITTER)).toEqual({
      hyperCoreSender: EMBEDDED_MASTER,
      nonce: "1791040505860",
    });
  });

  it("不是 MessageTransmitter 发出的同名事件不认", () => {
    expect(
      decodeCctpForward(CCTP_RECEIPT, "0x1111111111111111111111111111111111111111"),
    ).toBeNull();
  });

  it("receipt 里没有 MessageReceived（普通 USDC 转账）⇒ null", () => {
    expect(decodeCctpForward(LEGACY_RECEIPT, MESSAGE_TRANSMITTER)).toBeNull();
  });
});

describe("decodeFinalizedWithdrawal — Legacy bridge 事件", () => {
  it("收款人 / 实到额（6 位小数）/ nonce（= 签名 nonce × 1000）", () => {
    const finalized = LEGACY_RECEIPT.find(
      (log) => log.address.toLowerCase() === LEGACY_BRIDGE.toLowerCase(),
    );
    if (finalized === undefined) throw new Error("fixture missing");
    expect(decodeFinalizedWithdrawal(finalized)).toEqual({
      recipient: MASTER,
      amount: "5",
      nonce: "1790749589243000",
    });
  });

  it("别的事件 ⇒ null", () => {
    expect(decodeFinalizedWithdrawal(LEGACY_RECEIPT[0]!)).toBeNull();
  });
});

/** 假链：每块 1 秒，块号 n 的时间 = GENESIS_MS + n 秒；日志按 address + topics 过滤。 */
function fakeChain(
  head: bigint,
  logs: ArbitrumRawLog[],
  receipts: Record<string, ArbitrumRawLog[]>,
) {
  const genesisMs = CCTP_BLOCK_MS - Number(CCTP_BLOCK) * 1000;
  const client: ArbitrumLogClient = {
    headBlock: vi.fn(async () => head),
    blockTimestampMs: vi.fn(async (block: bigint) => genesisMs + Number(block) * 1000),
    logs: vi.fn(async ({ address, topics, fromBlock, toBlock }) =>
      logs.filter(
        (log) =>
          log.address.toLowerCase() === address.toLowerCase() &&
          log.blockNumber >= fromBlock &&
          log.blockNumber <= toBlock &&
          topics.every(
            (topic: `0x${string}` | null, index: number) =>
              topic === null || log.topics[index]?.toLowerCase() === topic.toLowerCase(),
          ),
      ),
    ),
    receiptLogs: vi.fn(async (hash) => receipts[hash] ?? []),
  };
  return { client, genesisMs };
}

const config = {
  getRpcUrl: () => "https://sepolia-rollup.arbitrum.io/rpc",
  getCircleUsdcAddress: () => CIRCLE_USDC,
  getLegacyBridgeAddress: () => LEGACY_BRIDGE,
  getCctpMessageTransmitterAddress: () => MESSAGE_TRANSMITTER,
};

describe("ArbitrumWithdrawalArrivalReader.read", () => {
  it("CCTP：只取给 master 的 mint（不含给手续费接收者的那条），配上 hookData nonce 与区块时间", async () => {
    const { client } = fakeChain(CCTP_BLOCK + 100n, CCTP_RECEIPT, { [CCTP_TX]: CCTP_RECEIPT });
    const reader = new ArbitrumWithdrawalArrivalReader(config, () => client);

    const records = await reader.read({
      master: MASTER,
      destination: MASTER,
      routeId: "cctp",
      sinceMs: CCTP_BLOCK_MS - 60_000,
      submittedAt: CCTP_BLOCK_MS,
    });

    expect(records).toEqual([
      {
        routeId: "cctp",
        txHash: CCTP_TX,
        claimKey: `${CCTP_TX}:19`,
        recipient: MASTER,
        amount: "6.8",
        nonce: "1790749555912",
        time: CCTP_BLOCK_MS,
      },
    ]);
  });

  it("Legacy：bridge FinalizedWithdrawal（按 user topic 过滤）", async () => {
    const { client } = fakeChain(LEGACY_BLOCK + 10n, LEGACY_RECEIPT, {});
    const reader = new ArbitrumWithdrawalArrivalReader(config, () => client);

    const records = await reader.read({
      master: MASTER,
      destination: MASTER,
      routeId: "legacy-bridge",
      sinceMs: LEGACY_BLOCK_MS - 60_000,
      submittedAt: LEGACY_BLOCK_MS,
    });

    expect(records).toEqual([
      {
        routeId: "legacy-bridge",
        txHash: LEGACY_TX,
        claimKey: `${LEGACY_TX}:21`,
        recipient: MASTER,
        amount: "5",
        nonce: "1790749589243000",
        time: expect.any(Number),
      },
    ]);
  });

  it("扫描下限按 sinceMs：之前区块的入账读不到；同一查询轮询不重复二分", async () => {
    const { client } = fakeChain(CCTP_BLOCK + 100n, CCTP_RECEIPT, { [CCTP_TX]: CCTP_RECEIPT });
    const reader = new ArbitrumWithdrawalArrivalReader(config, () => client);
    const query = {
      master: MASTER,
      destination: MASTER,
      routeId: "cctp" as const,
      sinceMs: CCTP_BLOCK_MS + 1_000,
      submittedAt: CCTP_BLOCK_MS + 61_000,
    };

    expect(await reader.read(query)).toEqual([]);
    const lookups = vi.mocked(client.blockTimestampMs).mock.calls.length;
    await reader.read(query);
    expect(vi.mocked(client.blockTimestampMs).mock.calls.length).toBe(lookups);
  });

  it("后续轮询只扫新块，已读到的入账照样返回", async () => {
    let head = CCTP_BLOCK + 100n;
    const { client } = fakeChain(head, CCTP_RECEIPT, { [CCTP_TX]: CCTP_RECEIPT });
    vi.mocked(client.headBlock).mockImplementation(async () => head);
    const reader = new ArbitrumWithdrawalArrivalReader(config, () => client);
    const query = {
      master: MASTER,
      destination: MASTER,
      routeId: "cctp" as const,
      sinceMs: CCTP_BLOCK_MS - 60_000,
      submittedAt: CCTP_BLOCK_MS,
    };

    expect(await reader.read(query)).toHaveLength(1);
    head += 20n;
    expect(await reader.read(query)).toHaveLength(1);
    const lastScan = vi.mocked(client.logs).mock.calls.at(-1)?.[0];
    expect(lastScan).toMatchObject({ fromBlock: CCTP_BLOCK + 101n, toBlock: CCTP_BLOCK + 120n });
    expect(client.receiptLogs).toHaveBeenCalledTimes(1);
  });
});

describe("findFirstBlockAtOrAfter", () => {
  const { client, genesisMs } = fakeChain(0n, [], {});

  it("返回第一个时间不早于目标（按整秒）的区块", async () => {
    await expect(findFirstBlockAtOrAfter(client, genesisMs + 5_000_500, 10_000_000n)).resolves.toBe(
      5_000n,
    );
    await expect(
      findFirstBlockAtOrAfter(client, genesisMs + 9_999_999_000, 10_000_000n),
    ).resolves.toBe(9_999_999n);
  });

  it("head 仍早于目标 ⇒ head + 1（还没有可扫的区块）", async () => {
    await expect(findFirstBlockAtOrAfter(client, genesisMs + 20_000_000, 10n)).resolves.toBe(11n);
  });

  it("目标早于创世 ⇒ 0", async () => {
    await expect(findFirstBlockAtOrAfter(client, genesisMs - 1_000, 5_000n)).resolves.toBe(0n);
  });

  it("CCTP 目的地 ≠ master（ADR-0160，SIGLA-960 实测）：收款人取 mint 的 to = 目的地址，hookData 发送方须 = master", async () => {
    const receipts = { [CUSTOM_TX]: CUSTOM_DESTINATION_RECEIPT };
    const { client } = fakeChain(CUSTOM_BLOCK + 100n, CUSTOM_DESTINATION_RECEIPT, receipts);
    const blockMs = await client.blockTimestampMs(CUSTOM_BLOCK);
    const query = { routeId: "cctp" as const, sinceMs: blockMs - 60_000, submittedAt: blockMs };

    const reader = new ArbitrumWithdrawalArrivalReader(config, () => client);
    expect(
      await reader.read({ ...query, master: EMBEDDED_MASTER, destination: CUSTOM_DESTINATION }),
    ).toEqual([
      {
        routeId: "cctp",
        txHash: CUSTOM_TX,
        claimKey: `${CUSTOM_TX}:1`,
        recipient: CUSTOM_DESTINATION,
        amount: "0.8",
        nonce: "1791040505860",
        time: blockMs,
      },
    ]);

    // 别人（另一个 master）提给同一目的地址的 mint 不算本账户的入账。
    const otherMaster = new ArbitrumWithdrawalArrivalReader(config, () => client);
    expect(
      await otherMaster.read({ ...query, master: OTHER, destination: CUSTOM_DESTINATION }),
    ).toEqual([]);
    // 不是给目的地址的 mint 读不到。
    const toElsewhere = new ArbitrumWithdrawalArrivalReader(config, () => client);
    expect(
      await toElsewhere.read({ ...query, master: EMBEDDED_MASTER, destination: OTHER }),
    ).toEqual([]);
  });

  it("Legacy 按 master 过滤 FinalizedWithdrawal.user（收款人由 domain 比对目的地址）", async () => {
    const { client } = fakeChain(LEGACY_BLOCK + 10n, LEGACY_RECEIPT, {});
    const query = {
      routeId: "legacy-bridge" as const,
      sinceMs: LEGACY_BLOCK_MS - 60_000,
      submittedAt: LEGACY_BLOCK_MS,
    };

    const byMaster = new ArbitrumWithdrawalArrivalReader(config, () => client);
    expect(await byMaster.read({ ...query, master: MASTER, destination: OTHER })).toHaveLength(1);
    const byOtherUser = new ArbitrumWithdrawalArrivalReader(config, () => client);
    expect(await byOtherUser.read({ ...query, master: OTHER, destination: MASTER })).toEqual([]);
  });

  it("扫描缓存按目的地址分开：同 master 换目的地址不复用上一份入账", async () => {
    const { client } = fakeChain(CCTP_BLOCK + 100n, CCTP_RECEIPT, { [CCTP_TX]: CCTP_RECEIPT });
    const reader = new ArbitrumWithdrawalArrivalReader(config, () => client);
    const query = {
      master: MASTER,
      routeId: "cctp" as const,
      sinceMs: CCTP_BLOCK_MS - 60_000,
      submittedAt: CCTP_BLOCK_MS,
    };

    expect(await reader.read({ ...query, destination: MASTER })).toHaveLength(1);
    expect(await reader.read({ ...query, destination: OTHER })).toEqual([]);
  });
});
