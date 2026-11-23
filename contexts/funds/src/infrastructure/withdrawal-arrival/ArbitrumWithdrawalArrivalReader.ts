/**
 * ArbitrumWithdrawalArrivalReader — 提现到账检测的目标链读源（funds CONTEXT.md「提现到账检测」；ADR-0156 决策 3）。
 *
 * 读 Arbitrum 上本笔提现的实际 USDC 入账，解码成带关联键的 `WithdrawalArrivalRecord`，匹配归 domain。
 * 目的地址可以不是 master（ADR-0160）：CCTP 按目的地址读 mint，Legacy 按 master 读 bridge 事件。
 * 两条路线的链上形态（docs/spikes/hl-withdraw-shape/FINDINGS.md §1.3、§2.3、§4 B / C）：
 * - CCTP：Circle USDC `Transfer(from = 0x0, to = 目的地址)` mint；同一 tx 里 MessageTransmitterV2 发
 *   `MessageReceived`，其 `messageBody`（BurnMessageV2）的 hookData 是 Circle forward 格式：地址字段 = **HyperCore
 *   发送方（master）**，末 8 字节 = 签名 nonce。收款人以 mint 的 `to` 为准——hookData 的地址不是目的地址
 *   （目的地 ≠ master 时两者不同，SIGLA-960 实测），只用来校验这笔 mint 确是本 master 发起的。
 *   tx 的调用方是会换的中继者，不按它过滤；同 tx 另有一条给手续费接收者的 mint，按 `to = 目的地址` 过滤。
 * - Legacy：bridge 合约发 `FinalizedWithdrawal(user indexed, destination, usd, nonce, message)`，`user` = master
 *   （indexed，按它过滤），`destination` = 目的地址（收款人，交 domain 比对）；
 *   `nonce` = 签名 nonce × 1000，`usd` = 实到额（6 位小数）。
 *
 * RPC 由壳经 funds runtime 注入的链配置决定（`getRpcUrl`），本文件不绑定具体供应方。
 * 扫描下限按 `sinceMs` 找第一个不早于它的区块（二分），区间分段读日志；同一查询的后续轮询只扫上一轮之后的新块
 * （按查询记游标并累积已解码的入账），轮询成本不随等待时长增长。
 */
import BigNumber from "bignumber.js";
import {
  createPublicClient,
  decodeEventLog,
  hexToBigInt,
  http,
  numberToHex,
  pad,
  parseAbi,
  size,
  slice,
  stringToHex,
  toEventSelector,
  type Hex,
} from "viem";

import type { Address } from "@sigla/shared-kernel";

import type { WithdrawalFlowRouteId } from "../../domain/withdrawal-flow/WithdrawalFlow";
import type { WithdrawalArrivalRecord } from "../../domain/withdrawal-flow/withdrawalMatch";

/** 壳注入的 Arbitrum 链配置（结构上即 shared-kernel `NetworkConfig`）。 */
export interface WithdrawalArrivalChainConfig {
  getRpcUrl(): string;
  getCircleUsdcAddress(): Address;
  getLegacyBridgeAddress(): Address;
  getCctpMessageTransmitterAddress(): Address;
}

/** 原始日志（`eth_getLogs` / receipt 的共同子集）。 */
export interface ArbitrumRawLog {
  readonly address: string;
  readonly topics: readonly Hex[];
  readonly data: Hex;
  readonly transactionHash: Hex;
  readonly logIndex: number;
  readonly blockNumber: bigint;
}

/** 读链的最小端口（生产实现走 viem 公共 RPC；单测注入假实现）。 */
export interface ArbitrumLogClient {
  headBlock(): Promise<bigint>;
  /** 区块时间（ms；链上是秒级）。 */
  blockTimestampMs(block: bigint): Promise<number>;
  logs(filter: {
    readonly address: Address;
    readonly topics: readonly (Hex | null)[];
    readonly fromBlock: bigint;
    readonly toBlock: bigint;
  }): Promise<ArbitrumRawLog[]>;
  receiptLogs(txHash: Hex): Promise<ArbitrumRawLog[]>;
}

export interface WithdrawalArrivalQuery {
  /** 发起提现的 master（Legacy `FinalizedWithdrawal.user`；HyperEVM 路线的收款人也是它）。 */
  readonly master: Address;
  /** 本笔提现的目的地址（CCTP mint 的 `to`；ADR-0160）。 */
  readonly destination: Address;
  readonly routeId: WithdrawalFlowRouteId;
  /** 只读不早于它的区块（ms；调用方已减去时钟容差）。 */
  readonly sinceMs: number;
  /**
   * 客户端提交时刻（ms，未减容差）。到账几乎都紧随其后：逐块扫描的读源（HyperEVM）先从这里向前扫，
   * 再回补 `[sinceMs, submittedAt)` 的容差窗口；按区间读日志的读源（Arbitrum）不用。
   */
  readonly submittedAt: number;
}

