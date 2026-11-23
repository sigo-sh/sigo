import type { SignRequestKind } from "./signRequest";

/**
 * Web 发起待签请求时按要签的内容定种类（ADR-0207 §2）：推送与手机确认面标题按种类出，种类对不上内容会被手机
 * 整单拒（`decodePhoneSignPayload`），故种类只由内容推，不由调用点自报。
 *
 * - `Withdraw` / `SendToEvmWithData`（CCTP 提现）→ `withdraw`；`UsdSend` / `SpotSend` / `SendAsset` / `UsdClassTransfer` → `transfer`；
 * - 只有 `ApproveBuilderFee` → `enableTrading`；
 * - 含 `ApproveAgent`：授权的正是本会话那把设备 agent → `enableTrading`（未入金登录后补开），换了一把新的 →
 *   `renew`（续期一律换新 key，server 凭它把会话延 30 天）。
 * - 其余（`vaultTransfer` 由设备 agent 自签；staking / 账户模式等手机未支持的 action）→ `null`，不发请求。
 *
 * 撤销设备（`revokeDevice`）由退出流程显式构造，不经这里。
 */

export interface PhoneSignKindTypedData {
  readonly primaryType: string;
  readonly message: Readonly<Record<string, unknown>>;
}

const PRIMARY_PREFIX = "HyperliquidTransaction:";
const TRANSFERS = new Set(["UsdSend", "SpotSend", "SendAsset", "UsdClassTransfer"]);

export function phoneSignRequestKindFor(
  actions: readonly PhoneSignKindTypedData[],
  deviceAgentAddress: string | null,
): SignRequestKind | null {
  const names = actions.map((action) =>
    action.primaryType.startsWith(PRIMARY_PREFIX)
      ? action.primaryType.slice(PRIMARY_PREFIX.length)
      : null,
  );
  const [first] = names;
  if (actions.length === 1 && (first === "Withdraw" || first === "SendToEvmWithData"))
    return "withdraw";
  if (actions.length === 1 && first !== null && first !== undefined && TRANSFERS.has(first))
    return "transfer";
  if (actions.length === 1 && first === "ApproveBuilderFee") return "enableTrading";
  const grantsAgent =
    first === "ApproveAgent" &&
    (actions.length === 1 || (actions.length === 2 && names[1] === "ApproveBuilderFee"));
  if (!grantsAgent) return null;
  const agent = actions[0]?.message["agentAddress"];
  if (typeof agent !== "string") return null;
  return deviceAgentAddress !== null && agent.toLowerCase() === deviceAgentAddress.toLowerCase()
    ? "enableTrading"
    : "renew";
}
