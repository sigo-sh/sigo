import {
  approvesOnPhone,
  canExportPrivateKey,
  canSignAccountModeChange,
  canSignOnChainTransactions,
  canSignStakingActions,
  canSpendOutsideApp,
  needsChainSwitch,
  signsSilently,
} from "../../domain/walletCapabilities";
import type { SessionWallet } from "../authPorts";

/**
 * 钱包托管能力（投影，#107 / ADR-0207，两壳共用，经 `/shell`）：壳只读已算好的布尔，不拿 `custody` 判别值自判。
 * 判据唯一真源 = `domain/walletCapabilities` 的意图谓词。
 */
export interface WalletCapabilities {
  readonly signsSilently: boolean;
  readonly needsChainSwitch: boolean;
  readonly canExportPrivateKey: boolean;
  readonly canSpendOutsideApp: boolean;
  readonly approvesOnPhone: boolean;
  readonly canSignOnChainTransactions: boolean;
  readonly canSignStakingActions: boolean;
  readonly canSignAccountModeChange: boolean;
}

/** 没有钱包 = 什么都做不了（全假）。 */
const NO_WALLET: WalletCapabilities = {
  signsSilently: false,
  needsChainSwitch: false,
  canExportPrivateKey: false,
  canSpendOutsideApp: false,
  approvesOnPhone: false,
  canSignOnChainTransactions: false,
  canSignStakingActions: false,
  canSignAccountModeChange: false,
};

export function walletCapabilitiesOf(
  wallet: Pick<SessionWallet, "custody"> | null | undefined,
): WalletCapabilities {
  if (wallet == null) return NO_WALLET;
  return {
    signsSilently: signsSilently(wallet),
    needsChainSwitch: needsChainSwitch(wallet),
    canExportPrivateKey: canExportPrivateKey(wallet),
    canSpendOutsideApp: canSpendOutsideApp(wallet),
    approvesOnPhone: approvesOnPhone(wallet),
    canSignOnChainTransactions: canSignOnChainTransactions(wallet),
    canSignStakingActions: canSignStakingActions(wallet),
    canSignAccountModeChange: canSignAccountModeChange(wallet),
  };
}
