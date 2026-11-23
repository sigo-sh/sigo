import { describe, expect, it, vi } from "vitest";

import type { HyperEvmWithdrawalGateReading } from "../../domain/withdraw/hyperEvmWithdrawalGate";
import {
  createHyperEvmSystemTxClient,
  decodeHyperEvmWithdrawalSystemTx,
  HYPEREVM_ARRIVAL_BACKOFF_BASE_MS,
  HYPEREVM_ARRIVAL_BUDGET_PER_MINUTE,
  HYPEREVM_RPC_MAX_BATCH,
  HyperEvmRpcRateLimitedError,
  HyperEvmWithdrawalArrivalReader,
  type HyperEvmRawSystemTx,
  type HyperEvmSystemTxClient,
} from "./HyperEvmWithdrawalArrivalReader";

// 逐字取自 testnet block 65804213 的 `eth_getSystemTxsByBlockNumber`（docs/spikes/hl-hyperevm-withdraw-shape/FINDINGS.md）。
const MASTER = "0x7fea6971eb1663623690edbb779a05dd9440d824" as const;
const CORE_DEPOSIT_WALLET = "0x0B80659a4076E9E93C7DbE0f10675A16a3e5C206" as const;
const NATIVE_USDC = "0x2B3370eE501B4a559b57D449569354196457D8Ab" as const;
const SAMPLE_BLOCK = 65_804_213n;
const SAMPLE_TIME_MS = 1_790_920_034_000;
const TOPUP_TX: HyperEvmRawSystemTx = {
  hash: "0x973567d8472fa010ed75e3a30097c5cb3152f7a2d564fb02826d813a94e375d5",
  from: "0xf9b10ef826e9aa275f1813034e3bd9b80224e535",
  to: "0x2b3370ee501b4a559b57d449569354196457d8ab",
  input:
    "0xa9059cbb0000000000000000000000000b80659a4076e9e93c7dbe0f10675a16a3e5c20600000000000000000000000000000000000000000000000000000000000f4240",
};
const WITHDRAWAL_TX: HyperEvmRawSystemTx = {
  hash: "0xbaaecd427d4ccfde5b7f3ad9a29689709a24f36225dc4fa9b44d4d704574e7b0",
  from: "0x2000000000000000000000000000000000000000",
  to: "0x0b80659a4076e9e93c7dbe0f10675a16a3e5c206",
  input:
    "0xa9059cbb0000000000000000000000007fea6971eb1663623690edbb779a05dd9440d82400000000000000000000000000000000000000000000000000000000000f4240",
};
/** mainnet 同形但调的不是 `transfer`（CCTP 提现那条，selector `0x6ddde35e`，FINDINGS 追加样本）。 */
const CCTP_SYSTEM_TX: HyperEvmRawSystemTx = {
  ...WITHDRAWAL_TX,
  hash: "0xf6457cc0ae972fe43b5257c8b5d0aa82874f6cf3bae43f05b32eb2c64153c9f3",
  input: `0x6ddde35e${WITHDRAWAL_TX.input.slice(10)}`,
};

const CHAIN = {
  getHyperEvmRpcUrl: () => "https://rpc.hyperliquid-testnet.xyz/evm",
  getCoreDepositWalletAddress: () => CORE_DEPOSIT_WALLET,
  getHyperEvmUsdcAddress: () => NATIVE_USDC,
};
const OPEN: HyperEvmWithdrawalGateReading = {
  coreDepositWalletPaused: false,
  usdcPaused: false,
  recipientBlacklisted: false,
};

