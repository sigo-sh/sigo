// Portfolio 账户动作（顶栏 Stake / EVM · Core / Perps · Spot，Fees 卡 Link staking）的可用性与弹窗装配数据——纯类型 + 纯函数。
// 取数在 `usePortfolioAccountActions`；顶栏只按 status 渲染按钮 / 置灰原因 / 弹窗。
import BigNumber from "bignumber.js";

import type { CoreEvmTransferAssetOption } from "@/account";

const ZERO = new BigNumber(0);

export interface PortfolioEvmTransferDialogData {
  readonly initialAsset: CoreEvmTransferAssetOption;
  readonly assetOptions: readonly CoreEvmTransferAssetOption[];
  readonly coreHypeBalance: BigNumber;
  readonly refreshCoreBalances: () => Promise<void>;
}

/** Stake（委托）与 Link Staking 都是 master 钱包直签的 user-signed action：只看 master 钱包在不在场。 */
export type PortfolioStakeBlock = "connectRequired" | "masterRequired";
export type PortfolioLinkStakingBlock = "connectRequired" | "masterRequired";
export type PortfolioEvmTransferBlock =
  | "transfersDisabled"
  | "connectRequired"
  | "masterRequired"
  | "metadataUnavailable"
  | "gasBalanceUnavailable";

/**
 * `dialogProps()` 惰性装配：候选集是 O(余额数) 的逐行资产构造，只在弹窗开着时才值得每帧现算
 * （余额走 WS 推送，弹窗开着时要跟着更新，不能钉住点击那一帧）。
 */
export type PortfolioAccountAction<Block, DialogData> =
  | { readonly status: "unavailable"; readonly reason: Block }
  | { readonly status: "ready"; readonly dialogProps: () => DialogData };

export interface PortfolioAccountActions {
  /** 顶栏 Stake（HYPE 委托）：弹窗自取状态与钱包，顶栏只需知道能不能开。 */
  readonly stake:
    | { readonly status: "unavailable"; readonly reason: PortfolioStakeBlock }
    | { readonly status: "ready" };
  /** Fees 卡 Link staking：弹窗自取状态与钱包（`useStakingLink`），入口只需知道能不能开。 */
  readonly linkStaking:
    | { readonly status: "unavailable"; readonly reason: PortfolioLinkStakingBlock }
    | { readonly status: "ready" };
  /** `loading`：账户 / gas 余额首帧未到——置灰但不给原因，与交易页 Balances 的 Transfer 同口径。 */
  readonly evmTransfer:
    | PortfolioAccountAction<PortfolioEvmTransferBlock, PortfolioEvmTransferDialogData>
    | { readonly status: "loading" };
}

/**
 * 顶栏入口没有「点进来的那一行」，按官方默认预选 USDC。用户没有 USDC spot 行时补一条零额度的
 * USDC 放在最前：EVM → Spot 方向不依赖 Core spot 余额，USDC 照样能发。
 */
export function withUsdcDefault<Option extends { readonly asset: { readonly tokenIndex: number } }>(
  options: readonly Option[],
  usdc: Option,
): { readonly initial: Option; readonly options: readonly Option[] } {
  const held = options.find((option) => option.asset.tokenIndex === usdc.asset.tokenIndex);
  if (held !== undefined) return { initial: held, options };
  return { initial: usdc, options: [usdc, ...options] };
}

/**
 * 零额度合成项（用户没有 spot USDC 行时的默认预选）：只知道 Core 侧一定是 0（USDC markPx
 * 恒为 1），EVM 侧余额不在此函数的输入里——不臆造，交 null（下拉显示 `--`，影响面极小：
 * 这是「从未持有 spot USDC」的边缘路径，不是常态）。
 */
export function zeroTransferAsset(
  asset: CoreEvmTransferAssetOption["asset"],
  coin: string,
): CoreEvmTransferAssetOption {
  return { asset, coin, coreBalance: ZERO, spotUsdcValue: ZERO, evmUsdcValue: null };
}
