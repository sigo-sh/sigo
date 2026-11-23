/**
 * HyperEvmWithdrawalArrivalReader — HyperEVM 路线提现到账检测的目标链读源（ADR-0159 决策 3、4、9）。
 *
 * HyperCore → HyperEVM 的 USDC 由 HyperCore 发起的 system tx 入账：`from` = USDC system address `0x2000…0000`，
 * `to` = CoreDepositWallet，calldata = `transfer(master, amount)`。system tx 在 `eth_getLogs` 与
 * `eth_getTransactionReceipt` 里都看不到，只能用 `eth_getSystemTxsByBlockNumber` 逐块扫
 * （docs/spikes/hl-hyperevm-withdraw-shape/FINDINGS.md 结论 3；
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/hyperevm/json-rpc）。
 * 同一地址同一笔 CCTP 提现在 HyperEVM 上也有一条 `0x2000…` → CoreDepositWallet 的 system tx，但调的不是
 * `transfer`（selector 不同，FINDINGS 追加样本），按 selector 过滤即排除。
 *
 * - 扫描先从 `submittedAt`（前推 `HYPEREVM_ARRIVAL_FOCUS_LEAD_MS`）对应的块向前追链头——到账几乎都紧随提交；
 *   前向扫过 `HYPEREVM_ARRIVAL_FOCUS_BLOCKS` 块或追上链头后，再回补 `[sinceMs, 前向起点)` 的时钟容差窗口，
 *   之后继续前向。按查询记游标增量推进，不做全链回扫。
 * - 公共 RPC 限额 100 req/min/IP，batch 至多 20 条（超了整批 `-32010`；两网实测）
 *   （https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits）。
 *   batch 内每条按一次请求计入本 reader 的令牌桶预算（自限一半额度），每轮至多一个 batch。
 * - 整批被拒时 RPC 回的是单个对象 `{"id":null,"error":…}` 而非数组：`-32005` 识别为限流并退避（本轮停在失败的块，
 *   退避期内不发 RPC，连续限流翻倍、封顶），其他错误照常抛出，由调用方记一笔、下一轮重试。
 * - 匹配到候选 system tx 后**复查**提交前闸（ADR-0159 决策 9），把结论标在记录上（`targetCheck`）；
 *   复查读不到时候选留在游标状态里，下一轮先补读闸，不产出没有复查结论的记录。
 *
 * RPC 与合约地址由壳经 funds runtime 注入的链配置决定，每次调用现取——网络切换后不读旧链。
 */
import BigNumber from "bignumber.js";
import { decodeFunctionData, erc20Abi, type Hex } from "viem";

import type { Address } from "@sigla/shared-kernel";

import {
  hyperEvmWithdrawalGateBlock,
  type HyperEvmWithdrawalGateReading,
} from "../../domain/withdraw/hyperEvmWithdrawalGate";
import {
  USDC_SYSTEM_ADDRESS,
  type WithdrawalArrivalRecord,
} from "../../domain/withdrawal-flow/withdrawalMatch";
import {
  readHyperEvmWithdrawalGateFor,
  type HyperEvmWithdrawalGateChainConfig,
} from "../withdraw/HyperEvmWithdrawalGateReader";
import type { WithdrawalArrivalQuery } from "./ArbitrumWithdrawalArrivalReader";

/** HyperEVM RPC 单个 JSON-RPC batch 的条数上限（超了整批 `-32010 Exceeded max limit of 20`，两网实测）。 */
export const HYPEREVM_RPC_MAX_BATCH = 20;
/**
 * 本 reader 的请求预算（令牌桶，batch 每条计一次）：每分钟 50、突发 20。官方限额 100 req/min/IP，
 * 留一半给同一 IP 的余额读、提交前闸与其他标签页；任意一分钟内至多突发 + 补充 ≈ 70。
 */
