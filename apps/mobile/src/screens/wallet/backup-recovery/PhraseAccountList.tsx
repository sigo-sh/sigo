// 助记词详情的组内账户（稿 `PhraseDetailScreen` Accounts 卡）：按派生索引列出本机挂在这粒助记词下的全部已保存账户——
// 可见账户点进账户详情；隐藏账户淡显 + 「Hidden」标 + 就地「Unhide」（切换命令 `unhide`：回到切换页，活跃账户不动）。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import type { SavedAccount } from "@sigla/account";
import { normalizeAddress, shortenAddress, type Address } from "@sigla/shared-kernel";

import { accountSwitcher } from "../../../platform/auth/accountSwitch";
import { useSavedAccounts } from "../../../platform/auth/useActiveSavedAccount";
import { notify } from "../../../platform/feedback/feedback";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { Blockie, Button, Icon, SettingsGroup, Tag } from "../../../ui";
import { useAccountDisplayName } from "../../settings/account/useAccountDisplayName";

function derivationIndex(account: SavedAccount): number {
  return account.source.kind === "localSeed" ? account.source.index : 0;
}

export function PhraseAccountList({ vaultId }: { readonly vaultId: Address }) {
  const { t } = useLingui();
  const { accounts } = useSavedAccounts();
  const mine = accounts
    .filter(
      (account) =>
        account.source.kind === "localSeed" && normalizeAddress(account.source.vaultId) === vaultId,
    )
    .sort((a, b) => derivationIndex(a) - derivationIndex(b));
  if (mine.length === 0) return null;
  return (
    <SettingsGroup title={t`Accounts`}>
      {mine.map((account, index) => (
        <PhraseAccountRow key={account.address} account={account} first={index === 0} />
      ))}
    </SettingsGroup>
  );
}

function PhraseAccountRow({
  account,
  first,
}: {
  readonly account: SavedAccount;
  readonly first: boolean;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const colors = useThemeColors();
  const displayNameOf = useAccountDisplayName();
  const [unhiding, setUnhiding] = useState(false);
  const name = displayNameOf(account);

  const unhide = () => {
    if (unhiding) return;
    setUnhiding(true);
    accountSwitcher
      .unhide(account.address)
      .catch(() => notify(t`Couldn’t unhide this account. Try again.`, "error"))
      .finally(() => setUnhiding(false));
  };

  return (
    <Pressable
      testID={`phrase-account-${account.address}`}
      accessibilityRole={account.hidden ? undefined : "button"}
      disabled={account.hidden}
      onPress={() =>
        router.push({ pathname: "/account-detail", params: { address: account.address } })
      }
      className={`min-h-[60px] flex-row items-center gap-3 pl-3.5 pr-3 ${first ? "" : "border-t border-hair"}`}
    >
      <View className={account.hidden ? "opacity-50" : ""}>
        <Blockie address={account.address} size={32} />
      </View>
      <View className="min-w-0 flex-1 py-2.5">
        <View className="flex-row items-center gap-1.5">
          <Text
            numberOfLines={1}
            className={`shrink text-title font-semibold ${account.hidden ? "text-text-3" : "text-foreground"}`}
          >
            {name}
          </Text>
          {account.hidden && (
            <Tag>
              {t({
                message: "Hidden",
                comment: "Tag on a hidden account in the recovery phrase's account list.",
              })}
            </Tag>
          )}
        </View>
        <Text className="mt-0.5 font-mono text-label text-text-3">
          {shortenAddress(account.address)}
        </Text>
      </View>
      {account.hidden ? (
        <Button
          testID={`phrase-account-unhide-${account.address}`}
          variant="secondary"
          size="regular"
          disabled={unhiding}
          accessibilityLabel={i18n._(
            msg({
              message: `Unhide ${ph({ name })}`,
              comment: "Screen reader label of the Unhide button on a hidden account row.",
            }),
          )}
          onPress={unhide}
        >
          {t`Unhide`}
        </Button>
      ) : (
        <Icon name="chevron-forward" size={16} color={colors.text3} />
      )}
    </Pressable>
  );
}