const EVENTS = parseAbi([
  "event Transfer(address indexed from, address indexed to, uint256 value)",
  "event MessageReceived(address indexed caller, uint32 sourceDomain, bytes32 indexed nonce, bytes32 sender, uint32 indexed finalityThresholdExecuted, bytes messageBody)",
  "event FinalizedWithdrawal(address indexed user, address destination, uint64 usd, uint64 nonce, bytes32 message)",
]);
const [TRANSFER_EVENT, MESSAGE_RECEIVED_EVENT, FINALIZED_WITHDRAWAL_EVENT] = EVENTS;
const TRANSFER_TOPIC = toEventSelector(TRANSFER_EVENT);
const MESSAGE_RECEIVED_TOPIC = toEventSelector(MESSAGE_RECEIVED_EVENT);
const FINALIZED_WITHDRAWAL_TOPIC = toEventSelector(FINALIZED_WITHDRAWAL_EVENT);

const ZERO_ADDRESS_TOPIC = pad("0x0000000000000000000000000000000000000000");
/** HyperEVM 的 CCTP domain（FINDINGS §1.3：`sourceDomain = 19`）。 */
const HYPEREVM_CCTP_DOMAIN = 19;
/** BurnMessageV2 定长头：version(4) + burnToken / mintRecipient / amount / messageSender / maxFee / feeExecuted / expirationBlock（各 32）。 */
const BURN_MESSAGE_HOOK_OFFSET = 228;
/** Circle forward hookData：bytes24 "cctp-forward" + uint32 version + uint32 length + address recipient + uint64 nonce。 */
const FORWARD_HOOK_PREFIX = stringToHex("cctp-forward", { size: 24 });
const FORWARD_HOOK_LENGTH = 60;
const USDC_DECIMALS = 6;
/** 单次 `eth_getLogs` 的最大区块跨度（Arbitrum 约 4 块/秒，≈ 40 分钟）。 */
const LOG_RANGE = 10_000n;
/** 二分找起点前，先按这个步长往回倍增找一个早于目标时刻的区块。 */
const INITIAL_BACKOFF = 1_024n;

function usdcAmount(units: bigint): string {
  return new BigNumber(units.toString()).shiftedBy(-USDC_DECIMALS).toFixed();
}

function claimKey(log: ArbitrumRawLog): string {
  return `${log.transactionHash.toLowerCase()}:${log.logIndex}`;
}

/** Circle forward hookData 的关联键：HyperCore 发送方（master）+ 签名 nonce。 */
export interface CctpForwardHook {
  readonly hyperCoreSender: string;
  readonly nonce: string;
}

/** 从 MessageTransmitterV2 的 `MessageReceived.messageBody` 解出 Circle forward hookData 的发送方与 nonce。 */
function decodeForwardHook(messageBody: Hex): CctpForwardHook | null {
  if (size(messageBody) !== BURN_MESSAGE_HOOK_OFFSET + FORWARD_HOOK_LENGTH) return null;
  const hook = slice(messageBody, BURN_MESSAGE_HOOK_OFFSET);
  if (slice(hook, 0, 24).toLowerCase() !== FORWARD_HOOK_PREFIX.toLowerCase()) return null;
  return {
    hyperCoreSender: slice(hook, 32, 52).toLowerCase(),
    nonce: hexToBigInt(slice(hook, 52, 60)).toString(),
  };
}

/** 一笔 CCTP mint 所在 tx 的 receipt 里找 forward 关联键；不是 HyperEVM 发来的 forward 消息返回 `null`。 */
export function decodeCctpForward(
  receiptLogs: readonly ArbitrumRawLog[],
  messageTransmitter: Address,
): CctpForwardHook | null {
  for (const log of receiptLogs) {
    if (log.address.toLowerCase() !== messageTransmitter.toLowerCase()) continue;
    if (log.topics[0]?.toLowerCase() !== MESSAGE_RECEIVED_TOPIC) continue;
    try {
      const { args } = decodeEventLog({
        abi: [MESSAGE_RECEIVED_EVENT],
        topics: log.topics as [Hex, ...Hex[]],
        data: log.data,
      });
      if (args.sourceDomain !== HYPEREVM_CCTP_DOMAIN) continue;
      const hook = decodeForwardHook(args.messageBody);
      if (hook !== null) return hook;
    } catch {
      // 形态不符的同名事件：跳过，不抛。
    }
  }
  return null;
}