export const HYPEREVM_ARRIVAL_BUDGET_PER_MINUTE = 50;
export const HYPEREVM_ARRIVAL_BUDGET_BURST = HYPEREVM_RPC_MAX_BATCH;
/** 前向扫描起点比 `submittedAt` 早多少（客户端时钟通常只差秒级；更大的偏差由回补窗口兜住）。 */
export const HYPEREVM_ARRIVAL_FOCUS_LEAD_MS = 5_000;
/** 前向扫过这么多块（HyperEVM 约 1 块/秒）仍未追上链头，也先回补容差窗口，避免回补被一直推后。 */
export const HYPEREVM_ARRIVAL_FOCUS_BLOCKS = 30n;
/** 限流退避：首轮 2 s，连续限流翻倍，封顶 60 s。 */
export const HYPEREVM_ARRIVAL_BACKOFF_BASE_MS = 2_000;
export const HYPEREVM_ARRIVAL_BACKOFF_MAX_MS = 60_000;
/** 按时间找起点时的迭代上限（每轮按时间差回退，通常 1–2 轮收敛）。 */
const START_BLOCK_SEARCH_LIMIT = 8;
/** 复查提交前闸的请求数（三次 `eth_call`）。 */
const GATE_READ_COST = 3;
/** HyperEVM 原生 USDC 的 decimals（`transfer` 金额为 EVM 单位，spike 样本 `1000000` = 1.0）。 */
const HYPEREVM_USDC_DECIMALS = 6;
/** JSON-RPC 限流错误码（HyperEVM 公共 RPC 实测 `-32005 rate limited`，FINDINGS 结论 7）。 */
const RATE_LIMITED_CODE = -32005;

/** `eth_getSystemTxsByBlockNumber` 返回的 system tx（只取匹配需要的字段）。 */
export interface HyperEvmRawSystemTx {
  readonly hash: Hex;
  readonly from: string;
  readonly to: string | null;
  readonly input: Hex;
  /** 原生转账额（wei，hex）；HYPE native 的 Spot→EVM 只靠它（hl-core-evm-transfer-system-tx FINDINGS 结论 2）。 */
  readonly value?: string;
}

/** 读链的最小端口（生产实现走 JSON-RPC batch；单测注入假实现）。 */
export interface HyperEvmSystemTxClient {
  headBlock(): Promise<bigint>;
  /** 区块时间（ms；链上是秒级）。 */
  blockTimestampMs(block: bigint): Promise<number>;
  /** 多个块的 system tx，与入参同序（一次 batch）。 */
  systemTxs(blocks: readonly bigint[]): Promise<HyperEvmRawSystemTx[][]>;
}

/** 壳注入的 HyperEVM 链配置（结构上即 shared-kernel `NetworkConfig`）。 */
export type HyperEvmWithdrawalArrivalChainConfig = HyperEvmWithdrawalGateChainConfig;

/** 限流：调用方据此退避，不当作一般失败。 */
export class HyperEvmRpcRateLimitedError extends Error {
  override readonly name = "HyperEvmRpcRateLimitedError";
}

/** 解码出的一笔对 `recipient` 的 HyperEVM 提现到账（尚未复查提交前闸）。 */
export interface HyperEvmWithdrawalTransfer {
  readonly txHash: `0x${string}`;
  readonly recipient: string;
  /** human 单位。 */
  readonly amount: string;
}

/**
 * 把一条 system tx 解码成 USDC 提现到账：`from` = USDC system address、`to` = CoreDepositWallet、
 * calldata = `transfer(recipient, amount)`。任何一项不符返回 `null`（含 CCTP 提现那条非 `transfer` 调用）。
 */
export function decodeHyperEvmWithdrawalSystemTx(
  tx: HyperEvmRawSystemTx,
  coreDepositWallet: Address,
): HyperEvmWithdrawalTransfer | null {
  if (tx.from.toLowerCase() !== USDC_SYSTEM_ADDRESS) return null;
  if (tx.to === null || tx.to.toLowerCase() !== coreDepositWallet.toLowerCase()) return null;
  try {
    const call = decodeFunctionData({ abi: erc20Abi, data: tx.input });
    if (call.functionName !== "transfer") return null;
    const [recipient, units] = call.args;
    return {
      txHash: tx.hash.toLowerCase() as `0x${string}`,
      recipient: recipient.toLowerCase(),
      amount: new BigNumber(units.toString()).shiftedBy(-HYPEREVM_USDC_DECIMALS).toFixed(),
    };
  } catch {
    // calldata 解不出 ERC-20 调用 ⇒ 不是 HyperEVM 提现到账，按「不是本笔」丢弃（不是错误）。
    return null;
  }
}

