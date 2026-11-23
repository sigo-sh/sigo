/**
 * CoreEvmTransferArrivalReader — 账户内划转 Spot→EVM 的到账读源（ADR-0238 决策 2）。
 *
 * 逐块 `eth_getSystemTxsByBlockNumber` 找该资产 system address 打给 master 的 system tx
 * （docs/spikes/hl-core-evm-transfer-system-tx/FINDINGS.md 结论 1、2）：
 * - ERC-20 / USDC：`from` = system address、`to` = linked contract（USDC 为 CoreDepositWallet）、calldata =
 *   `transfer(master, units)`——USDC 同地址的 CCTP 提现那条 selector 不同，按 calldata 过滤即排除。
 * - HYPE native：`from` = `0x2222…`、`to` = master、`value` = units、calldata 为空。
 *
 * 匹配到候选后复查 revert 风险（system tx 的执行状态读不到，结论 4），把结论标在记录上（`check`）：
 * 普通 ERC-20 以 system address 为 `from` 对 `latest` 模拟向 master `transfer` 1 个最小单位（结论 5；按原额复查会被本笔
 * 已扣走的储备误伤）；USDC 读 ADR-0159 决策 9 的提交前闸；
 * HYPE 原生转账恒 `clear`。复查读不到时候选留到下一轮，不产出没有结论的记录。
 *
 * 扫描与提现读源同一套约束（ADR-0159 决策 4）：先从 `submittedAt` 前推 5 s 的块向链头前向扫，追上链头后回补
 * `[sinceMs, 前向起点)` 时钟容差窗口；batch ≤ 20、整批错误信封、限流退避都复用提现读源的实现。
 * 预算自限每分钟 20、突发 20：提现读源占 50，合计仍给同 IP 的余额读 / gas 报价留出 100 req/min/IP 的余量
 * （https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/rate-limits-and-user-limits）。
 */
import BigNumber from "bignumber.js";
import { decodeFunctionData, erc20Abi } from "viem";

import { asAddress, type Address } from "@sigla/shared-kernel";

import type { CoreEvmTransferFlowAsset } from "../../domain/core-evm-transfer-flow/CoreEvmTransferFlow";
import type { CoreEvmTransferSystemTxRecord } from "../../domain/core-evm-transfer-flow/coreEvmTransferMatch";
import { HYPE_SYSTEM_ADDRESS } from "../../domain/CoreEvmTransferAsset";
import {
  hyperEvmWithdrawalGateBlock,
  type HyperEvmWithdrawalGateReading,
} from "../../domain/withdraw/hyperEvmWithdrawalGate";
import { readHyperEvmWithdrawalGateFor } from "../withdraw/HyperEvmWithdrawalGateReader";
import {
  createHyperEvmSystemTxClient,
  findBlockAtOrBefore,
  HYPEREVM_ARRIVAL_BACKOFF_BASE_MS,
  HYPEREVM_ARRIVAL_BACKOFF_MAX_MS,
  HYPEREVM_ARRIVAL_FOCUS_LEAD_MS,
  HYPEREVM_RPC_MAX_BATCH,
  isRateLimited,
  meteredClient,
  RequestBudget,
  type HyperEvmRawSystemTx,
  type HyperEvmSystemTxClient,
  type HyperEvmWithdrawalArrivalChainConfig,
} from "../withdrawal-arrival/HyperEvmWithdrawalArrivalReader";
import {
  simulateLinkedTransferOn,
  type LinkedTransferSimulation,
} from "./linkedTransferSimulation";

export const CORE_EVM_TRANSFER_ARRIVAL_BUDGET_PER_MINUTE = 20;
export const CORE_EVM_TRANSFER_ARRIVAL_BUDGET_BURST = HYPEREVM_RPC_MAX_BATCH;
/** 到账后复查模拟的金额（EVM 最小单位）。 */
const RECHECK_UNITS = 1n;

export interface CoreEvmTransferArrivalQuery {
  readonly master: Address;
  readonly asset: CoreEvmTransferFlowAsset;
  /** 时间下限（= submittedAt − 时钟容差）。 */
  readonly sinceMs: number;
  readonly submittedAt: number;
}

/** 解码出的一笔对某收款人的 Spot→EVM 入账（尚未复查）。 */
interface DecodedTransfer {
  readonly txHash: `0x${string}`;
  readonly recipient: string;
  readonly units: bigint;
}