describe("decodeHyperEvmWithdrawalSystemTx", () => {
  it("system address → CoreDepositWallet 的 transfer(master, 1000000) ⇒ 1 USDC 给 master", () => {
    expect(decodeHyperEvmWithdrawalSystemTx(WITHDRAWAL_TX, CORE_DEPOSIT_WALLET)).toEqual({
      txHash: WITHDRAWAL_TX.hash,
      recipient: MASTER,
      amount: "1",
    });
  });

  it("from 不是 USDC system address 不算（同块里先给 CoreDepositWallet 补额那条）", () => {
    expect(decodeHyperEvmWithdrawalSystemTx(TOPUP_TX, CORE_DEPOSIT_WALLET)).toBeNull();
    expect(
      decodeHyperEvmWithdrawalSystemTx(
        { ...WITHDRAWAL_TX, from: TOPUP_TX.from },
        CORE_DEPOSIT_WALLET,
      ),
    ).toBeNull();
  });

  it("to 不是 CoreDepositWallet 不算", () => {
    expect(
      decodeHyperEvmWithdrawalSystemTx({ ...WITHDRAWAL_TX, to: NATIVE_USDC }, CORE_DEPOSIT_WALLET),
    ).toBeNull();
    expect(
      decodeHyperEvmWithdrawalSystemTx({ ...WITHDRAWAL_TX, to: null }, CORE_DEPOSIT_WALLET),
    ).toBeNull();
  });

  it("不是 transfer 调用（CCTP 提现那条 system tx / 坏 calldata）不算", () => {
    expect(decodeHyperEvmWithdrawalSystemTx(CCTP_SYSTEM_TX, CORE_DEPOSIT_WALLET)).toBeNull();
    expect(
      decodeHyperEvmWithdrawalSystemTx(
        { ...WITHDRAWAL_TX, input: "0xa9059cbb" },
        CORE_DEPOSIT_WALLET,
      ),
    ).toBeNull();
  });
});

/** 线性链：块号 b 的时间 = 基准 + (b − 基准块) 秒；system tx 由测试按块挂。 */
function fakeChain(head: bigint) {
  const txsByBlock = new Map<bigint, HyperEvmRawSystemTx[]>([
    [SAMPLE_BLOCK, [TOPUP_TX, WITHDRAWAL_TX]],
  ]);
  const state = { head, rateLimitNext: 0 };
  const systemTxs = vi.fn((blocks: readonly bigint[]) => {
    if (state.rateLimitNext > 0) {
      state.rateLimitNext -= 1;
      return Promise.reject(new HyperEvmRpcRateLimitedError("rate limited"));
    }
    return Promise.resolve(blocks.map((block) => txsByBlock.get(block) ?? []));
  });
  const client: HyperEvmSystemTxClient = {
    headBlock: () => Promise.resolve(state.head),
    blockTimestampMs: (block) =>
      Promise.resolve(SAMPLE_TIME_MS + Number(block - SAMPLE_BLOCK) * 1_000),
    systemTxs,
  };
  return { client, state, systemTxs, txsByBlock };
}

/** 缺省时钟每读一次前进 1 分钟：预算恒满，只关心扫描顺序的用例不受令牌桶影响。 */
function advancingClock(): () => number {
  let now = 0;
  return () => (now += 60_000);
}

function makeReader(
  chain: ReturnType<typeof fakeChain>,
  readGate: (recipient: string) => Promise<HyperEvmWithdrawalGateReading> = () =>
    Promise.resolve(OPEN),
  now: () => number = advancingClock(),
) {
  return new HyperEvmWithdrawalArrivalReader(CHAIN, {
    clientFor: () => chain.client,
    readGate,
    now,
  });
}

/** 提交时刻 = 样本块时间；sinceMs = 提交 − 60 s 容差。 */
const QUERY = {
  master: MASTER,
  destination: MASTER,
  routeId: "hyperevm" as const,
  sinceMs: SAMPLE_TIME_MS - 60_000,
  submittedAt: SAMPLE_TIME_MS,
};
/** 前向起点 = submittedAt − 5 s 对应的块。 */
const FOCUS_BLOCK = SAMPLE_BLOCK - 5n;

function scannedBlocks(chain: ReturnType<typeof fakeChain>, call: number): readonly bigint[] {
  return chain.systemTxs.mock.calls[call]?.[0] ?? [];
}