interface PendingTransfer extends HyperEvmWithdrawalTransfer {
  readonly time: number;
}

/** 回补容差窗口的进度：未开始 / 剩余区间 `[next, end]` / 已完成。 */
type BackfillState = "pending" | { next: bigint; readonly end: bigint } | "done";

interface ScanCursor {
  /** 前向扫描的起点块（`submittedAt` 附近）；`null` = 尚未定位。 */
  focusBlock: bigint | null;
  /** 前向下一块。 */
  forwardNext: bigint;
  backfill: BackfillState;
  /** 上次读到的链头；前向没追上它之前不重读。 */
  knownHead: bigint;
  /** 已解码、尚未拿到复查结论的候选。 */
  pending: PendingTransfer[];
  /** 已带复查结论的记录（累积；同一查询的后续轮询原样带上）。 */
  readonly records: WithdrawalArrivalRecord[];
  backoffUntil: number;
  backoffMs: number;
}

/**
 * 令牌桶：容量 `burst`，每 `60s / perMinute` 补一枚（缺省为本 reader 的 50 / 20）。
 * 允许小额透支（定位起点块的几次读不可拆），透支在后续补充里扣回。账户内划转读源用同一个类、另给额度。
 */
export class RequestBudget {
  private readonly refillMs: number;
  private readonly burst: number;
  private tokens: number;
  private refilledAt: number;
  private readonly now: () => number;

  constructor(
    now: () => number,
    perMinute = HYPEREVM_ARRIVAL_BUDGET_PER_MINUTE,
    burst = HYPEREVM_ARRIVAL_BUDGET_BURST,
  ) {
    this.now = now;
    this.refillMs = 60_000 / perMinute;
    this.burst = burst;
    this.tokens = burst;
    this.refilledAt = now();
  }

  available(): number {
    const elapsed = this.now() - this.refilledAt;
    const gained = (elapsed - (elapsed % this.refillMs)) / this.refillMs;
    if (gained > 0) {
      this.tokens = Math.min(this.burst, this.tokens + gained);
      this.refilledAt += gained * this.refillMs;
    }
    return this.tokens;
  }

  spend(count: number): void {
    this.available();
    this.tokens -= count;
  }
}

/** 把读链 client 的每次请求（batch 按条）记到预算上。 */
export function meteredClient(
  client: HyperEvmSystemTxClient,
  budget: RequestBudget,
): HyperEvmSystemTxClient {
  return {
    headBlock: () => {
      budget.spend(1);
      return client.headBlock();
    },
    blockTimestampMs: (block) => {
      budget.spend(1);
      return client.blockTimestampMs(block);
    },
    systemTxs: (blocks) => {
      budget.spend(blocks.length);
      return client.systemTxs(blocks);
    },
  };
}

export interface HyperEvmWithdrawalArrivalReaderOptions {
  /** 按 RPC 地址建读链 client；缺省为 JSON-RPC batch 实现。 */
  readonly clientFor?: (rpcUrl: string) => HyperEvmSystemTxClient;
  /** 复查提交前闸；缺省按链配置现读。 */
  readonly readGate?: (recipient: Address) => Promise<HyperEvmWithdrawalGateReading>;
  readonly now?: () => number;
}

export class HyperEvmWithdrawalArrivalReader {
  private readonly chain: HyperEvmWithdrawalArrivalChainConfig;
  private readonly clientFor: (rpcUrl: string) => HyperEvmSystemTxClient;
  private readonly readGate: (recipient: Address) => Promise<HyperEvmWithdrawalGateReading>;
  private readonly now: () => number;
  private readonly cursors = new Map<string, ScanCursor>();
  /** 预算按 RPC 地址（即按网络）记，跨查询共享。 */
  private readonly budgets = new Map<string, RequestBudget>();

  constructor(
    chain: HyperEvmWithdrawalArrivalChainConfig,
    options: HyperEvmWithdrawalArrivalReaderOptions = {},
  ) {
    this.chain = chain;
    this.clientFor = options.clientFor ?? createHyperEvmSystemTxClient;
    this.readGate =
      options.readGate ?? ((recipient) => readHyperEvmWithdrawalGateFor(this.chain, recipient));
    this.now = options.now ?? Date.now;
  }

