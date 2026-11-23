import { describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import type { CoreEvmTransferFlowAsset } from "../../domain/core-evm-transfer-flow/CoreEvmTransferFlow";
import {
  HyperEvmRpcRateLimitedError,
  type HyperEvmRawSystemTx,
  type HyperEvmSystemTxClient,
} from "../withdrawal-arrival/HyperEvmWithdrawalArrivalReader";
import {
  CoreEvmTransferArrivalReader,
  decodeCoreEvmTransferSystemTx,
  type CoreEvmTransferArrivalReaderOptions,
} from "./CoreEvmTransferArrivalReader";

// 逐字取自 testnet 2026-11-03 的 `eth_getSystemTxsByBlockNumber`（docs/spikes/hl-core-evm-transfer-system-tx/FINDINGS.md）。
const MASTER = asAddress("0x7fea6971eb1663623690edbb779a05dd9440d824");
const PURR_BLOCK = 68_613_244n;
const HYPE_BLOCK = 68_613_246n;
const PURR_TIME_MS = 1_793_686_855_000;
const SUBMITTED_AT = 1_793_686_853_979;
const PURR_TX: HyperEvmRawSystemTx = {
  hash: "0x7bc205f43df9a1d5c7bc0aa1e7f78096c790d13d7681e66bf55d7c1b979597fe",
  from: "0x2000000000000000000000000000000000000001",
  to: "0xa9056c15938f9aff34cd497c722ce33db0c2fd57",
  value: "0x0",
  input:
    "0xa9059cbb0000000000000000000000007fea6971eb1663623690edbb779a05dd9440d8240000000000000000000000000000000000000000000000000de0b6b3a7640000",
};
const HYPE_TX: HyperEvmRawSystemTx = {
  hash: "0x902f046167f065fd2f7e686c2fe22ab9ac38b91ca2429728df083f40eb821daf",
  from: "0x2222222222222222222222222222222222222222",
  to: "0x7fea6971eb1663623690edbb779a05dd9440d824",
  value: "0x2386f26fc10000",
  input: "0x",
};
/** 同块里别人的 HYPE 入账（样本 block 68613240）。 */
const OTHER_HYPE_TX: HyperEvmRawSystemTx = {
  ...HYPE_TX,
  hash: "0xfcc388c773c365860c344f80858e2567fe814ae47b2c68f3a11ddd7e1884d139",
  to: "0xd45981f43427411409e591233ad5f62b356fb3cd",
  value: "0x5c2604d1dc980000",
};

const PURR: CoreEvmTransferFlowAsset = {
  name: "PURR",
  displayName: "PURR",
  tokenIndex: 1,
  kind: "erc20",
  systemAddress: "0x2000000000000000000000000000000000000001",
  linkedContract: "0xa9056c15938f9aff34cd497c722ce33db0c2fd57",
  evmWeiDecimals: 18,
};
const HYPE: CoreEvmTransferFlowAsset = {
  name: "HYPE",
  displayName: "HYPE",
  tokenIndex: 1105,
  kind: "native",
  systemAddress: "0x2222222222222222222222222222222222222222",
  linkedContract: null,
  evmWeiDecimals: 18,
};

const CHAIN = {
  getHyperEvmRpcUrl: () => "https://rpc.hyperliquid-testnet.xyz/evm",
  getCoreDepositWalletAddress: () => asAddress("0x0b80659a4076e9e93c7dbe0f10675a16a3e5c206"),
  getHyperEvmUsdcAddress: () => asAddress("0x2b3370ee501b4a559b57d449569354196457d8ab"),
};

function fakeChain(head: bigint) {
  const txsByBlock = new Map<bigint, HyperEvmRawSystemTx[]>([
    [PURR_BLOCK, [PURR_TX]],
    [HYPE_BLOCK, [OTHER_HYPE_TX, HYPE_TX]],
  ]);
  const state = { rateLimitNext: 0 };
  const systemTxs = vi.fn((blocks: readonly bigint[]) => {
    if (state.rateLimitNext > 0) {
      state.rateLimitNext -= 1;
      return Promise.reject(new HyperEvmRpcRateLimitedError("rate limited"));
    }
    return Promise.resolve(blocks.map((block) => txsByBlock.get(block) ?? []));
  });
  const client: HyperEvmSystemTxClient = {
    headBlock: () => Promise.resolve(head),
    blockTimestampMs: (block) => Promise.resolve(PURR_TIME_MS + Number(block - PURR_BLOCK) * 1_000),
    systemTxs,
  };
  return { client, systemTxs, state };
}

function reader(
  head: bigint,
  options: Partial<CoreEvmTransferArrivalReaderOptions> = {},
): { reader: CoreEvmTransferArrivalReader; chain: ReturnType<typeof fakeChain> } {
  const chain = fakeChain(head);
  let now = SUBMITTED_AT + 5_000;
  return {
    chain,
    reader: new CoreEvmTransferArrivalReader(CHAIN, {
      clientFor: () => chain.client,
      simulate: () => Promise.resolve("clear"),
      now: () => (now += 1),
      ...options,
    }),
  };
}

const query = (asset: CoreEvmTransferFlowAsset) => ({
  master: MASTER,
  asset,
  sinceMs: SUBMITTED_AT - 60_000,
  submittedAt: SUBMITTED_AT,
});

describe("decodeCoreEvmTransferSystemTx", () => {
  it("decodes the linked ERC-20 transfer to master", () => {
    expect(decodeCoreEvmTransferSystemTx(PURR_TX, PURR)).toEqual({
      txHash: PURR_TX.hash,
      recipient: MASTER,
      units: 10n ** 18n,
    });
  });

  it("decodes the HYPE native transfer by from / to / value", () => {
    expect(decodeCoreEvmTransferSystemTx(HYPE_TX, HYPE)).toEqual({
      txHash: HYPE_TX.hash,
      recipient: MASTER,
      units: 10n ** 16n,
    });
  });

  it("rejects other assets, other contracts and non-transfer calls", () => {
    expect(decodeCoreEvmTransferSystemTx(PURR_TX, HYPE)).toBeNull();
    expect(decodeCoreEvmTransferSystemTx(HYPE_TX, PURR)).toBeNull();
    expect(
      decodeCoreEvmTransferSystemTx(
        { ...PURR_TX, to: "0x0000000000000000000000000000000000000001" },
        PURR,
      ),
    ).toBeNull();
    expect(
      decodeCoreEvmTransferSystemTx(
        { ...PURR_TX, input: `0x6ddde35e${PURR_TX.input.slice(10)}` },
        PURR,
      ),
    ).toBeNull();
    expect(decodeCoreEvmTransferSystemTx({ ...HYPE_TX, input: "0x1234" }, HYPE)).toBeNull();
  });
});

describe("CoreEvmTransferArrivalReader", () => {
  it("finds the PURR system tx and checks it with a simulation", async () => {
    const simulate = vi.fn(() => Promise.resolve("clear" as const));
    const { reader: subject } = reader(PURR_BLOCK + 3n, { simulate });
    const records = await subject.read(query(PURR));
    expect(records).toEqual([
      {
        txHash: PURR_TX.hash,
        from: PURR.systemAddress,
        recipient: MASTER,
        amount: "1",
        time: PURR_TIME_MS,
        check: "clear",
      },
    ]);
    // 复查只模拟 1 个最小单位：本笔已扣走储备，按原额复查会误伤。
    expect(simulate).toHaveBeenCalledWith(PURR, MASTER, 1n);
  });

  it("marks the record when the re-simulation reverts", async () => {
    const { reader: subject } = reader(PURR_BLOCK + 3n, {
      simulate: () => Promise.resolve("reverts"),
    });
    expect((await subject.read(query(PURR)))[0]?.check).toBe("reverts");
  });

  it("keeps an unchecked candidate for the next round when the simulation can't be read", async () => {
    const simulate = vi
      .fn<NonNullable<CoreEvmTransferArrivalReaderOptions["simulate"]>>()
      .mockRejectedValueOnce(new Error("rpc down"))
      .mockResolvedValue("clear");
    const { reader: subject } = reader(PURR_BLOCK + 3n, { simulate });
    await expect(subject.read(query(PURR))).rejects.toThrow("rpc down");
    expect(await subject.read(query(PURR))).toHaveLength(1);
  });

  it("finds only master's HYPE credit and never simulates a native transfer", async () => {
    const simulate = vi.fn(() => Promise.resolve("reverts" as const));
    const { reader: subject } = reader(HYPE_BLOCK + 1n, { simulate });
    expect(await subject.read(query(HYPE))).toEqual([
      expect.objectContaining({ txHash: HYPE_TX.hash, amount: "0.01", check: "clear" }),
    ]);
    expect(simulate).not.toHaveBeenCalled();
  });

  it("backs off on rate limits without losing the cursor", async () => {
    const { reader: subject, chain } = reader(PURR_BLOCK + 3n);
    chain.state.rateLimitNext = 1;
    expect(await subject.read(query(PURR))).toEqual([]);
    // 退避期内不发 RPC。
    const calls = chain.systemTxs.mock.calls.length;
    expect(await subject.read(query(PURR))).toEqual([]);
    expect(chain.systemTxs.mock.calls.length).toBe(calls);
  });
});
