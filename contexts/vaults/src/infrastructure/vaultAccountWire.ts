/**
 * HL 账户 wire → Vault Account State 快照的解码（vaults 自己的 ACL，不在 kernel 集中解码）。
 *
 * - perp：`clearinghouseState`（info 直接回对象；WS 推 `{ clearinghouseState }`）
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/perpetuals#retrieve-users-perpetuals-account-summary
 * - spot：`spotClearinghouseState`（info 直接回对象；WS `spotState` 推 `{ spotState }`）
 *   https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint/spot#retrieve-a-users-token-balances
 *
 * 缺字段 / 形状不对的条目跳过（不抛错，不拿 0 顶替）；整份不成形返回 null。
 */
import type {
  VaultMarginMode,
  VaultPerpAccountSnapshot,
  VaultPerpLeg,
  VaultSpotBalanceSnapshot,
} from "../domain/VaultAccountState";

type WireRecord = Readonly<Record<string, unknown>>;

export function isRecord(value: unknown): value is WireRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 数值字段：wire 是十进制字符串；数字形态转字符串兜底。 */
export function wireDecimal(value: unknown): string | null {
  if (typeof value === "string" && value !== "") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value.toString();
  return null;
}

function decodeLeg(raw: unknown): VaultPerpLeg | null {
  if (!isRecord(raw) || !isRecord(raw["position"])) return null;
  const position = raw["position"];
  const leverage = position["leverage"];
  const cumFunding = position["cumFunding"];
  const coin = position["coin"];
  const signedSize = wireDecimal(position["szi"]);
  const entryPrice = wireDecimal(position["entryPx"]);
  const positionValue = wireDecimal(position["positionValue"]);
  const marginUsed = wireDecimal(position["marginUsed"]);
  if (
    typeof coin !== "string" ||
    signedSize === null ||
    entryPrice === null ||
    positionValue === null ||
    marginUsed === null ||
    !isRecord(leverage) ||
    !isRecord(cumFunding)
  ) {
    return null;
  }
  const marginMode = leverage["type"];
  const leverageValue = leverage["value"];
  const allTime = wireDecimal(cumFunding["allTime"]);
  const sinceOpen = wireDecimal(cumFunding["sinceOpen"]);
  const sinceChange = wireDecimal(cumFunding["sinceChange"]);
  if (
    (marginMode !== "cross" && marginMode !== "isolated") ||
    typeof leverageValue !== "number" ||
    allTime === null ||
    sinceOpen === null ||
    sinceChange === null
  ) {
    return null;
  }
  return {
    coin,
    signedSize,
    entryPrice,
    positionValue,
    leverage: leverageValue,
    marginMode: marginMode satisfies VaultMarginMode,
    liquidationPrice: wireDecimal(position["liquidationPx"]),
    marginUsed,
    cumFunding: { allTime, sinceOpen, sinceChange },
  };
}

/** 解码一个地址的 `clearinghouseState`。 */
export function decodeVaultPerpAccount(raw: unknown): VaultPerpAccountSnapshot | null {
  if (!isRecord(raw) || !isRecord(raw["marginSummary"])) return null;
  const accountValue = wireDecimal(raw["marginSummary"]["accountValue"]);
  const assetPositions = raw["assetPositions"];
  if (accountValue === null || !Array.isArray(assetPositions)) return null;
  return {
    accountValue,
    positions: assetPositions.flatMap((entry: unknown) => {
      const leg = decodeLeg(entry);
      return leg === null ? [] : [leg];
    }),
  };
}

/** 解码一个地址的 `spotClearinghouseState`。 */
export function decodeVaultSpotBalances(raw: unknown): readonly VaultSpotBalanceSnapshot[] | null {
  if (!isRecord(raw) || !Array.isArray(raw["balances"])) return null;
  return raw["balances"].flatMap((entry: unknown) => {
    if (!isRecord(entry)) return [];
    const { coin, token } = entry;
    const total = wireDecimal(entry["total"]);
    const hold = wireDecimal(entry["hold"]);
    const entryNtl = wireDecimal(entry["entryNtl"]);
    if (
      typeof coin !== "string" ||
      typeof token !== "number" ||
      total === null ||
      hold === null ||
      entryNtl === null
    ) {
      return [];
    }
    return [{ coin, token, total, hold, entryNtl }];
  });
}
