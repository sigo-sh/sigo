import type { Address } from "@sigla/shared-kernel";

const HYPE_SYSTEM_ADDRESS = "0x2222222222222222222222222222222222222222";
const TOKEN_SYSTEM_ADDRESS_PREFIX = "0x200000000000000000000000";
const RECENT_DESTINATION_LIMIT = 5;

interface CoreTokenSendLedgerDelta {
  readonly type: string;
  readonly [key: string]: unknown;
}

interface CoreTokenSendLedgerSendDelta extends CoreTokenSendLedgerDelta {
  readonly type: "send";
  readonly user: Address;
  readonly destination: Address;
  readonly token: string;
  readonly amount: string;
  readonly nonce: number;
}

export interface CoreTokenSendLedgerUpdate {
  readonly time: number;
  readonly hash: string;
  readonly delta: CoreTokenSendLedgerSendDelta | CoreTokenSendLedgerDelta;
}

export interface RecentCoreTokenSendDestination {
  readonly address: Address;
  readonly amount: string;
  readonly token: string;
  readonly time: number;
}

export interface RecentCoreTokenSendDestinationOptions {
  readonly sender: Address;
  readonly excludedAddresses?: readonly Address[];
  readonly excludedNonces?: readonly string[];
}

function isAddress(value: unknown): value is Address {
  return typeof value === "string" && /^0x[a-fA-F0-9]{40}$/.test(value);
}

function isSendDelta(delta: CoreTokenSendLedgerDelta): delta is CoreTokenSendLedgerSendDelta {
  return (
    delta.type === "send" &&
    isAddress(delta["user"]) &&
    isAddress(delta["destination"]) &&
    typeof delta["token"] === "string" &&
    typeof delta["amount"] === "string" &&
    typeof delta["nonce"] === "number"
  );
}

function addressEquals(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

function isHyperEvmSystemAddress(address: Address): boolean {
  const normalized = address.toLowerCase();
  return normalized === HYPE_SYSTEM_ADDRESS || normalized.startsWith(TOKEN_SYSTEM_ADDRESS_PREFIX);
}

/**
 * Core Token Send 的账户转账读模型。
 *
 * 输入保留 HL non-funding ledger 的边界形状；公开查询只产出「曾发给另一个用户」的候选，
 * system / protocol / 重复地址等排除规则不会泄漏进组件或 hook。
 */
export class CoreTokenSendHistory {
  private readonly updates: readonly CoreTokenSendLedgerUpdate[];

  constructor(updates: readonly CoreTokenSendLedgerUpdate[]) {
    this.updates = updates;
  }

  recentDestinations({
    sender,
    excludedAddresses = [],
    excludedNonces = [],
  }: RecentCoreTokenSendDestinationOptions): readonly RecentCoreTokenSendDestination[] {
    const excludedAddressSet = new Set(excludedAddresses.map((address) => address.toLowerCase()));
    const excludedNonceSet = new Set(excludedNonces);
    const seen = new Set<string>();
    const destinations: RecentCoreTokenSendDestination[] = [];
    const newestFirst = [...this.updates].sort((left, right) => right.time - left.time);

    for (const update of newestFirst) {
      const { delta } = update;
      if (!isSendDelta(delta) || !addressEquals(delta.user, sender)) continue;

      const normalizedDestination = delta.destination.toLowerCase();
      if (
        addressEquals(delta.destination, delta.user) ||
        isHyperEvmSystemAddress(delta.destination) ||
        excludedAddressSet.has(normalizedDestination) ||
        excludedNonceSet.has(String(delta.nonce)) ||
        seen.has(normalizedDestination)
      ) {
        continue;
      }

      seen.add(normalizedDestination);
      destinations.push({
        address: delta.destination,
        amount: delta.amount,
        token: delta.token,
        time: update.time,
      });
      if (destinations.length === RECENT_DESTINATION_LIMIT) break;
    }

    return destinations;
  }
}
