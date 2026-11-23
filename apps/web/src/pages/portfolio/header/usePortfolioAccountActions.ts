// Portfolio 账户动作（Stake / Link staking / EVM · Core）的取数与闸：与余额行 Transfer 同一组读源与同一闸口径
// （master wallet、Core↔EVM kill switch、Core spot 的 HYPE gas 余额）。
import { useAccountContext } from "@sigla/account";
import { useHyperEvmBalancesBatch } from "@sigla/funds";
import {
  linkedCoreEvmTransferAssets,
  toCoreEvmTransferAssetOptions,
  toCoreEvmTransferAvailability,
} from "@sigla/funds/shell";
import { ACTIVE_MARKET_DATA_DEMAND, type Address } from "@sigla/shared-kernel";
import {
  useHyperEvmGasBalanceState,
  useRefreshSpotAccount,
  useSpotBalanceList,
  useSpotMarkPx,
  useSpotTokenDirectory,
} from "@sigla/spot";

import { platformRuntime } from "@/boot/platformRuntime";

import {
  withUsdcDefault,
  zeroTransferAsset,
  type PortfolioAccountActions,
} from "./portfolioAccountActions";

export function usePortfolioAccountActions(address: Address | undefined): PortfolioAccountActions {
  const auth = useAccountContext();
  const spotBalances = useSpotBalanceList(address, ACTIVE_MARKET_DATA_DEMAND);
  const spotTokens = useSpotTokenDirectory(ACTIVE_MARKET_DATA_DEMAND);
  const spotMarkPx = useSpotMarkPx(ACTIVE_MARKET_DATA_DEMAND);
  const refreshSpotBalances = useRefreshSpotAccount(address);
  const gasBalance = useHyperEvmGasBalanceState(address, ACTIVE_MARKET_DATA_DEMAND);
  const hasMasterWallet = auth.masterWallet !== null;
  const usdcMetadata = spotTokens.usdcToken ?? null;
  const usdcTransfer = toCoreEvmTransferAvailability(usdcMetadata, platformRuntime.network);
  const tokenMetadataFor = (balance: { readonly token: number }) =>
    spotTokens.tokenFor(balance.token) ?? null;
  // EVM Transfer 下拉估值要知道每个候选币在 HyperEVM 侧的余额——批量 multicall 一次读完
  // （SIGLA-1293），不逐项发 RPC。候选集枚举本身很轻（纯内存映射），故不像弹窗数据那样
  // 惰性延到开弹窗那一刻；这份批量读会跟着顶栏一起挂载（同 `gasBalance` 的即时读口径）。
  const linkedTransferAssets = linkedCoreEvmTransferAssets(
    { balances: spotBalances.balances, tokenFor: tokenMetadataFor },
    platformRuntime.network,
  );
  const evmBalances = useHyperEvmBalancesBatch(linkedTransferAssets);

  // Stake 与 Link staking 判定条件相同（连接 + master 钱包），但各自成项：入口、文案、弹窗都不同。
  const masterGate = (():
    | { status: "ready" }
    | { status: "unavailable"; reason: "connectRequired" | "masterRequired" } => {
    if (address === undefined) return { status: "unavailable", reason: "connectRequired" };
    if (!hasMasterWallet) return { status: "unavailable", reason: "masterRequired" };
    return { status: "ready" };
  })();
  const stake: PortfolioAccountActions["stake"] = masterGate;
  const linkStaking: PortfolioAccountActions["linkStaking"] = masterGate;

  const evmTransfer = ((): PortfolioAccountActions["evmTransfer"] => {
    if (!platformRuntime.network.isCoreEvmTransferEnabled()) {
      return { status: "unavailable", reason: "transfersDisabled" };
    }
    if (address === undefined) return { status: "unavailable", reason: "connectRequired" };
    if (!hasMasterWallet) return { status: "unavailable", reason: "masterRequired" };
    // 账户 / gas 余额首帧未到是「还在加载」——置灰不给原因（同交易页 Transfer），不能报成缺 HYPE 或缺元数据。
    if (spotBalances.isLoading || gasBalance.status === "loading") return { status: "loading" };
    if (usdcMetadata === null || usdcTransfer === null || !usdcTransfer.available) {
      return { status: "unavailable", reason: "metadataUnavailable" };
    }
    // 只挡「gas 余额读不到」：从未持有 HYPE 按 0 就绪，gas 不够由弹窗内 gas 校验按方向给出缺额。
    if (gasBalance.status === "unavailable") {
      return { status: "unavailable", reason: "gasBalanceUnavailable" };
    }
    const coreHypeBalance = gasBalance.balance;
    const usdcAsset = usdcTransfer.asset;
    return {
      status: "ready",
      dialogProps: () => {
        const assets = withUsdcDefault(
          toCoreEvmTransferAssetOptions(
            {
              balances: spotBalances.balances,
              tokenFor: tokenMetadataFor,
              markPxFor: spotMarkPx,
              evmBalanceFor: evmBalances.balanceFor,
            },
            platformRuntime.network,
          ),
          zeroTransferAsset(usdcAsset, usdcMetadata.name),
        );
        return {
          initialAsset: assets.initial,
          assetOptions: assets.options,
          coreHypeBalance,
          refreshCoreBalances: refreshSpotBalances,
        };
      },
    };
  })();

  return { stake, linkStaking, evmTransfer };
}