  async read(query: WithdrawalArrivalQuery): Promise<WithdrawalArrivalRecord[]> {
    const rpcUrl = this.chain.getHyperEvmRpcUrl();
    const account = query.master.toLowerCase();
    const key = `${rpcUrl}:${account}:${query.sinceMs}`;
    // 同一账户同一时刻至多一条提现 Flow（单名额）：换了查询即丢掉旧游标，不随会话无界增长。
    for (const stale of this.cursors.keys()) {
      if (stale !== key && stale.startsWith(`${rpcUrl}:${account}:`)) this.cursors.delete(stale);
    }
    const cursor = this.cursors.get(key) ?? {
      focusBlock: null,
      forwardNext: 0n,
      backfill: "pending",
      knownHead: -1n,
      pending: [],
      records: [],
      backoffUntil: 0,
      backoffMs: 0,
    };
    this.cursors.set(key, cursor);
    if (this.now() < cursor.backoffUntil) return [...cursor.records];

    const budget = this.budgetFor(rpcUrl);
    try {
      // 先补没拿到结论的候选（复查读不到时留下的），再花剩余预算扫块。
      await this.recheck(cursor, query.master, budget);
      await this.scan(
        meteredClient(this.clientFor(rpcUrl), budget),
        budget,
        cursor,
        account,
        query,
      );
      await this.recheck(cursor, query.master, budget);
      cursor.backoffMs = 0;
    } catch (error) {
      if (!isRateLimited(error)) throw error;
      cursor.backoffMs = Math.min(
        cursor.backoffMs === 0 ? HYPEREVM_ARRIVAL_BACKOFF_BASE_MS : cursor.backoffMs * 2,
        HYPEREVM_ARRIVAL_BACKOFF_MAX_MS,
      );
      cursor.backoffUntil = this.now() + cursor.backoffMs;
    }
    return [...cursor.records];
  }

  private budgetFor(rpcUrl: string): RequestBudget {
    let budget = this.budgets.get(rpcUrl);
    if (budget === undefined) {
      budget = new RequestBudget(this.now);
      this.budgets.set(rpcUrl, budget);
    }
    return budget;
  }

  /**
   * 每轮至多扫一批块（不超过 batch 上限与剩余预算）：前向优先，前向追上链头或扫够
   * `HYPEREVM_ARRIVAL_FOCUS_BLOCKS` 后回补容差窗口。游标只越过成功读完的块。
   */
  private async scan(
    client: HyperEvmSystemTxClient,
    budget: RequestBudget,
    cursor: ScanCursor,
    account: string,
    query: WithdrawalArrivalQuery,
  ): Promise<void> {
    if (budget.available() <= 0) return;
    if (cursor.focusBlock === null) {
      const focusMs = Math.max(query.sinceMs, query.submittedAt - HYPEREVM_ARRIVAL_FOCUS_LEAD_MS);
      cursor.knownHead = await client.headBlock();
      const focusBlock = await findBlockAtOrBefore(client, cursor.knownHead, focusMs);
      cursor.focusBlock = focusBlock;
      cursor.forwardNext = focusBlock;
      if (focusMs <= query.sinceMs) cursor.backfill = "done";
    }
    const focusBlock = cursor.focusBlock;

    const forwardDue = cursor.forwardNext - focusBlock < HYPEREVM_ARRIVAL_FOCUS_BLOCKS;
    if (cursor.backfill === "done" || forwardDue) {
      if (cursor.forwardNext > cursor.knownHead) {
        if (budget.available() <= 0) return;
        cursor.knownHead = await client.headBlock();
      }
      if (cursor.forwardNext <= cursor.knownHead) {
        cursor.forwardNext = await this.scanRange(
          client,
          budget,
          cursor,
          account,
          cursor.forwardNext,
          cursor.knownHead,
        );
        return;
      }
      if (cursor.backfill === "done") return;
    }

    // 前向已追上链头或扫够优先段：回补 `[sinceMs 对应块, focusBlock)`。
    if (cursor.backfill === "pending") {
      if (budget.available() <= 0) return;
      const floor = await findBlockAtOrBefore(client, focusBlock, query.sinceMs);
      cursor.backfill = floor < focusBlock ? { next: floor, end: focusBlock - 1n } : "done";
    }
    if (cursor.backfill === "done") return;
    const next = await this.scanRange(
      client,
      budget,
      cursor,
      account,
      cursor.backfill.next,
      cursor.backfill.end,
    );
    cursor.backfill = next > cursor.backfill.end ? "done" : { ...cursor.backfill, next };
  }

