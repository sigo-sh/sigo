/**
 * FundsLedgerRepository — funds 通用的 HL 账本读 ACL（ADR-0155 决策 2、ADR-0156）。
 *
 * 充值到账检测与提现核实共用这一条订阅，不各留一份实现；各流程的匹配器在 domain 层自取所需条目。
 *
 * - WS：`userNonFundingLedgerUpdates` 经 shared-kernel `HyperliquidTransport` 订阅（单一连接，按
 *   key refcount），不自开连接。首帧是 `isSnapshot` 历史快照，之后是增量；匹配器自带时间下限 /
 *   hash 精确匹配，快照与增量对它等价，故不透传 isSnapshot。
 * - HTTP：`info {type:"userNonFundingLedgerUpdates", user, startTime}` 补查（刷新后恢复 / 提现核实用）。
 *   实测与 WS 推送逐字节同构（FINDINGS §5），共用同一个 decoder。带时间范围的 info 每次最多回 500 条，
 *   须以最后一条的时间作下一页 `startTime` 翻页（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint
 *   「Pagination」）：`read` 翻到末页才返回，resolve 即完整读取——提现核实据此判「确认没发出」。
 *
 * 解码只保留匹配器需要的 delta（`deposit` / `send`（入站充值与出站提现同形，方向由匹配器按 user / destination 分）/
 * `spotTransfer`（HyperEVM 入金，docs/spikes/hl-hyperevm-deposit-ledger-shape/FINDINGS.md）/
 * `withdraw`，形态见 docs/spikes/hl-withdraw-shape/FINDINGS.md）；wire 上还有文档联合类型之外的 `borrowLend` /
 * `cStakingTransfer` 等，未知或缺字段的条目一律跳过，不抛错（FINDINGS §5）。金额在 wire 上是字符串。
 * 文档：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 */
import {
  bindChannels,
  type Address,
  type ChannelSpec,
  type ChannelSubscribe,
  type HyperliquidRealtime,
  type Unsubscribe,
} from "@sigla/shared-kernel";

import type { FundsLedgerDelta, FundsLedgerEntry } from "../../domain/ledger/FundsLedgerEntry";

export interface FundsLedgerInfoClient {
  userNonFundingLedgerUpdates(params: {
    readonly user: Address;
    readonly startTime?: number;
  }): Promise<unknown>;
}

type WireRecord = Readonly<Record<string, unknown>>;

/** HL info 带时间范围的响应每页上限（见文件头 Pagination）。 */
export const HL_INFO_PAGE_LIMIT = 500;
/** 补查翻页上限：超出即视为读不全而失败，不拿截断的结果冒充完整读取。 */
const MAX_LEDGER_PAGES = 10;

function isRecord(value: unknown): value is WireRecord {
  return typeof value === "object" && value !== null;
}

/** 金额字段：wire 是字符串；文档写 number，按字符串收，数字形态转十进制字符串兜底。 */
function wireAmount(value: unknown): string | null {
  if (typeof value === "string" && value !== "") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value.toString();
  return null;
}

/**
 * nonce 字段：wire 是 JSON number（签名 nonce ms，Legacy 为 × 1000，均 < 2^53 可精确表示，FINDINGS §4 A），
 * 转十进制字符串作关联键；字符串形态原样收。
 */
function wireNonce(value: unknown): string | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return value.toString();
  }
  if (typeof value === "string" && /^\d+$/.test(value)) return value;
  return null;
}