describe("HyperEvmWithdrawalArrivalReader", () => {
  it("从 submittedAt − 5s 对应的块向前扫，解码出到账并复查闸 ⇒ clear 记录（claimKey = system tx hash）", async () => {
    const chain = fakeChain(SAMPLE_BLOCK + 5n);
    const records = await makeReader(chain).read(QUERY);
    expect(records).toEqual([
      {
        routeId: "hyperevm",
        txHash: WITHDRAWAL_TX.hash,
        claimKey: WITHDRAWAL_TX.hash,
        recipient: MASTER,
        amount: "1",
        time: SAMPLE_TIME_MS,
        targetCheck: "clear",
      },
    ]);
    expect(scannedBlocks(chain, 0)[0]).toBe(FOCUS_BLOCK);
  });

  it("游标增量：前向只扫新块；追上链头后回补 [sinceMs, 前向起点) 的容差窗口", async () => {
    const chain = fakeChain(SAMPLE_BLOCK + 5n);
    const reader = makeReader(chain);
    await reader.read(QUERY);
    chain.state.head = SAMPLE_BLOCK + 8n;
    const records = await reader.read(QUERY);
    expect(scannedBlocks(chain, 1)).toEqual([
      SAMPLE_BLOCK + 6n,
      SAMPLE_BLOCK + 7n,
      SAMPLE_BLOCK + 8n,
    ]);
    expect(records).toHaveLength(1);
    // 链头没动：转去回补，从 sinceMs 对应的块起、不超过 batch 上限
    await reader.read(QUERY);
    const backfill = scannedBlocks(chain, 2);
    expect(backfill[0]).toBe(SAMPLE_BLOCK - 60n);
    expect(backfill).toHaveLength(HYPEREVM_RPC_MAX_BATCH);
  });

  it("前向扫够 30 块仍没追上链头，也先回补容差窗口", async () => {
    const chain = fakeChain(SAMPLE_BLOCK + 500n);
    const reader = makeReader(chain);
    // 预算恒满：每轮前向满 20 块，两轮后前向已过 30 块 ⇒ 第三轮回补
    await reader.read(QUERY);
    await reader.read(QUERY);
    await reader.read(QUERY);
    expect(scannedBlocks(chain, 0)[0]).toBe(FOCUS_BLOCK);
    expect(scannedBlocks(chain, 1)[0]).toBe(FOCUS_BLOCK + 20n);
    expect(scannedBlocks(chain, 1)).toHaveLength(HYPEREVM_RPC_MAX_BATCH);
    expect(scannedBlocks(chain, 2)[0]).toBe(SAMPLE_BLOCK - 60n);
  });

  it("每轮至多一个 batch（≤ 20 条），batch 内每条计入预算；预算耗尽不发 RPC，按速率补充", async () => {
    const chain = fakeChain(SAMPLE_BLOCK + 500n);
    let now = 0;
    const reader = makeReader(chain, undefined, () => now);
    await reader.read({ ...QUERY, submittedAt: SAMPLE_TIME_MS - 100_000, sinceMs: 0 });
    const first = scannedBlocks(chain, 0);
    expect(first.length).toBeLessThanOrEqual(HYPEREVM_RPC_MAX_BATCH);
    expect(chain.systemTxs).toHaveBeenCalledTimes(1);

    // 时间不走：令牌已花光，不再发请求
    await reader.read({ ...QUERY, submittedAt: SAMPLE_TIME_MS - 100_000, sinceMs: 0 });
    expect(chain.systemTxs).toHaveBeenCalledTimes(1);

    // 补 3 枚 ⇒ 下一轮恰好扫 3 块，从上一批之后接着扫
    now += (60_000 / HYPEREVM_ARRIVAL_BUDGET_PER_MINUTE) * 3;
    await reader.read({ ...QUERY, submittedAt: SAMPLE_TIME_MS - 100_000, sinceMs: 0 });
    const second = scannedBlocks(chain, 1);
    expect(second).toHaveLength(3);
    expect(second[0]).toBe((first.at(-1) ?? 0n) + 1n);
  });

  it("限流退避：本轮不抛、游标不前进；退避期内不发 RPC，到期后从原处续扫", async () => {
    const chain = fakeChain(SAMPLE_BLOCK + 5n);
    let now = 1_000;
    const reader = makeReader(chain, undefined, () => now);
    chain.state.rateLimitNext = 1;
    await expect(reader.read(QUERY)).resolves.toEqual([]);
    expect(chain.systemTxs).toHaveBeenCalledTimes(1);

    now += HYPEREVM_ARRIVAL_BACKOFF_BASE_MS - 1;
    await expect(reader.read(QUERY)).resolves.toEqual([]);
    expect(chain.systemTxs).toHaveBeenCalledTimes(1);

    now += 60_000;
    const records = await reader.read(QUERY);
    expect(scannedBlocks(chain, 1)[0]).toBe(FOCUS_BLOCK);
    expect(records).toHaveLength(1);
  });

  it("连续限流时退避翻倍", async () => {
    const chain = fakeChain(SAMPLE_BLOCK + 5n);
    let now = 0;
    const reader = makeReader(chain, undefined, () => now);
    chain.state.rateLimitNext = 2;
    await reader.read(QUERY);
    now += HYPEREVM_ARRIVAL_BACKOFF_BASE_MS;
    await reader.read(QUERY);
    now += HYPEREVM_ARRIVAL_BACKOFF_BASE_MS * 2 - 1;
    await reader.read(QUERY);
    expect(chain.systemTxs).toHaveBeenCalledTimes(2);
    now += 60_000;
    await expect(reader.read(QUERY)).resolves.toHaveLength(1);
  });

  it("非限流错误照常抛出（调用方记一笔、下一轮重试）", async () => {
    const chain = fakeChain(SAMPLE_BLOCK + 5n);
    chain.systemTxs.mockRejectedValueOnce(new Error("boom"));
    const reader = makeReader(chain);
    await expect(reader.read(QUERY)).rejects.toThrow("boom");
    await expect(reader.read(QUERY)).resolves.toHaveLength(1);
  });

  it("到账后复查闸翻转 ⇒ blocked 记录", async () => {
    const chain = fakeChain(SAMPLE_BLOCK + 5n);
    const records = await makeReader(chain, () =>
      Promise.resolve({ ...OPEN, recipientBlacklisted: true }),
    ).read(QUERY);
    expect(records).toMatchObject([{ txHash: WITHDRAWAL_TX.hash, targetCheck: "blocked" }]);
  });

  it("复查读不到：不产出没有结论的记录，下一轮先补读闸（不重扫已扫的块）", async () => {
    const chain = fakeChain(SAMPLE_BLOCK + 5n);
    const readGate = vi
      .fn<(recipient: string) => Promise<HyperEvmWithdrawalGateReading>>()
      .mockRejectedValueOnce(new Error("eth_call failed"))
      .mockResolvedValue(OPEN);
    const reader = makeReader(chain, readGate);
    await expect(reader.read(QUERY)).rejects.toThrow("eth_call failed");
    const records = await reader.read(QUERY);
    expect(records).toMatchObject([{ targetCheck: "clear" }]);
    expect(readGate).toHaveBeenCalledWith(MASTER);
    expect(chain.systemTxs.mock.calls.slice(1).flatMap(([blocks]) => blocks)).not.toContain(
      SAMPLE_BLOCK,
    );
  });

  it("收款人不是本账户的 system tx 不产出、不触发复查", async () => {
    const chain = fakeChain(SAMPLE_BLOCK + 5n);
    const readGate = vi.fn(() => Promise.resolve(OPEN));
    const records = await makeReader(chain, readGate).read({
      ...QUERY,
      master: "0x1111111111111111111111111111111111111111",
      destination: "0x1111111111111111111111111111111111111111",
    });
    expect(records).toEqual([]);
    expect(readGate).not.toHaveBeenCalled();
  });
});

