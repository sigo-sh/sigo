/**
 * EarnActionLedgerRepository — Earn Action 读 ACL（ADR-0165 §4）。
 *
 * 账本 `userNonFundingLedgerUpdates` 只解码 `delta.type === "borrowLend"`（合同取自 `@nktkas/hyperliquid`
 * 0.33.1，官方文档的 delta 联合类型未列此变体）；其余变体、缺字段或非法值的条目一律跳过，不抛错。
 *
 * - WS：经 shared-kernel `HyperliquidTransport` 订阅，与 funds 账本订阅同 key ⇒ 同一条底层订阅
 *   （按 key refcount，不新开连接）。transport 不向后到的订阅者重放首帧快照，故首屏走 REST。
 * - REST：`info {type:"userNonFundingLedgerUpdates", user, startTime}` 自 0 起翻页取全量；带时间范围
 *   的 info 每页至多 500 条，以末行 `time` 作下一页 `startTime`（含边界，按整行去重）。
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint 「Pagination」
 */
import {
  bindChannels,
  type Address,
  type ChannelSpec,
  type ChannelSubscribe,
  type HyperliquidRealtime,
  type Unsubscribe,
} from "@sigla/shared-kernel";

import { EarnAction, type EarnActionOperation } from "../domain/EarnAction";

export interface EarnActionLedgerInfoClient {
  userNonFundingLedgerUpdates(params: {
    readonly user: Address;
    readonly startTime?: number;
  }): Promise<unknown>;
}

type WireRecord = Readonly<Record<string, unknown>>;

/** HL info 带时间范围的响应每页上限（见文件头 Pagination）。 */
const HL_INFO_PAGE_LIMIT = 500;
/** 同官方 CSV 导出的续页上限（bundle `S8`：最多 200 页）；超出即读不全，报错而不是截断。 */
const MAX_LEDGER_PAGES = 200;

const OPERATIONS: ReadonlySet<string> = new Set<EarnActionOperation>([
  "supply",
  "withdraw",
  "borrow",
  "repay",
]);

function isRecord(value: unknown): value is WireRecord {
  return typeof value === "object" && value !== null;
}

function isOperation(value: unknown): value is EarnActionOperation {
  return typeof value === "string" && OPERATIONS.has(value);
}

function decodeEarnAction(row: unknown): EarnAction | null {
  if (!isRecord(row) || !isRecord(row["delta"])) return null;
  const { time, hash } = row;
  const delta = row["delta"];
  if (delta["type"] !== "borrowLend") return null;
  const { token, operation, amount, interestAmount } = delta;
  if (
    typeof time !== "number" ||
    typeof hash !== "string" ||
    typeof token !== "string" ||
    !isOperation(operation) ||
    typeof amount !== "string" ||
    typeof interestAmount !== "string"
  ) {
    return null;
  }
  try {
    return new EarnAction({ time, hash, token, operation, amount, interestAmount });
  } catch {
    return null;
  }
}

/** 账本条目数组 → Earn Action；非数组返回空集。 */
export function decodeEarnActions(raw: unknown): EarnAction[] {
  if (!Array.isArray(raw)) return [];
  const actions: EarnAction[] = [];
  for (const row of raw as readonly unknown[]) {
    const action = decodeEarnAction(row);
    if (action !== null) actions.push(action);
  }
  return actions;
}

export const earnActionLedgerChannel: ChannelSpec<Address, EarnAction[]> = {
  // 与 funds 账本 channel 同 key：共用同一条底层订阅。
  key: (user) => `userNonFundingLedgerUpdates:${user.toLowerCase()}`,
  open: (client, user, emit, options) =>
    client.userNonFundingLedgerUpdates({ user }, (data) => emit(data), options),
  decode: (raw, user) => {
    if (!isRecord(raw) || !Array.isArray(raw["nonFundingLedgerUpdates"])) return undefined;
    if (typeof raw["user"] === "string" && raw["user"].toLowerCase() !== user.toLowerCase()) {
      return undefined;
    }
    return decodeEarnActions(raw["nonFundingLedgerUpdates"]);
  },
};

export class EarnActionLedgerRepository {
  private readonly channel: ChannelSubscribe;
  private readonly info: EarnActionLedgerInfoClient;

  constructor(realtime: HyperliquidRealtime, info: EarnActionLedgerInfoClient) {
    this.channel = bindChannels(realtime.transport, realtime.subscriptionClient);
    this.info = info;
  }

  /** WS 账本帧（首帧快照 + 增量）中的 Earn Action；无 `borrowLend` 条目的帧不回调。 */
  subscribe(
    user: Address,
    onActions: (actions: EarnAction[]) => void,
    onError?: (error: unknown) => void,
  ): Unsubscribe {
    return this.channel(
      earnActionLedgerChannel,
      user,
      (actions) => {
        if (actions.length > 0) onActions(actions);
      },
      onError,
    );
  }

  /** 全量 Earn Action（翻到末页）；读不全时抛错，不返回截断结果。 */
  async read(user: Address): Promise<EarnAction[]> {
    const rows: unknown[] = [];
    const seen = new Set<string>();
    let pageStart = 0;
    for (let page = 0; page < MAX_LEDGER_PAGES; page += 1) {
      const raw = await this.info.userNonFundingLedgerUpdates({ user, startTime: pageStart });
      if (!Array.isArray(raw)) {
        throw new Error("EarnActionLedgerRepository.read: unexpected ledger response");
      }
      // `startTime` 含边界：上一页末尾同一时刻的行会再回来一次，按整行去重。
      for (const row of raw as readonly unknown[]) {
        const key = JSON.stringify(row);
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(row);
      }
      if (raw.length < HL_INFO_PAGE_LIMIT) return decodeEarnActions(rows);
      const last: unknown = raw[raw.length - 1];
      const lastTime = isRecord(last) ? last["time"] : undefined;
      if (typeof lastTime !== "number" || lastTime <= pageStart) break;
      pageStart = lastTime;
    }
    throw new Error("EarnActionLedgerRepository.read: ledger range exceeds pagination limit");
  }
}