function decodeDelta(raw: unknown): FundsLedgerDelta | null {
  if (!isRecord(raw)) return null;
  if (raw["type"] === "deposit") {
    const usdc = wireAmount(raw["usdc"]);
    return usdc === null ? null : { type: "deposit", usdc };
  }
  if (raw["type"] === "send") {
    const { user, destination, token } = raw;
    const amount = wireAmount(raw["amount"]);
    if (
      typeof user !== "string" ||
      typeof destination !== "string" ||
      typeof token !== "string" ||
      amount === null
    ) {
      return null;
    }
    return {
      type: "send",
      user,
      destination,
      token,
      amount,
      nonce: wireNonce(raw["nonce"]),
      nativeTokenFee: wireAmount(raw["nativeTokenFee"]),
    };
  }
  if (raw["type"] === "spotTransfer") {
    const { user, destination, token } = raw;
    const amount = wireAmount(raw["amount"]);
    if (
      typeof user !== "string" ||
      typeof destination !== "string" ||
      typeof token !== "string" ||
      amount === null
    ) {
      return null;
    }
    return { type: "spotTransfer", user, destination, token, amount };
  }
  if (raw["type"] === "withdraw") {
    const usdc = wireAmount(raw["usdc"]);
    const fee = wireAmount(raw["fee"]);
    const nonce = wireNonce(raw["nonce"]);
    if (usdc === null || fee === null || nonce === null) return null;
    return { type: "withdraw", usdc, fee, nonce };
  }
  return null;
}

/** 账本条目数组 → 匹配器输入；非数组返回空集。 */
export function decodeFundsLedgerEntries(raw: unknown): FundsLedgerEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: FundsLedgerEntry[] = [];
  for (const row of raw as readonly unknown[]) {
    if (!isRecord(row)) continue;
    const { time, hash } = row;
    if (typeof time !== "number" || typeof hash !== "string") continue;
    const delta = decodeDelta(row["delta"]);
    if (delta !== null) entries.push({ time, hash, delta });
  }
  return entries;
}

export const fundsLedgerChannel: ChannelSpec<Address, FundsLedgerEntry[]> = {
  key: (user) => `userNonFundingLedgerUpdates:${user.toLowerCase()}`,
  open: (client, user, emit, options) =>
    client.userNonFundingLedgerUpdates({ user }, (data) => emit(data), options),
  decode: (raw, user) => {
    if (!isRecord(raw) || !Array.isArray(raw["nonFundingLedgerUpdates"])) return undefined;
    if (typeof raw["user"] === "string" && raw["user"].toLowerCase() !== user.toLowerCase()) {
      return undefined;
    }
    return decodeFundsLedgerEntries(raw["nonFundingLedgerUpdates"]);
  },
};

export class FundsLedgerRepository {
  private readonly channel: ChannelSubscribe;
  private readonly info: FundsLedgerInfoClient;

  constructor(realtime: HyperliquidRealtime, info: FundsLedgerInfoClient) {
    this.channel = bindChannels(realtime.transport, realtime.subscriptionClient);
    this.info = info;
  }

  subscribe(
    user: Address,
    onEntries: (entries: FundsLedgerEntry[]) => void,
    onError?: (error: unknown) => void,
  ): Unsubscribe {
    return this.channel(fundsLedgerChannel, user, onEntries, onError);
  }

  /** 完整读取 `startTime` 起的账本（翻到末页）；读不全时抛错，不返回截断结果。 */
  async read(user: Address, startTime: number): Promise<FundsLedgerEntry[]> {
    const rows: unknown[] = [];
    const seen = new Set<string>();
    let pageStart = Math.max(0, startTime);
    for (let page = 0; page < MAX_LEDGER_PAGES; page += 1) {
      const raw = await this.info.userNonFundingLedgerUpdates({ user, startTime: pageStart });
      if (!Array.isArray(raw)) return decodeFundsLedgerEntries(rows);
      // `startTime` 含边界：翻页时上一页末尾同一时刻的行会再回来一次，按整行去重。
      for (const row of raw as readonly unknown[]) {
        const key = JSON.stringify(row);
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(row);
      }
      if (raw.length < HL_INFO_PAGE_LIMIT) return decodeFundsLedgerEntries(rows);
      const last: unknown = raw[raw.length - 1];
      const lastTime = isRecord(last) ? last["time"] : undefined;
      if (typeof lastTime !== "number" || lastTime <= pageStart) break;
      pageStart = lastTime;
    }
    throw new Error("FundsLedgerRepository.read: ledger range exceeds pagination limit");
  }
}