describe("createHyperEvmSystemTxClient", () => {
  const RPC = "https://rpc.example/evm";

  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), { status });
  }

  it("多块读合成一次 batch，按 id 对回原顺序", async () => {
    const fetchImpl = vi.fn((_url: string, init?: RequestInit) => {
      const requests = JSON.parse(String(init?.body)) as { id: number; params: [string] }[];
      return Promise.resolve(
        jsonResponse(
          [...requests].reverse().map((request) => ({
            jsonrpc: "2.0",
            id: request.id,
            result: request.params[0] === "0x3ec17b5" ? [WITHDRAWAL_TX] : [],
          })),
        ),
      );
    });
    const client = createHyperEvmSystemTxClient(RPC, fetchImpl as typeof fetch);
    const result = await client.systemTxs([SAMPLE_BLOCK - 1n, SAMPLE_BLOCK]);
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(result).toEqual([[], [WITHDRAWAL_TX]]);
  });

  it("超过 batch 上限的块数拆成多次请求（每次 ≤ 20 条）", async () => {
    const fetchImpl = vi.fn((_url: string, init?: RequestInit) => {
      const requests = JSON.parse(String(init?.body)) as { id: number }[];
      return Promise.resolve(
        jsonResponse(requests.map((request) => ({ jsonrpc: "2.0", id: request.id, result: [] }))),
      );
    });
    const client = createHyperEvmSystemTxClient(RPC, fetchImpl as typeof fetch);
    const blocks = Array.from({ length: 25 }, (_, index) => SAMPLE_BLOCK + BigInt(index));
    await expect(client.systemTxs(blocks)).resolves.toHaveLength(25);
    const sizes = fetchImpl.mock.calls.map(
      ([, init]) => (JSON.parse(String(init?.body)) as unknown[]).length,
    );
    expect(sizes).toEqual([20, 5]);
  });

  it("HTTP 429、逐条 -32005 与整批 id:null 的 -32005 信封都抛限流错误", async () => {
    const limited = createHyperEvmSystemTxClient(RPC, (() =>
      Promise.resolve(new Response("", { status: 429 }))) as typeof fetch);
    await expect(limited.headBlock()).rejects.toBeInstanceOf(HyperEvmRpcRateLimitedError);

    const rpcLimited = createHyperEvmSystemTxClient(RPC, (() =>
      Promise.resolve(
        jsonResponse([{ jsonrpc: "2.0", id: 0, error: { code: -32005, message: "rate limited" } }]),
      )) as typeof fetch);
    await expect(rpcLimited.systemTxs([SAMPLE_BLOCK])).rejects.toBeInstanceOf(
      HyperEvmRpcRateLimitedError,
    );

    // testnet 实测原文：整批限流回单个对象而非数组
    const envelopeLimited = createHyperEvmSystemTxClient(RPC, (() =>
      Promise.resolve(
        jsonResponse({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32005, message: "rate limited" },
        }),
      )) as typeof fetch);
    await expect(envelopeLimited.headBlock()).rejects.toBeInstanceOf(HyperEvmRpcRateLimitedError);
  });

  it("整批被拒的其他信封（-32010 超 batch 上限）抛带原文的普通错误", async () => {
    const client = createHyperEvmSystemTxClient(RPC, (() =>
      Promise.resolve(
        jsonResponse({
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32010,
            message: "The batch request was too large",
            data: "Exceeded max limit of 20",
          },
        }),
      )) as typeof fetch);
    const failure = client.systemTxs([SAMPLE_BLOCK]);
    await expect(failure).rejects.not.toBeInstanceOf(HyperEvmRpcRateLimitedError);
    await expect(failure).rejects.toThrow(
      '-32010 The batch request was too large ("Exceeded max limit of 20")',
    );
  });

  it("区块时间按秒转毫秒", async () => {
    const client = createHyperEvmSystemTxClient(RPC, (() =>
      Promise.resolve(
        jsonResponse([{ jsonrpc: "2.0", id: 0, result: { timestamp: "0x6aac6a62" } }]),
      )) as typeof fetch);
    await expect(client.blockTimestampMs(SAMPLE_BLOCK)).resolves.toBe(0x6aac6a62 * 1_000);
  });
});