/** Circle USDC mint 日志 → 入账额（raw units；`to` 已由调用方按 topic 过滤为目的地址）。 */
function decodeTransferValue(log: ArbitrumRawLog): bigint | null {
  try {
    const { args } = decodeEventLog({
      abi: [TRANSFER_EVENT],
      topics: log.topics as [Hex, ...Hex[]],
      data: log.data,
    });
    return args.value;
  } catch {
    return null;
  }
}

/** bridge `FinalizedWithdrawal` 日志 → 收款人 / 实到额 / nonce。 */
export function decodeFinalizedWithdrawal(
  log: ArbitrumRawLog,
): { readonly recipient: string; readonly amount: string; readonly nonce: string } | null {
  if (log.topics[0]?.toLowerCase() !== FINALIZED_WITHDRAWAL_TOPIC) return null;
  try {
    const { args } = decodeEventLog({
      abi: [FINALIZED_WITHDRAWAL_EVENT],
      topics: log.topics as [Hex, ...Hex[]],
      data: log.data,
    });
    return {
      recipient: args.destination.toLowerCase(),
      amount: usdcAmount(args.usd),
      nonce: args.nonce.toString(),
    };
  } catch {
    return null;
  }
}

export class ArbitrumWithdrawalArrivalReader {
  private readonly config: WithdrawalArrivalChainConfig;
  private readonly createClient: (rpcUrl: string) => ArbitrumLogClient;
  private readonly clients = new Map<string, ArbitrumLogClient>();
  /** `<rpcUrl>:<master>:<destination>:<route>:<sinceMs>` → 下一轮从哪块扫起 + 已读到的入账。 */
  private readonly scans = new Map<
    string,
    { nextFrom: bigint; readonly records: WithdrawalArrivalRecord[] }
  >();

  constructor(
    config: WithdrawalArrivalChainConfig,
    createClient: (rpcUrl: string) => ArbitrumLogClient = createViemArbitrumLogClient,
  ) {
    this.config = config;
    this.createClient = createClient;
  }

  async read(query: WithdrawalArrivalQuery): Promise<WithdrawalArrivalRecord[]> {
    const rpcUrl = this.config.getRpcUrl();
    const client = this.client(rpcUrl);
    const head = await client.headBlock();
    const key = [
      rpcUrl,
      query.master.toLowerCase(),
      query.destination.toLowerCase(),
      query.routeId,
      query.sinceMs,
    ].join(":");
    let scan = this.scans.get(key);
    if (scan === undefined) {
      const fromBlock = await findFirstBlockAtOrAfter(client, query.sinceMs, head);
      // head 都早于 sinceMs（还没出块）：不记游标，下一轮 head 前进后重新找。
      if (fromBlock > head) return [];
      scan = { nextFrom: fromBlock, records: [] };
      this.scans.set(key, scan);
    }
    if (scan.nextFrom <= head) {
      const fresh =
        query.routeId === "cctp"
          ? await this.readCctp(client, query, scan.nextFrom, head)
          : await this.readLegacy(client, query.master, scan.nextFrom, head);
      // 整段读成功才推进游标；中途失败下一轮原样重扫。
      scan.records.push(...fresh);
      scan.nextFrom = head + 1n;
    }
    return [...scan.records];
  }

  private client(rpcUrl: string): ArbitrumLogClient {
    const existing = this.clients.get(rpcUrl);
    if (existing !== undefined) return existing;
    const created = this.createClient(rpcUrl);
    this.clients.set(rpcUrl, created);
    return created;
  }

  private async readCctp(
    client: ArbitrumLogClient,
    { master, destination }: Pick<WithdrawalArrivalQuery, "master" | "destination">,
    fromBlock: bigint,
    toBlock: bigint,
  ): Promise<WithdrawalArrivalRecord[]> {
    const mints = await logsInRange(client, {
      address: this.config.getCircleUsdcAddress(),
      topics: [TRANSFER_TOPIC, ZERO_ADDRESS_TOPIC, pad(destination.toLowerCase() as Hex)],
      fromBlock,
      toBlock,
    });
    const records: WithdrawalArrivalRecord[] = [];
    for (const mint of mints) {
      const value = decodeTransferValue(mint);
      if (value === null) continue;
      const forward = decodeCctpForward(
        await client.receiptLogs(mint.transactionHash),
        this.config.getCctpMessageTransmitterAddress(),
      );
      // 别的 HyperCore 账户提给同一目的地址的 mint 不是本笔。
      if (forward === null || forward.hyperCoreSender !== master.toLowerCase()) continue;
      records.push({
        routeId: "cctp",
        txHash: mint.transactionHash,
        claimKey: claimKey(mint),
        recipient: destination.toLowerCase(),
        amount: usdcAmount(value),
        nonce: forward.nonce,
        time: await client.blockTimestampMs(mint.blockNumber),
      });
    }
    return records;
  }