/**
 * 按 Flow 的资产解码一条 system tx；不是该资产的 Spot→EVM 入账返回 `null`（不是错误）。
 */
export function decodeCoreEvmTransferSystemTx(
  tx: HyperEvmRawSystemTx,
  asset: CoreEvmTransferFlowAsset,
): DecodedTransfer | null {
  if (tx.from.toLowerCase() !== asset.systemAddress) return null;
  if (tx.to === null) return null;
  const txHash = tx.hash.toLowerCase() as `0x${string}`;
  if (asset.kind === "native") {
    if (asset.systemAddress !== HYPE_SYSTEM_ADDRESS) return null;
    if (tx.input !== "0x" || tx.value === undefined || !/^0x[0-9a-f]+$/i.test(tx.value)) {
      return null;
    }
    return { txHash, recipient: tx.to.toLowerCase(), units: BigInt(tx.value) };
  }
  if (asset.linkedContract === null || tx.to.toLowerCase() !== asset.linkedContract) return null;
  try {
    const call = decodeFunctionData({ abi: erc20Abi, data: tx.input });
    if (call.functionName !== "transfer") return null;
    const [recipient, units] = call.args;
    return { txHash, recipient: recipient.toLowerCase(), units };
  } catch {
    return null;
  }
}

interface PendingTransfer extends DecodedTransfer {
  readonly time: number;
}

type BackfillState = "pending" | { next: bigint; readonly end: bigint } | "done";

interface ScanCursor {
  focusBlock: bigint | null;
  forwardNext: bigint;
  backfill: BackfillState;
  knownHead: bigint;
  pending: PendingTransfer[];
  readonly records: CoreEvmTransferSystemTxRecord[];
  backoffUntil: number;
  backoffMs: number;
}

export interface CoreEvmTransferArrivalReaderOptions {
  readonly clientFor?: (rpcUrl: string) => HyperEvmSystemTxClient;
  /** 普通 ERC-20 的 revert 模拟；缺省按链配置现建 viem client。 */
  readonly simulate?: (
    asset: CoreEvmTransferFlowAsset,
    recipient: Address,
    units: bigint,
  ) => Promise<LinkedTransferSimulation>;
  /** USDC 的提交前闸复查；缺省按链配置现读。 */
  readonly readUsdcGate?: (recipient: Address) => Promise<HyperEvmWithdrawalGateReading>;
  readonly now?: () => number;
}

export class CoreEvmTransferArrivalReader {
  private readonly chain: HyperEvmWithdrawalArrivalChainConfig;
  private readonly clientFor: (rpcUrl: string) => HyperEvmSystemTxClient;
  private readonly simulate: NonNullable<CoreEvmTransferArrivalReaderOptions["simulate"]>;
  private readonly readUsdcGate: (recipient: Address) => Promise<HyperEvmWithdrawalGateReading>;
  private readonly now: () => number;
  private readonly cursors = new Map<string, ScanCursor>();
  private readonly budgets = new Map<string, RequestBudget>();

  constructor(
    chain: HyperEvmWithdrawalArrivalChainConfig,
    options: CoreEvmTransferArrivalReaderOptions = {},
  ) {
    this.chain = chain;
    this.clientFor = options.clientFor ?? createHyperEvmSystemTxClient;
    this.simulate =
      options.simulate ??
      ((asset, recipient, units) =>
        simulateLinkedTransferOn(this.chain.getHyperEvmRpcUrl(), asset, recipient, units));
    this.readUsdcGate =
      options.readUsdcGate ?? ((recipient) => readHyperEvmWithdrawalGateFor(this.chain, recipient));
    this.now = options.now ?? Date.now;
  }

  async read(query: CoreEvmTransferArrivalQuery): Promise<CoreEvmTransferSystemTxRecord[]> {
    const rpcUrl = this.chain.getHyperEvmRpcUrl();
    const account = query.master.toLowerCase();
    const prefix = `${rpcUrl}:${account}:`;
    const key = `${prefix}${query.asset.tokenIndex}:${query.sinceMs}`;
    // 同一账户同一时刻至多一条划转 Flow：换了查询即丢掉旧游标，不随会话无界增长。
    for (const stale of this.cursors.keys()) {
      if (stale !== key && stale.startsWith(prefix)) this.cursors.delete(stale);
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
      await this.recheck(cursor, query, budget);
      await this.scan(
        meteredClient(this.clientFor(rpcUrl), budget),
        budget,
        cursor,
        account,
        query,
      );
      await this.recheck(cursor, query, budget);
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
      budget = new RequestBudget(
        this.now,
        CORE_EVM_TRANSFER_ARRIVAL_BUDGET_PER_MINUTE,
        CORE_EVM_TRANSFER_ARRIVAL_BUDGET_BURST,
      );
      this.budgets.set(rpcUrl, budget);
    }
    return budget;
  }