  /** 扫 `[from, to]` 的前一段（受 batch 上限与剩余预算约束），候选放进 pending；返回下一块。 */
  private async scanRange(
    client: HyperEvmSystemTxClient,
    budget: RequestBudget,
    cursor: ScanCursor,
    account: string,
    from: bigint,
    to: bigint,
  ): Promise<bigint> {
    const room = Math.min(budget.available(), HYPEREVM_RPC_MAX_BATCH);
    if (room <= 0) return from;
    const last = minBigInt(to, from + BigInt(room) - 1n);
    const blocks: bigint[] = [];
    for (let block = from; block <= last; block += 1n) blocks.push(block);
    const perBlock = await client.systemTxs(blocks);
    const coreDepositWallet = this.chain.getCoreDepositWalletAddress();
    const found: PendingTransfer[] = [];
    for (const [index, txs] of perBlock.entries()) {
      const transfers = txs
        .map((tx) => decodeHyperEvmWithdrawalSystemTx(tx, coreDepositWallet))
        .filter((transfer) => transfer !== null && transfer.recipient === account);
      if (transfers.length === 0) continue;
      const block = blocks[index];
      if (block === undefined) continue;
      const time = await client.blockTimestampMs(block);
      for (const transfer of transfers) if (transfer !== null) found.push({ ...transfer, time });
    }
    cursor.pending.push(...found);
    return last + 1n;
  }

  /** 候选到账复查提交前闸（ADR-0159 决策 9），带上结论转成记录；读不到时候选留到下一轮。 */
  private async recheck(
    cursor: ScanCursor,
    account: Address,
    budget: RequestBudget,
  ): Promise<void> {
    if (cursor.pending.length === 0) return;
    budget.spend(GATE_READ_COST);
    const reading = await this.readGate(account);
    const targetCheck = hyperEvmWithdrawalGateBlock(reading) === null ? "clear" : "blocked";
    cursor.records.push(
      ...cursor.pending.map((transfer): WithdrawalArrivalRecord => ({
        routeId: "hyperevm",
        txHash: transfer.txHash,
        claimKey: transfer.txHash,
        recipient: transfer.recipient,
        amount: transfer.amount,
        time: transfer.time,
        targetCheck,
      })),
    );
    cursor.pending = [];
  }
}

function minBigInt(a: bigint, b: bigint): bigint {
  return a < b ? a : b;
}

/**
 * 从 `from` 往回找时间不晚于 `targetMs` 的块：按「约 1 块/秒」估回退量，读出该块时间后按差值继续回退。
 * HyperEVM 小块 1 秒一块、大块每分钟一块穿插，估算略偏晚，迭代一两轮即落到目标之前。
 */