  private async readLegacy(
    client: ArbitrumLogClient,
    master: Address,
    fromBlock: bigint,
    toBlock: bigint,
  ): Promise<WithdrawalArrivalRecord[]> {
    const finalized = await logsInRange(client, {
      address: this.config.getLegacyBridgeAddress(),
      topics: [FINALIZED_WITHDRAWAL_TOPIC, pad(master.toLowerCase() as Hex)],
      fromBlock,
      toBlock,
    });
    const records: WithdrawalArrivalRecord[] = [];
    for (const log of finalized) {
      const decoded = decodeFinalizedWithdrawal(log);
      if (decoded === null) continue;
      records.push({
        routeId: "legacy-bridge",
        txHash: log.transactionHash,
        claimKey: claimKey(log),
        ...decoded,
        time: await client.blockTimestampMs(log.blockNumber),
      });
    }
    return records;
  }
}

async function logsInRange(
  client: ArbitrumLogClient,
  filter: Parameters<ArbitrumLogClient["logs"]>[0],
): Promise<ArbitrumRawLog[]> {
  const logs: ArbitrumRawLog[] = [];
  for (let from = filter.fromBlock; from <= filter.toBlock; from += LOG_RANGE) {
    const end = from + LOG_RANGE - 1n;
    const to = end < filter.toBlock ? end : filter.toBlock;
    logs.push(...(await client.logs({ ...filter, fromBlock: from, toBlock: to })));
  }
  return logs;
}

/**
 * 第一个时间戳不早于 `sinceMs` 的区块（区块时间是秒级，目标先截到整秒）。head 都早于它时返回 `head + 1`
 * （还没有可扫的区块）。先从 head 往回倍增找到一个更早的区块，再在区间内二分。
 */
export async function findFirstBlockAtOrAfter(
  client: Pick<ArbitrumLogClient, "blockTimestampMs">,
  sinceMs: number,
  head: bigint,
): Promise<bigint> {
  const target = sinceMs - (sinceMs % 1000);
  if ((await client.blockTimestampMs(head)) < target) return head + 1n;
  let hi = head;
  let step = INITIAL_BACKOFF;
  let lo = head - step;
  while (lo > 0n && (await client.blockTimestampMs(lo)) >= target) {
    hi = lo;
    step *= 2n;
    lo = head - step;
  }
  if (lo <= 0n) {
    if ((await client.blockTimestampMs(0n)) >= target) return 0n;
    lo = 0n;
  }
  // 不变量：ts(lo) < target ≤ ts(hi)。
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    if ((await client.blockTimestampMs(mid)) >= target) hi = mid;
    else lo = mid;
  }
  return hi;
}

type WireLog = {
  address: string;
  topics: readonly Hex[];
  data: Hex;
  transactionHash: Hex | null;
  logIndex: Hex | number | null;
  blockNumber: Hex | bigint | null;
};

function toRawLog(log: WireLog): ArbitrumRawLog[] {
  if (log.transactionHash === null || log.logIndex === null || log.blockNumber === null) return [];
  return [
    {
      address: log.address,
      topics: log.topics,
      data: log.data,
      transactionHash: log.transactionHash,
      logIndex: typeof log.logIndex === "number" ? log.logIndex : parseInt(log.logIndex, 16),
      blockNumber:
        typeof log.blockNumber === "bigint" ? log.blockNumber : hexToBigInt(log.blockNumber),
    },
  ];
}

/** 生产实现：viem 公共 RPC，原始 `eth_getLogs`（按 topic 过滤，解码归上面的纯函数）。 */
export function createViemArbitrumLogClient(rpcUrl: string): ArbitrumLogClient {
  const client = createPublicClient({ transport: http(rpcUrl) });
  const timestamps = new Map<bigint, number>();
  return {
    headBlock: () => client.getBlockNumber({ cacheTime: 0 }),
    async blockTimestampMs(block) {
      const cached = timestamps.get(block);
      if (cached !== undefined) return cached;
      const { timestamp } = await client.getBlock({ blockNumber: block });
      const ms = Number(timestamp * 1000n);
      timestamps.set(block, ms);
      return ms;
    },
    async logs({ address, topics, fromBlock, toBlock }) {
      const rows = await client.request({
        method: "eth_getLogs",
        params: [
          {
            address,
            topics: [...topics],
            fromBlock: numberToHex(fromBlock),
            toBlock: numberToHex(toBlock),
          },
        ],
      });
      return rows.flatMap(toRawLog);
    },
    async receiptLogs(txHash) {
      const receipt = await client.getTransactionReceipt({ hash: txHash });
      return receipt.logs.flatMap(toRawLog);
    },
  };
}
