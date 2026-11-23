import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import { SettingsGroup, SettingsRow } from "../../ui";
import { useNeedsAttention } from "./useNeedsAttention";

/** 稿 `mobile-settings`「Needs attention」：两行都不满足时整组不渲染（连组标题一起消失）。 */
export function NeedsAttentionGroup({ demand }: { readonly demand: MarketDataDemand }) {
  const { t } = useLingui();
  const router = useRouter();
  const { backupAtRiskAccounts, botTradingDaysLeft } = useNeedsAttention(demand);
  if (backupAtRiskAccounts === undefined && botTradingDaysLeft === undefined) return null;

  const backupSub =
    backupAtRiskAccounts === 1
      ? t`Not backed up yet. You could lose access to 1 account.`
      : t({
          message: `Not backed up yet. You could lose access to ${backupAtRiskAccounts ?? 0} accounts.`,
        });
  const botLabel =
    botTradingDaysLeft === 1
      ? t`Bot trading expires in 1 day`
      : t({ message: `Bot trading expires in ${botTradingDaysLeft ?? 0} days` });

  return (
    <View testID="settings-needs-attention">
      <SettingsGroup caption={t`Needs attention`}>
        {backupAtRiskAccounts !== undefined && (
          <SettingsRow
            label={t`Back up your wallet`}
            sub={backupSub}
            dot
            chevron
            testID="settings-attention-backup"
            onPress={() => router.push("/wallet/backup-recovery")}
          />
        )}
        {botTradingDaysLeft !== undefined && (
          <SettingsRow
            label={botLabel}
            sub={t`Renew to keep your bots trading.`}
            dot
            chevron
            testID="settings-attention-bot-trading"
            onPress={() => router.push("/bot-trading")}
          />
        )}
      </SettingsGroup>
    </View>
  );
}