export async function findBlockAtOrBefore(
  client: HyperEvmSystemTxClient,
  from: bigint,
  targetMs: number,
): Promise<bigint> {
  let block = from;
  for (let i = 0; i < START_BLOCK_SEARCH_LIMIT; i += 1) {
    const time = await client.blockTimestampMs(block);
    if (time <= targetMs || block === 0n) return block;
    // 毫秒差按秒向上取整（整数运算，至少回退 1 块）。
    const back = (BigInt(time - targetMs) + 999n) / 1_000n;
    block = block > back ? block - back : 0n;
  }
  return block;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** 沿 `cause` 链找限流信号：本文件的限流错误、HTTP 429 或 JSON-RPC `-32005`。 */
export function isRateLimited(error: unknown): boolean {
  for (let current: unknown = error, depth = 0; isRecord(current) && depth < 5; depth += 1) {
    if (current instanceof HyperEvmRpcRateLimitedError) return true;
    if (current["status"] === 429 || current["code"] === RATE_LIMITED_CODE) return true;
    current = current["cause"];
  }
  return false;
}

interface JsonRpcResponse {
  readonly id: number;
  readonly result?: unknown;
  readonly error?: { readonly code: number; readonly message: string };
}

/** 生产实现：裸 JSON-RPC（system tx 方法不在 viem 的 public actions 里），多块读合成一次 batch。 */
export function createHyperEvmSystemTxClient(
  rpcUrl: string,
  fetchImpl: typeof fetch = fetch,
): HyperEvmSystemTxClient {
  const call = async (
    requests: readonly { readonly method: string; readonly params: readonly unknown[] }[],
  ): Promise<unknown[]> => {
    const body = requests.map((request, id) => ({ jsonrpc: "2.0", id, ...request }));
    const response = await fetchImpl(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (response.status === 429) {
      throw new HyperEvmRpcRateLimitedError("HyperEVM RPC rate limited (HTTP 429)");
    }
    if (!response.ok) throw new Error(`HyperEVM RPC HTTP ${response.status}`);
    const payload: unknown = await response.json();
    // 整批被拒（限流 / 超 batch 上限）时回单个 `{"id":null,"error":…}`，不是数组。
    if (!Array.isArray(payload)) throw batchError(payload);
    const items = payload as JsonRpcResponse[];
    const byId = new Map(items.map((item) => [item.id, item]));
    return requests.map((request, id) => {
      const item = byId.get(id);
      if (item === undefined)
        throw new Error(`HyperEVM RPC: missing response for ${request.method}`);
      if (item.error !== undefined) {
        if (item.error.code === RATE_LIMITED_CODE) {
          throw new HyperEvmRpcRateLimitedError(`HyperEVM RPC rate limited: ${item.error.message}`);
        }
        throw new Error(`HyperEVM RPC ${request.method} failed: ${item.error.message}`);
      }
      return item.result;
    });
  };
  const single = async (method: string, params: readonly unknown[]): Promise<unknown> => {
    const [result] = await call([{ method, params }]);
    return result;
  };
  const hexQuantity = (value: unknown, label: string): bigint => {
    if (typeof value !== "string" || !/^0x[0-9a-f]+$/i.test(value)) {
      throw new Error(`HyperEVM RPC: ${label} is not a hex quantity`);
    }
    return BigInt(value);
  };
  return {
    async headBlock() {
      return hexQuantity(await single("eth_blockNumber", []), "eth_blockNumber");
    },
    async blockTimestampMs(block) {
      const result = await single("eth_getBlockByNumber", [`0x${block.toString(16)}`, false]);
      if (!isRecord(result)) throw new Error(`HyperEVM RPC: block ${block} not found`);
      return Number(hexQuantity(result["timestamp"], "block timestamp") * 1_000n);
    },
    async systemTxs(blocks) {
      const out: HyperEvmRawSystemTx[][] = [];
      for (let start = 0; start < blocks.length; start += HYPEREVM_RPC_MAX_BATCH) {
        const results = await call(
          blocks.slice(start, start + HYPEREVM_RPC_MAX_BATCH).map((block) => ({
            method: "eth_getSystemTxsByBlockNumber",
            params: [`0x${block.toString(16)}`],
          })),
        );
        for (const result of results) {
          out.push(Array.isArray(result) ? result.filter(isRawSystemTx) : []);
        }
      }
      return out;
    },
  };
}

/** 整批错误信封 ⇒ 限流错误或带原文的普通错误。 */
function batchError(payload: unknown): Error {
  const error = isRecord(payload) && isRecord(payload["error"]) ? payload["error"] : null;
  if (error?.["code"] === RATE_LIMITED_CODE) {
    return new HyperEvmRpcRateLimitedError(
      `HyperEVM RPC rate limited: ${String(error["message"])}`,
    );
  }
  if (error === null) return new Error("HyperEVM RPC: unexpected non-batch response");
  const data = error["data"] === undefined ? "" : ` (${JSON.stringify(error["data"])})`;
  return new Error(
    `HyperEVM RPC batch rejected: ${String(error["code"])} ${String(error["message"])}${data}`,
  );
}

function isRawSystemTx(value: unknown): value is HyperEvmRawSystemTx {
  return (
    isRecord(value) &&
    typeof value["hash"] === "string" &&
    typeof value["from"] === "string" &&
    (typeof value["to"] === "string" || value["to"] === null) &&
    typeof value["input"] === "string"
  );
}