  /** 每轮至多扫一批块：前向优先，前向追上链头后回补容差窗口。游标只越过成功读完的块。 */
  private async scan(
    client: HyperEvmSystemTxClient,
    budget: RequestBudget,
    cursor: ScanCursor,
    account: string,
    query: CoreEvmTransferArrivalQuery,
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
        query.asset,
        cursor.forwardNext,
        cursor.knownHead,
      );
      return;
    }
    if (cursor.backfill === "done") return;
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
      query.asset,
      cursor.backfill.next,
      cursor.backfill.end,
    );
    cursor.backfill = next > cursor.backfill.end ? "done" : { ...cursor.backfill, next };
  }

  private async scanRange(
    client: HyperEvmSystemTxClient,
    budget: RequestBudget,
    cursor: ScanCursor,
    account: string,
    asset: CoreEvmTransferFlowAsset,
    from: bigint,
    to: bigint,
  ): Promise<bigint> {
    const room = Math.min(budget.available(), HYPEREVM_RPC_MAX_BATCH);
    if (room <= 0) return from;
    const last = to < from + BigInt(room) - 1n ? to : from + BigInt(room) - 1n;
    const blocks: bigint[] = [];
    for (let block = from; block <= last; block += 1n) blocks.push(block);
    const perBlock = await client.systemTxs(blocks);
    for (const [index, txs] of perBlock.entries()) {
      const transfers = txs
        .map((tx) => decodeCoreEvmTransferSystemTx(tx, asset))
        .filter((transfer) => transfer !== null && transfer.recipient === account);
      const block = blocks[index];
      if (transfers.length === 0 || block === undefined) continue;
      const time = await client.blockTimestampMs(block);
      for (const transfer of transfers)
        if (transfer !== null) cursor.pending.push({ ...transfer, time });
    }
    return last + 1n;
  }

  /** 候选复查 revert 风险，带上结论转成记录；读不到时候选留到下一轮。 */
  private async recheck(
    cursor: ScanCursor,
    query: CoreEvmTransferArrivalQuery,
    budget: RequestBudget,
  ): Promise<void> {
    if (cursor.pending.length === 0) return;
    const { asset } = query;
    const recipient = asAddress(query.master.toLowerCase());
    // 复查与金额无关（只问合约此刻是否拒绝向 master 转账），一批候选查一次。
    const check = await this.checkRevertRisk(asset, recipient, budget);
    cursor.records.push(
      ...cursor.pending.map((transfer): CoreEvmTransferSystemTxRecord => ({
        txHash: transfer.txHash,
        from: asset.systemAddress,
        recipient: transfer.recipient,
        amount: new BigNumber(transfer.units.toString()).shiftedBy(-asset.evmWeiDecimals).toFixed(),
        time: transfer.time,
        check,
      })),
    );
    cursor.pending = [];
  }

  private async checkRevertRisk(
    asset: CoreEvmTransferFlowAsset,
    recipient: Address,
    budget: RequestBudget,
  ): Promise<CoreEvmTransferSystemTxRecord["check"]> {
    if (asset.kind === "native") return "clear";
    if (asset.kind === "coreDepositWallet") {
      budget.spend(3);
      const reading = await this.readUsdcGate(recipient);
      return hyperEvmWithdrawalGateBlock(reading) === null ? "clear" : "reverts";
    }
    budget.spend(1);
    // 只模拟 1 个最小单位：本笔已从 system address 扣走 `units`，按原额复查会在储备偏薄的 token 上
    // 把一笔成功的划转误判成会 revert。储备不足已由提交前的全额模拟挡掉；这里只验「合约此刻是否拒绝
    // 向 master 转账」（暂停 / 黑名单 / 任意合约逻辑）。
    return (await this.simulate(asset, recipient, RECHECK_UNITS)) === "clear" ? "clear" : "reverts";
  }
}
