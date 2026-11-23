import ky from "ky";

import { hyperUnitTreasuryAddresses, type Address } from "@sigla/shared-kernel";

type HyperliquidNetwork = "mainnet" | "testnet";

type JsonGetter = (url: string) => Promise<unknown>;

export interface HyperUnitProtocolReferences {
  readonly addresses: readonly Address[];
  readonly nonces: readonly string[];
}

export interface HyperUnitConfiguration {
  readonly apiUrl: string;
  readonly protocolAddresses: readonly Address[];
}

const RELAY_PROTOCOL_ADDRESSES = [
  "0x865eb9baa5492cef598adf7afb1038654fcb7081",
  "0x66cf0aace1b4e562593bec10ec7868fba9932224",
  "0xf70da97812cb96acdf810712aa562db8dfa3dbef",
] as const satisfies readonly Address[];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isAddress(value: unknown): value is Address {
  return typeof value === "string" && /^0x[a-fA-F0-9]{40}$/.test(value);
}

/** testnet 实测稳定 12–15 s（SIGLA-1294），ky 默认 10 s 超时会整笔打死；显式放宽且不重试风暴。 */
const UNIT_REQUEST_TIMEOUT_MS = 30_000;

async function getJson(url: string): Promise<unknown> {
  return ky.get(url, { timeout: UNIT_REQUEST_TIMEOUT_MS, retry: 0 }).json<unknown>();
}

export function getHyperUnitConfiguration(network: HyperliquidNetwork): HyperUnitConfiguration {
  return {
    apiUrl:
      network === "mainnet" ? "https://api.hyperunit.xyz" : "https://api.hyperunit-testnet.xyz",
    protocolAddresses: [...RELAY_PROTOCOL_ADDRESSES, ...hyperUnitTreasuryAddresses(network)],
  };
}

/**
 * Unit `/operations/:address` 提供当前用户实际用过的 protocol address 与 HyperCore send nonce。
 * 两者都要排除，避免跨链提现在 recent recipients 中伪装成另一个用户。
 * https://docs.hyperunit.xyz/developers/api/operations
 */
export async function readHyperUnitProtocolReferences(
  apiUrl: string,
  user: Address,
  request: JsonGetter = getJson,
): Promise<HyperUnitProtocolReferences> {
  const response = await request(`${apiUrl.replace(/\/$/, "")}/operations/${user}`);
  if (!isRecord(response) || !Array.isArray(response["operations"])) {
    throw new Error("Invalid HyperUnit operations response");
  }

  const addresses = new Set<Address>();
  const nonces = new Set<string>();
  for (const operation of response["operations"] as unknown[]) {
    if (!isRecord(operation) || operation["destinationChain"] === "hyperliquid") continue;

    const protocolAddress = operation["protocolAddress"];
    if (isAddress(protocolAddress)) addresses.add(protocolAddress);

    const sourceTxHash = operation["sourceTxHash"];
    if (typeof sourceTxHash !== "string") continue;
    const nonce = sourceTxHash.split(":")[1];
    if (nonce !== undefined && nonce.length > 0) nonces.add(nonce);
  }

  return { addresses: [...addresses], nonces: [...nonces] };
}
